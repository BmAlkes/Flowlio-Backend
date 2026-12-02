import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { canManageClients, canPerform, canReadProject, type Actor } from "../../security/resource-policy";
import { isClient, isStaff, ownClientId } from "../conversations/access";

export class DocError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export const LIMITS = { bytes: 1024 * 1024, nodes: 20000, depth: 30, docsPerProject: 300, versions: 50, title: 200 };
/** A new version is kept when the last one is older than this, or someone else edited. */
const VERSION_EVERY_MS = 10 * 60 * 1000;

type Db = Pool | PoolClient;
type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string; marks?: unknown[] };
export type Content = Node;
const EMPTY: Content = { type: "doc", content: [] };

const id = z.string().min(1).max(128);
const visibility = z.enum(["team", "client"]);
const createInput = z.object({
  title: z.string().trim().min(1).max(LIMITS.title),
  parentId: id.nullable().optional(),
  visibility: visibility.default("team"),
  content: z.unknown().optional(),
}).strict();
const saveInput = z.object({
  title: z.string().trim().min(1).max(LIMITS.title).optional(),
  content: z.unknown().optional(),
  visibility: visibility.optional(),
  revision: z.number().int().min(0),
}).strict();
const moveInput = z.object({ parentId: id.nullable(), position: z.number().int().min(0).max(10000) }).strict();

/** The editor's JSON (TipTap): only shape and size are checked here; the editor's schema drops unknown nodes when shown. */
export function checkContent(raw: unknown): Content {
  if (raw === undefined) return EMPTY;
  if (!raw || typeof raw !== "object" || (raw as Node).type !== "doc") throw new DocError(400, "INVALID_CONTENT");
  if (JSON.stringify(raw).length > LIMITS.bytes) throw new DocError(413, "DOC_TOO_LARGE");
  let nodes = 0;
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== "object" || typeof (node as Node).type !== "string") throw new DocError(400, "INVALID_CONTENT");
    if (++nodes > LIMITS.nodes || depth > LIMITS.depth) throw new DocError(413, "DOC_TOO_LARGE");
    const children = (node as Node).content;
    if (children !== undefined) {
      if (!Array.isArray(children)) throw new DocError(400, "INVALID_CONTENT");
      for (const child of children) walk(child, depth + 1);
    }
  };
  walk(raw, 0);
  return raw as Content;
}

/** Task ids mentioned in the document (taskRef nodes), so their live status can be shown. */
export function taskIdsIn(content: Content): string[] {
  const found = new Set<string>();
  const walk = (node: Node) => {
    if (node.type === "taskRef" && typeof node.attrs?.taskId === "string") found.add(node.attrs.taskId);
    node.content?.forEach(walk);
  };
  walk(content);
  return [...found].slice(0, 200);
}

/** The answers of a briefing as a document: one heading, then each question in bold followed by the answer. */
export function briefingContent(answers: { label: string; value: string | string[] }[], files: { name: string; url: string }[]): Content {
  const paragraph = (text: string, bold = false): Node => ({ type: "paragraph", content: text ? [{ type: "text", text, ...(bold ? { marks: [{ type: "bold" }] } : {}) }] : [] });
  const content: Node[] = [];
  for (const answer of answers) {
    content.push(paragraph(answer.label, true));
    content.push(paragraph(Array.isArray(answer.value) ? answer.value.join(", ") : answer.value));
  }
  if (files.length) {
    content.push({
      type: "bulletList",
      content: files.map(file => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: file.name, marks: [{ type: "link", attrs: { href: file.url } }] }] }] })),
    });
  }
  return { type: "doc", content };
}

/** Turns a briefing answer into a "Briefing" page of its project. Called once, when the answer is linked. */
export async function addBriefingDoc(db: Db, input: { organizationId: string; projectId: string; responseId: string; name: string; answers: { label: string; value: string | string[] }[]; files: { name: string; url: string }[]; userId: string }) {
  await db.query(
    `insert into project_docs (id, organization_id, project_id, title, content, visibility, position, source, source_id, created_by, updated_by, created_at, updated_at)
     values ($1,$2,$3,$4,$5::jsonb,'team',0,'briefing',$6,$7,$7,now(),now()) on conflict do nothing`,
    [randomUUID(), input.organizationId, input.projectId, `Briefing · ${input.name}`.slice(0, LIMITS.title), JSON.stringify(briefingContent(input.answers, input.files)), input.responseId, input.userId]);
}

const listColumns = `d.id, d.parent_id as "parentId", d.title, d.visibility, d.position, d.source, d.updated_at as "updatedAt", u.name as "updatedByName"`;

