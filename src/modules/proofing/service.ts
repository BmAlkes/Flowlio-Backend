import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { canPerform, type Actor } from "../../security/resource-policy";
import { accessTo, isClient, ownClientId, type Conversation } from "../conversations/access";
import type { Emit } from "../conversations/service";

export class ProofError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

// Files arrive base64-encoded in a JSON body capped at 10 MB, so 7 MB of file is the most that fits.
export const LIMITS = { fileBytes: 7 * 1024 * 1024, title: 200, body: 4000, versions: 50, comments: 500 };
export const FILE_TYPES = /^data:(image\/(png|jpeg|webp|gif)|application\/pdf);base64,/;
const id = z.string().min(1).max(128);
const file = z.union([
  z.object({ data: z.string().regex(FILE_TYPES).max(Math.ceil(LIMITS.fileBytes * 4 / 3) + 100), name: z.string().trim().min(1).max(200) }).strict(),
  // A file already attached to the task: only its URL, which must be one of the task's attachments.
  z.object({ attachmentUrl: z.string().url().max(2000), name: z.string().trim().min(1).max(200) }).strict(),
]);
const createInput = z.object({ projectId: id, taskId: id.nullable().optional(), title: z.string().trim().min(1).max(LIMITS.title), file }).strict();
const versionInput = z.object({ file }).strict();
const commentInput = z.object({
  versionId: id,
  body: z.string().trim().min(1).max(LIMITS.body),
  parentId: id.nullable().optional(),
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
  page: z.number().int().min(1).max(500).default(1),
  visibility: z.enum(["internal", "client"]).default("client"),
}).strict().refine(input => !!input.parentId || (input.x !== undefined && input.y !== undefined), { message: "PIN_NEEDS_POSITION" });
const statusInput = z.object({ status: z.enum(["open", "resolved"]) }).strict();
const decisionInput = z.object({ decision: z.enum(["approved", "changes"]), note: z.string().trim().max(2000).optional() }).strict();

export type Uploaded = { url: string; pages: number; mimeType: string };
export type Deps = {
  upload: (dataUrl: string) => Promise<Uploaded>;
  /** Posts a line in the task or project conversation, as `actor`. */
  notify?: (actor: Actor, context: { taskId?: string; projectId?: string }, body: string, emit?: Emit) => Promise<void>;
};

const WRITERS = ["superadmin", "subadmin", "user", "operator"];
type Db = Pool | PoolClient;
type Review = { id: string; organization_id: string; project_id: string; task_id: string | null; title: string; status: string; client_id: string | null; project_name: string; task_title: string | null };