export function createProjectDocs(pool: Pool) {
  /** Who may see and edit a project's docs. Clients see only pages shared with them, read only. */
  async function access(db: Db, actor: Actor, projectId: string) {
    if (!isStaff(actor) && !isClient(actor)) throw new DocError(403, "FORBIDDEN");
    const project = (await db.query(
      `select id, organization_id as "organizationId", created_by as "createdBy", assigned_to as "assignedTo", visibility, client_id as "clientId", name
       from projects where id=$1 and organization_id=$2`, [projectId, actor.organizationId])).rows[0];
    if (!project) throw new DocError(404, "PROJECT_NOT_FOUND");
    if (isClient(actor)) {
      if (!canReadProject(actor, project, (await ownClientId(db, actor)) ?? undefined)) throw new DocError(404, "PROJECT_NOT_FOUND");
      return { project, client: true, canEdit: false };
    }
    if (!canManageClients(actor) && !canReadProject(actor, project)) throw new DocError(404, "PROJECT_NOT_FOUND");
    return { project, client: false, canEdit: canPerform(actor, "update") && actor.role !== "viewer" };
  }

  async function load(db: Db, actor: Actor, docId: string, lock = false) {
    const row = (await db.query(`select * from project_docs where id=$1 and organization_id=$2 ${lock ? "for update" : ""}`, [docId, actor.organizationId])).rows[0];
    if (!row) throw new DocError(404, "NOT_FOUND");
    const allowed = await access(db, actor, row.project_id);
    if (allowed.client && row.visibility !== "client") throw new DocError(404, "NOT_FOUND");
    return { row, ...allowed };
  }

  async function list(actor: Actor, projectId: string) {
    const allowed = await access(pool, actor, projectId);
    const docs = (await pool.query(
      `select ${listColumns} from project_docs d left join users u on u.id=d.updated_by
       where d.project_id=$1 ${allowed.client ? "and d.visibility='client'" : ""} order by d.position, d.created_at`, [projectId])).rows;
    // A shared page under a team-only page still shows to the client, at the top level.
    const shown = new Set(docs.map(doc => doc.id));
    return { canEdit: allowed.canEdit, projectName: allowed.project.name, docs: docs.map(doc => ({ ...doc, parentId: doc.parentId && shown.has(doc.parentId) ? doc.parentId : null })) };
  }

  async function view(db: Db, actor: Actor, row: Record<string, any>, client: boolean, canEdit: boolean) {
    const ids = taskIdsIn(row.content);
    const tasks = ids.length ? (await db.query(
      `select id, title, status from tasks where id = any($1) and project_id=$2 ${client ? "and visibility='public'" : ""}`, [ids, row.project_id])).rows : [];
    const updatedByName = row.updated_by ? (await db.query<{ name: string }>("select name from users where id=$1", [row.updated_by])).rows[0]?.name ?? null : null;
    return {
      id: row.id, projectId: row.project_id, parentId: row.parent_id, title: row.title, content: row.content, visibility: row.visibility,
      revision: row.revision, source: row.source, updatedAt: row.updated_at, updatedByName, canEdit, tasks,
    };
  }

  async function get(actor: Actor, docId: string) {
    const { row, client, canEdit } = await load(pool, actor, docId);
    return view(pool, actor, row, client, canEdit);
  }

  async function parentIn(db: Db, projectId: string, parentId: string | null | undefined, self?: string) {
    if (!parentId) return null;
    const parent = (await db.query("select id, parent_id from project_docs where id=$1 and project_id=$2", [parentId, projectId])).rows[0];
    if (!parent) throw new DocError(404, "PARENT_NOT_FOUND");
    // Only two levels (a page and its subpages), so the tree stays easy to read and can never loop.
    if (parent.parent_id || parentId === self) throw new DocError(400, "TOO_DEEP");
    return parentId;
  }

  async function create(actor: Actor, projectId: string, raw: unknown) {
    const allowed = await access(pool, actor, projectId);
    if (!allowed.canEdit) throw new DocError(403, "FORBIDDEN");
    const parsed = createInput.safeParse(raw);
    if (!parsed.success) throw new DocError(400, "INVALID_REQUEST");
    const content = checkContent(parsed.data.content);
    const count = (await pool.query<{ n: number }>("select count(*)::int n from project_docs where project_id=$1", [projectId])).rows[0].n;
    if (count >= LIMITS.docsPerProject) throw new DocError(409, "TOO_MANY_DOCS");
    const parentId = await parentIn(pool, projectId, parsed.data.parentId);
    const docId = randomUUID();
    await pool.query(
      `insert into project_docs (id, organization_id, project_id, parent_id, title, content, visibility, position, created_by, updated_by, created_at, updated_at)
       values ($1,$2,$3,$4,$5,$6::jsonb,$7,(select coalesce(max(position)+1,0) from project_docs where project_id=$3),$8,$8,now(),now())`,
      [docId, actor.organizationId, projectId, parentId, parsed.data.title, JSON.stringify(content), parsed.data.visibility, actor.id]);
    return get(actor, docId);
  }

  async function save(actor: Actor, docId: string, raw: unknown, keepVersion = false) {
    const parsed = saveInput.safeParse(raw);
    if (!parsed.success) throw new DocError(400, "INVALID_REQUEST");
    const input = parsed.data;
    const content = input.content === undefined ? undefined : checkContent(input.content);
    const db = await pool.connect();
    try {
      await db.query("begin");
      const { row, client, canEdit } = await load(db, actor, docId, true);
      if (!canEdit) throw new DocError(403, "FORBIDDEN");
      if (row.revision !== input.revision) throw new DocError(409, "DOC_CHANGED");
      const last = (await db.query<{ created_at: Date }>("select created_at from project_doc_versions where doc_id=$1 order by created_at desc limit 1", [docId])).rows[0];
      const changed = content !== undefined || (input.title !== undefined && input.title !== row.title);
      if (changed && (keepVersion || row.updated_by !== actor.id || !last || Date.now() - new Date(last.created_at).getTime() > VERSION_EVERY_MS)) {
        await db.query(
          `insert into project_doc_versions (id, doc_id, title, content, revision, created_by, created_at) values ($1,$2,$3,$4::jsonb,$5,$6,now())`,
          [randomUUID(), docId, row.title, JSON.stringify(row.content), row.revision, row.updated_by]);
        await db.query(
          `delete from project_doc_versions where doc_id=$1 and id not in (select id from project_doc_versions where doc_id=$1 order by created_at desc limit ${LIMITS.versions})`, [docId]);
      }
      const updated = (await db.query(
        `update project_docs set title=coalesce($2,title), content=coalesce($3::jsonb,content), visibility=coalesce($4,visibility),
          revision=revision+1, updated_by=$5, updated_at=now() where id=$1 returning *`,
        [docId, input.title ?? null, content ? JSON.stringify(content) : null, input.visibility ?? null, actor.id])).rows[0];
      await db.query("commit");
      return view(pool, actor, updated, client, canEdit);
    } catch (error) {
      await db.query("rollback");
      throw error;
    } finally {
      db.release();
    }
  }

  async function move(actor: Actor, docId: string, raw: unknown) {
    const { row, canEdit } = await load(pool, actor, docId);
    if (!canEdit) throw new DocError(403, "FORBIDDEN");
    const parsed = moveInput.safeParse(raw);
    if (!parsed.success) throw new DocError(400, "INVALID_REQUEST");
    const parentId = await parentIn(pool, row.project_id, parsed.data.parentId, docId);
    if (parentId) {
      const hasChildren = (await pool.query("select 1 from project_docs where parent_id=$1 limit 1", [docId])).rowCount;
      if (hasChildren) throw new DocError(400, "TOO_DEEP");
    }
    await pool.query("update project_docs set parent_id=$2, position=$3 where id=$1", [docId, parentId, parsed.data.position]);
    return { moved: true };
  }

  async function remove(actor: Actor, docId: string) {
    const { canEdit } = await load(pool, actor, docId);
    if (!canEdit) throw new DocError(403, "FORBIDDEN");
    await pool.query("delete from project_docs where id=$1", [docId]);
    return { removed: true };
  }

  async function versions(actor: Actor, docId: string) {
    const { client } = await load(pool, actor, docId);
    if (client) throw new DocError(403, "FORBIDDEN");
    return (await pool.query(
      `select v.id, v.title, v.revision, v.created_at as "createdAt", u.name as "authorName" from project_doc_versions v
       left join users u on u.id=v.created_by where v.doc_id=$1 order by v.created_at desc`, [docId])).rows;
  }

  async function version(actor: Actor, docId: string, versionId: string) {
    const { client } = await load(pool, actor, docId);
    if (client) throw new DocError(403, "FORBIDDEN");
    const row = (await pool.query(`select id, title, content, created_at as "createdAt" from project_doc_versions where id=$1 and doc_id=$2`, [versionId, docId])).rows[0];
    if (!row) throw new DocError(404, "NOT_FOUND");
    return row;
  }

  /** Brings an old version back as the current text; the text it replaces is kept as a version too. */
  async function restore(actor: Actor, docId: string, versionId: string, raw: unknown) {
    const old = await version(actor, docId, versionId);
    const revision = z.object({ revision: z.number().int().min(0) }).strict().safeParse(raw);
    if (!revision.success) throw new DocError(400, "INVALID_REQUEST");
    return save(actor, docId, { title: old.title, content: old.content, revision: revision.data.revision }, true);
  }

  return { list, get, create, save, move, remove, versions, version, restore };
}