export function createProofs(pool: Pool, deps: Deps) {
  async function load(db: Db, actor: Actor, reviewId: string, lock = false) {
    const review = (await db.query<Review>(
      `select r.*, p.client_id, p.name as project_name, t.title as task_title from proof_reviews r
       join projects p on p.id=r.project_id left join tasks t on t.id=r.task_id
       where r.id=$1 and r.organization_id=$2 ${lock ? "for update of r" : ""}`, [reviewId, actor.organizationId])).rows[0];
    if (!review) throw new ProofError(404, "NOT_FOUND");
    const rights = await rightsFor(db, actor, review);
    if (!rights.read) throw new ProofError(404, "NOT_FOUND");
    return { review, rights };
  }

  /** Same audience as the task (or project) conversation; a client only sees reviews sent to them. */
  async function rightsFor(db: Db, actor: Actor, review: Pick<Review, "organization_id" | "project_id" | "task_id" | "status" | "client_id">) {
    const conversation: Conversation = { id: "", organizationId: review.organization_id, kind: review.task_id ? "task" : "project", name: null, projectId: review.project_id, taskId: review.task_id, clientId: null, createdBy: null, lastMessageAt: null };
    const access = await accessTo(db, actor, conversation);
    const client = access.clientOnly;
    const read = access.read && (!client || review.status !== "draft");
    const manage = read && !client && WRITERS.includes(actor.role);
    const open = review.status === "sent";
    return {
      read, client, manage,
      comment: read && access.post,
      // With a client the decision is theirs; projects without a client are approved by the team.
      decide: read && open && (review.client_id ? client : manage),
    };
  }

  async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await work(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async function store(db: Db, taskId: string | null, input: z.infer<typeof file>): Promise<Uploaded & { name: string }> {
    if ("data" in input) {
      if (Math.floor((input.data.length - input.data.indexOf(",") - 1) * 3 / 4) > LIMITS.fileBytes) throw new ProofError(413, "FILE_TOO_LARGE");
      return { ...(await deps.upload(input.data)), name: input.name };
    }
    if (!taskId) throw new ProofError(400, "ATTACHMENT_NEEDS_TASK");
    const attachments = (await db.query("select attachments from tasks where id=$1", [taskId])).rows[0]?.attachments ?? [];
    const found = (Array.isArray(attachments) ? attachments : []).find((item: { url?: string }) => item?.url === input.attachmentUrl);
    if (!found) throw new ProofError(400, "NOT_AN_ATTACHMENT");
    const type = String(found.type ?? "");
    if (!/^(image\/(png|jpeg|webp|gif)|application\/pdf)$/.test(type)) throw new ProofError(400, "UNSUPPORTED_FILE");
    return { url: input.attachmentUrl, pages: 1, mimeType: type, name: input.name };
  }

  async function addVersion(db: Db, actor: Actor, reviewId: string, taskId: string | null, input: z.infer<typeof file>) {
    const count = (await db.query("select coalesce(max(number),0)::int n from proof_versions where review_id=$1", [reviewId])).rows[0].n;
    if (count >= LIMITS.versions) throw new ProofError(409, "TOO_MANY_VERSIONS");
    const stored = await store(db, taskId, input);
    await db.query(
      `insert into proof_versions (id, review_id, number, file_url, file_name, mime_type, page_count, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [randomUUID(), reviewId, count + 1, stored.url, stored.name, stored.mimeType, Math.max(1, stored.pages || 1), actor.id]);
    return count + 1;
  }

  const notify = (actor: Actor, review: Pick<Review, "task_id" | "project_id">, body: string, emit?: Emit) =>
    deps.notify?.(actor, review.task_id ? { taskId: review.task_id } : { projectId: review.project_id }, body, emit).catch(() => undefined);

  async function list(actor: Actor, query: { taskId?: unknown; projectId?: unknown }) {
    if (!actor.organizationId) throw new ProofError(403, "FORBIDDEN");
    const taskId = typeof query.taskId === "string" && query.taskId ? query.taskId : null;
    const projectId = typeof query.projectId === "string" && query.projectId ? query.projectId : null;
    const clientId = isClient(actor) ? await ownClientId(pool, actor) : null;
    if (isClient(actor) && !clientId) return [];
    const rows = (await pool.query(
      `select r.id, r.organization_id, r.project_id, r.task_id, r.title, r.status, r.updated_at, p.client_id, p.name project_name, t.title task_title,
         v.number as version, v.file_url, v.mime_type, v.file_name,
         (select coalesce(jsonb_agg(x.file_url order by x.number), '[]'::jsonb) from proof_versions x where x.review_id=r.id) as file_urls,
         (select count(*)::int from proof_comments c where c.review_id=r.id and c.parent_id is null and c.status='open' and ($5::boolean is false or c.visibility='client')) open_pins
       from proof_reviews r join projects p on p.id=r.project_id left join tasks t on t.id=r.task_id
       left join lateral (select * from proof_versions v where v.review_id=r.id order by v.number desc limit 1) v on true
       where r.organization_id=$1 and ($2::text is null or r.task_id=$2) and ($3::text is null or r.project_id=$3) and ($4::text is null or p.client_id=$4)
       order by r.updated_at desc limit 200`, [actor.organizationId, taskId, projectId, clientId, !!clientId])).rows;
    const visible = [];
    for (const row of rows) {
      const rights = await rightsFor(pool, actor, row);
      if (rights.read) visible.push({
        id: row.id, title: row.title, status: row.status, projectId: row.project_id, projectName: row.project_name, taskId: row.task_id, taskTitle: row.task_title,
        version: row.version, fileUrl: row.file_url, fileUrls: row.file_urls, mimeType: row.mime_type, fileName: row.file_name, openPins: row.open_pins, updatedAt: row.updated_at, canDecide: rights.decide,
      });
    }
    return visible;
  }

  async function create(actor: Actor, raw: unknown) {
    const parsed = createInput.safeParse(raw);
    if (!parsed.success) throw new ProofError(400, "INVALID_REQUEST");
    const input = parsed.data;
    return transaction(async db => {
      const project = (await db.query("select id, client_id from projects where id=$1 and organization_id=$2", [input.projectId, actor.organizationId])).rows[0];
      if (!project) throw new ProofError(404, "PROJECT_NOT_FOUND");
      if (input.taskId && !(await db.query("select 1 from tasks where id=$1 and project_id=$2", [input.taskId, input.projectId])).rowCount) throw new ProofError(404, "TASK_NOT_FOUND");
      const draft = { organization_id: actor.organizationId!, project_id: input.projectId, task_id: input.taskId ?? null, status: "draft", client_id: project.client_id };
      if (!(await rightsFor(db, actor, draft)).manage) throw new ProofError(403, "FORBIDDEN");
      const reviewId = randomUUID();
      await db.query(`insert into proof_reviews (id, organization_id, project_id, task_id, title, status, created_by) values ($1,$2,$3,$4,$5,'draft',$6)`,
        [reviewId, actor.organizationId, input.projectId, input.taskId ?? null, input.title, actor.id]);
      await addVersion(db, actor, reviewId, input.taskId ?? null, input.file);
      return { id: reviewId };
    });
  }

  async function get(actor: Actor, reviewId: string) {
    const { review, rights } = await load(pool, actor, reviewId);
    const versions = (await pool.query(
      `select v.id, v.number, v.file_url "fileUrl", v.file_name "fileName", v.mime_type "mimeType", v.page_count "pageCount", v.created_at "createdAt",
         coalesce(nullif(u.name,''), u.email) "uploadedByName", v.decision, v.decided_at "decidedAt", coalesce(nullif(d.name,''), d.email) "decidedByName", v.decision_note "decisionNote"
       from proof_versions v left join users u on u.id=v.uploaded_by left join users d on d.id=v.decided_by
       where v.review_id=$1 order by v.number`, [reviewId])).rows;
    const comments = (await pool.query(
      `select c.id, c.version_id "versionId", c.parent_id "parentId", c.number, c.x::float x, c.y::float y, c.page, c.body, c.author_kind "authorKind",
         coalesce(nullif(u.name,''), u.email) "authorName", c.author_id "authorId", c.visibility, c.status, c.task_id "taskId", c.created_at "createdAt", c.resolved_at "resolvedAt"
       from proof_comments c left join users u on u.id=c.author_id
       where c.review_id=$1 and ($2::boolean is false or c.visibility='client') order by c.created_at limit ${LIMITS.comments}`, [reviewId, rights.client])).rows;
    return {
      id: review.id, title: review.title, status: review.status, projectId: review.project_id, projectName: review.project_name,
      taskId: review.task_id, taskTitle: review.task_title, hasClient: !!review.client_id, versions,
      // A client never learns which of their comments became internal work.
      comments: rights.client ? comments.map(comment => ({ ...comment, taskId: null })) : comments,
      access: { comment: rights.comment, manage: rights.manage, decide: rights.decide, client: rights.client, createTasks: rights.manage && canPerform(actor, "create") },
    };
  }

  async function newVersion(actor: Actor, reviewId: string, raw: unknown, emit?: Emit) {
    const parsed = versionInput.safeParse(raw);
    if (!parsed.success) throw new ProofError(400, "INVALID_REQUEST");
    const result = await transaction(async db => {
      const { review, rights } = await load(db, actor, reviewId, true);
      if (!rights.manage) throw new ProofError(403, "FORBIDDEN");
      if (review.status === "approved") throw new ProofError(409, "ALREADY_APPROVED");
      const number = await addVersion(db, actor, reviewId, review.task_id, parsed.data.file);
      // A new version after a request for changes goes straight back to the client.
      const status = review.status === "changes" ? "sent" : review.status;
      await db.query("update proof_reviews set status=$2, updated_at=now() where id=$1", [reviewId, status]);
      return { review, number, status };
    });
    if (result.status === "sent") await notify(actor, result.review, `Nova versão para aprovação: ${result.review.title} (v${result.number})`, emit);
    return get(actor, reviewId);
  }

  async function send(actor: Actor, reviewId: string, emit?: Emit) {
    const { review, rights } = await load(pool, actor, reviewId);
    if (!rights.manage) throw new ProofError(403, "FORBIDDEN");
    if (!review.client_id) throw new ProofError(400, "NO_CLIENT");
    if (review.status !== "draft") throw new ProofError(409, "ALREADY_SENT");
    await pool.query("update proof_reviews set status='sent', sent_at=now(), updated_at=now() where id=$1", [reviewId]);
    const version = (await pool.query("select max(number)::int n from proof_versions where review_id=$1", [reviewId])).rows[0].n;
    await notify(actor, review, `Arquivo para aprovação: ${review.title} (v${version}). Abra em Aprovações para comentar no arquivo e aprovar.`, emit);
    return get(actor, reviewId);
  }

  async function comment(actor: Actor, reviewId: string, raw: unknown) {
    const parsed = commentInput.safeParse(raw);
    if (!parsed.success) throw new ProofError(400, parsed.error.issues[0]?.message === "PIN_NEEDS_POSITION" ? "PIN_NEEDS_POSITION" : "INVALID_REQUEST");
    const input = parsed.data;
    return transaction(async db => {
      const { rights } = await load(db, actor, reviewId, true);
      if (!rights.comment) throw new ProofError(403, "FORBIDDEN");
      const version = (await db.query("select id from proof_versions where id=$1 and review_id=$2", [input.versionId, reviewId])).rows[0];
      if (!version) throw new ProofError(404, "VERSION_NOT_FOUND");
      // Whatever a client writes is for the client conversation; replies inherit their pin's audience.
      let visibility = rights.client ? "client" : input.visibility;
      let number: number | null = null;
      if (input.parentId) {
        const parent = (await db.query("select id, visibility from proof_comments where id=$1 and review_id=$2 and parent_id is null", [input.parentId, reviewId])).rows[0];
        if (!parent || (rights.client && parent.visibility !== "client")) throw new ProofError(404, "PARENT_NOT_FOUND");
        visibility = parent.visibility;
      } else {
        number = (await db.query("select coalesce(max(number),0)::int + 1 n from proof_comments where review_id=$1", [reviewId])).rows[0].n;
      }
      const total = (await db.query("select count(*)::int n from proof_comments where review_id=$1", [reviewId])).rows[0].n;
      if (total >= LIMITS.comments) throw new ProofError(409, "TOO_MANY_COMMENTS");
      const row = (await db.query(
        `insert into proof_comments (id, review_id, version_id, parent_id, number, x, y, page, body, author_id, author_kind, visibility)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id, number`,
        [randomUUID(), reviewId, input.versionId, input.parentId ?? null, number, input.parentId ? null : input.x, input.parentId ? null : input.y, input.page,
          input.body, actor.id, rights.client ? "client" : "member", visibility])).rows[0];
      await db.query("update proof_reviews set updated_at=now() where id=$1", [reviewId]);
      return row;
    });
  }

  async function setStatus(actor: Actor, reviewId: string, commentId: string, raw: unknown) {
    const parsed = statusInput.safeParse(raw);
    if (!parsed.success) throw new ProofError(400, "INVALID_REQUEST");
    const { rights } = await load(pool, actor, reviewId);
    if (!rights.manage) throw new ProofError(403, "FORBIDDEN");
    const resolved = parsed.data.status === "resolved";
    const row = (await pool.query(
      `update proof_comments set status=$3, resolved_by=$4, resolved_at=$5 where id=$1 and review_id=$2 and parent_id is null returning id, status`,
      [commentId, reviewId, parsed.data.status, resolved ? actor.id : null, resolved ? new Date().toISOString() : null])).rows[0];
    if (!row) throw new ProofError(404, "COMMENT_NOT_FOUND");
    return row;
  }

  /** Turns a pin into an adjustment task in the same project, linked back to the pin. */
  async function toTask(actor: Actor, reviewId: string, commentId: string) {
    return transaction(async db => {
      const { review, rights } = await load(db, actor, reviewId, true);
      if (!rights.manage || !canPerform(actor, "create")) throw new ProofError(403, "FORBIDDEN");
      const pin = (await db.query("select c.*, v.number version from proof_comments c join proof_versions v on v.id=c.version_id where c.id=$1 and c.review_id=$2 and c.parent_id is null for update of c", [commentId, reviewId])).rows[0];
      if (!pin) throw new ProofError(404, "COMMENT_NOT_FOUND");
      if (pin.task_id) return { taskId: pin.task_id };
      const taskId = randomUUID();
      const title = `${review.title} · #${pin.number}: ${String(pin.body).split("\n")[0]}`.slice(0, 200);
      await db.query(
        `insert into tasks (id, title, description, project_id, created_by, status, visibility, start_after, created_at, updated_at)
         values ($1,$2,$3,$4,$5,'todo','public',null,now(),now())`,
        [taskId, title, `${pin.body}\n\n(Marcação #${pin.number} na v${pin.version} de "${review.title}")`, review.project_id, actor.id]);
      await db.query("update proof_comments set task_id=$2 where id=$1", [commentId, taskId]);
      return { taskId };
    });
  }

  async function decide(actor: Actor, reviewId: string, raw: unknown, emit?: Emit) {
    const parsed = decisionInput.safeParse(raw);
    if (!parsed.success) throw new ProofError(400, "INVALID_REQUEST");
    const outcome = await transaction(async db => {
      const { review, rights } = await load(db, actor, reviewId, true);
      if (!rights.decide) throw new ProofError(review.status === "sent" ? 403 : 409, review.status === "sent" ? "FORBIDDEN" : "NOT_PENDING");
      const version = (await db.query("select id, number from proof_versions where review_id=$1 order by number desc limit 1", [reviewId])).rows[0];
      await db.query("update proof_versions set decision=$2, decided_by=$3, decided_at=now(), decision_note=$4 where id=$1", [version.id, parsed.data.decision, actor.id, parsed.data.note ?? null]);
      await db.query("update proof_reviews set status=$2, updated_at=now() where id=$1", [reviewId, parsed.data.decision]);
      // Task automations can react ("when the client approves, move the task to Completed"). Like the tasks trigger,
      // events are only recorded for organizations that have an enabled rule.
      if (review.task_id) {
        await db.query(
          `insert into task_events (organization_id, task_id, project_id, kind, changes)
           select $1, $2, $3, 'proof', $4::jsonb where exists (select 1 from task_automation_rules where organization_id=$1 and enabled)`,
          [review.organization_id, review.task_id, review.project_id, JSON.stringify({ proof: { decision: parsed.data.decision, reviewId, title: review.title, version: version.number } })]);
      }
      return { review, version: version.number };
    });
    const note = parsed.data.note ? `: ${parsed.data.note}` : "";
    await notify(actor, outcome.review, parsed.data.decision === "approved"
      ? `Aprovado: ${outcome.review.title} (v${outcome.version})${note}`
      : `Ajustes pedidos em ${outcome.review.title} (v${outcome.version})${note}`, emit);
    return get(actor, reviewId);
  }

  async function remove(actor: Actor, reviewId: string) {
    const { review, rights } = await load(pool, actor, reviewId);
    if (!rights.manage || review.status !== "draft") throw new ProofError(403, "FORBIDDEN");
    await pool.query("delete from proof_reviews where id=$1", [reviewId]);
    return { id: reviewId };
  }

  return { list, create, get, newVersion, send, comment, setStatus, toTask, decide, remove };
}
