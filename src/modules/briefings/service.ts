import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { canManageClients, type Actor } from "../../security/resource-policy";
import { logger } from "../../utils/logger.util";
import { addBriefingDoc } from "../project-docs/service";

export class BriefingError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export const LIMITS = { steps: 10, questions: 60, options: 20, shortText: 300, longText: 5000, files: 5, fileBytes: 7 * 1024 * 1024, forms: 50 };
export const FILE_TYPES = /^data:(image\/(png|jpeg|webp|gif)|application\/pdf);base64,/;
const QUESTION_TYPES = ["short", "long", "single", "multi", "date", "file"] as const;

export type Uploader = (dataUrl: string) => Promise<{ url: string }>;
export type LeadLimit = (organizationId: string) => Promise<{ hasAccess: boolean }>;
export type Route = (organizationId: string, lead: { id: string; name: string; email: string; phone: string | null; source: string; customFields: Record<string, string> }) => Promise<unknown>;
export type Deps = { upload: Uploader; leadLimit: LeadLimit; route: Route };

const id = z.string().min(1).max(128);
const question = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  label: z.string().trim().min(1).max(300),
  help: z.string().trim().max(500).optional(),
  type: z.enum(QUESTION_TYPES),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(100)).max(LIMITS.options).optional(),
}).strict().refine(q => !["single", "multi"].includes(q.type) || (q.options?.length ?? 0) >= 2, { message: "OPTIONS_REQUIRED" });
const step = z.object({ title: z.string().trim().min(1).max(120), questions: z.array(question).max(LIMITS.questions) }).strict();
const steps = z.array(step).min(1).max(LIMITS.steps)
  .refine(list => list.reduce((n, s) => n + s.questions.length, 0) <= LIMITS.questions, { message: "TOO_MANY_QUESTIONS" })
  .refine(list => { const ids = list.flatMap(s => s.questions.map(q => q.id)); return new Set(ids).size === ids.length; }, { message: "DUPLICATE_QUESTION" });
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/);

const createInput = z.object({ title: z.string().trim().min(1).max(200), intro: z.string().trim().max(2000).default(""), steps }).strict();
const updateInput = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  intro: z.string().trim().max(2000).optional(),
  slug: slug.optional(),
  steps: steps.optional(),
  destination: z.enum(["lead", "project"]).optional(),
  notifyUserIds: z.array(id).max(20).optional(),
  status: z.enum(["draft", "published"]).optional(),
}).strict();
const responseUpdate = z.object({ status: z.enum(["new", "lead", "project", "archived"]).optional(), projectId: id.nullable().optional() }).strict();
const answerValue = z.union([z.string().max(LIMITS.longText), z.array(z.string().max(100)).max(LIMITS.options)]);
const fileInput = z.object({ name: z.string().trim().min(1).max(200), data: z.string().regex(FILE_TYPES).max(Math.ceil(LIMITS.fileBytes * 4 / 3) + 100) }).strict();
const submitInput = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(200),
  phone: z.string().trim().max(40).optional(),
  answers: z.record(z.string(), answerValue).default({}),
  files: z.record(z.string(), z.array(fileInput).max(LIMITS.files)).default({}),
  consent: z.literal(true),
  // Left empty by people; bots fill every field.
  website: z.string().max(200).optional(),
}).strict();

export type Question = z.infer<typeof question>;
export type Step = z.infer<typeof step>;
type Answer = { questionId: string; label: string; type: Question["type"]; value: string | string[] };
type StoredFile = { questionId: string; name: string; url: string; type: string; size: number };

const bytesOf = (dataUrl: string) => {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Math.floor(base64.length * 3 / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
};
const fail = (issues: z.ZodIssue[]) => {
  const known = ["OPTIONS_REQUIRED", "TOO_MANY_QUESTIONS", "DUPLICATE_QUESTION"];
  const code = issues.map(issue => issue.message).find(message => known.includes(message));
  return new BriefingError(400, code ?? "INVALID_REQUEST");
};
const slugify = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "briefing";

/** Checks the answers against the form: required questions, known options, date format and lengths. */
export function validateAnswers(form: Step[], answers: Record<string, string | string[]>, files: Record<string, unknown[]>): Answer[] {
  const result: Answer[] = [];
  for (const q of form.flatMap(s => s.questions)) {
    if (q.type === "file") {
      if (q.required && !(files[q.id]?.length)) throw new BriefingError(400, "MISSING_ANSWER");
      continue;
    }
    const raw = answers[q.id];
    const empty = raw === undefined || (Array.isArray(raw) ? raw.length === 0 : raw.trim() === "");
    if (empty) {
      if (q.required) throw new BriefingError(400, "MISSING_ANSWER");
      continue;
    }
    if (q.type === "multi") {
      const list = Array.isArray(raw) ? raw : [raw];
      if (!list.every(item => q.options!.includes(item))) throw new BriefingError(400, "INVALID_ANSWER");
      result.push({ questionId: q.id, label: q.label, type: q.type, value: [...new Set(list)] });
      continue;
    }
    if (Array.isArray(raw)) throw new BriefingError(400, "INVALID_ANSWER");
    const value = raw.trim();
    if (q.type === "single" && !q.options!.includes(value)) throw new BriefingError(400, "INVALID_ANSWER");
    if (q.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BriefingError(400, "INVALID_ANSWER");
    if (q.type === "short" && value.length > LIMITS.shortText) throw new BriefingError(400, "INVALID_ANSWER");
    result.push({ questionId: q.id, label: q.label, type: q.type, value });
  }
  const fileQuestions = new Set(form.flatMap(s => s.questions.filter(q => q.type === "file").map(q => q.id)));
  if (Object.keys(files).some(key => !fileQuestions.has(key))) throw new BriefingError(400, "INVALID_ANSWER");
  return result;
}

/** The answers as lead custom fields, label → text, so they show on the lead like webhook fields. */
export function leadFields(answers: Answer[]) {
  const fields: Record<string, string> = {};
  for (const answer of answers) {
    const key = answer.label.slice(0, 100);
    fields[key] = Array.isArray(answer.value) ? answer.value.join(", ") : answer.value;
  }
  return fields;
}

const formColumns = `f.id, f.title, f.slug, f.intro, f.steps, f.destination, f.notify_user_ids as "notifyUserIds", f.status,
  f.created_at as "createdAt", f.updated_at as "updatedAt"`;
const responseColumns = `r.id, r.form_id as "formId", r.contact_name as "name", r.contact_email as "email", r.contact_phone as "phone",
  r.answers, r.files, r.lead_id as "leadId", r.project_id as "projectId", r.status, r.created_at as "createdAt"`;

const defaultDeps: Deps = {
  upload: async dataUrl => {
    const { uploadToCloudinary } = await import("../../utils/cloudinary.util");
    return { url: (await uploadToCloudinary(dataUrl, "briefings")).secure_url };
  },
  leadLimit: async organizationId => (await import("../../utils/plan-access.util")).canCreateLead(organizationId),
  route: async (organizationId, lead) => (await import("../../services/leadRouting.service")).applyRoutingRules(organizationId, lead),
};

export function createBriefings(pool: Pool, deps: Deps = defaultDeps) {
  /** Briefings hold personal data of prospects: the same people who manage leads manage them. */
  function manager(actor: Actor) {
    if (!actor.organizationId || actor.role === "client" || !canManageClients(actor)) throw new BriefingError(403, "FORBIDDEN");
    return actor.organizationId;
  }

  async function owned(db: Pool | PoolClient, organizationId: string, formId: string) {
    const row = (await db.query(`select ${formColumns} from briefing_forms f where f.id=$1 and f.organization_id=$2`, [formId, organizationId])).rows[0];
    if (!row) throw new BriefingError(404, "NOT_FOUND");
    return row;
  }

  async function freeSlug(organizationId: string, wanted: string, exceptId: string | null) {
    const taken = new Set((await pool.query<{ slug: string }>("select slug from briefing_forms where organization_id=$1 and id is distinct from $2", [organizationId, exceptId])).rows.map(row => row.slug));
    if (!taken.has(wanted)) return wanted;
    for (let n = 2; n < 1000; n++) {
      const candidate = `${wanted.slice(0, 55)}-${n}`;
      if (!taken.has(candidate)) return candidate;
    }
    throw new BriefingError(409, "SLUG_TAKEN");
  }

  async function list(actor: Actor) {
    const organizationId = manager(actor);
    const orgSlug = (await pool.query<{ slug: string }>("select slug from organizations where id=$1", [organizationId])).rows[0]?.slug ?? "";
    const forms = (await pool.query(
      `select ${formColumns},
        (select count(*)::int from briefing_responses r where r.form_id=f.id) as "responseCount",
        (select count(*)::int from briefing_responses r where r.form_id=f.id and r.status='new') as "newCount"
       from briefing_forms f where f.organization_id=$1 order by f.updated_at desc`, [organizationId])).rows;
    return { orgSlug, forms };
  }

  async function create(actor: Actor, raw: unknown) {
    const organizationId = manager(actor);
    const parsed = createInput.safeParse(raw);
    if (!parsed.success) throw fail(parsed.error.issues);
    const count = (await pool.query<{ n: number }>("select count(*)::int n from briefing_forms where organization_id=$1", [organizationId])).rows[0].n;
    if (count >= LIMITS.forms) throw new BriefingError(409, "TOO_MANY_FORMS");
    const formId = randomUUID();
    const formSlug = await freeSlug(organizationId, slugify(parsed.data.title), null);
    await pool.query(
      `insert into briefing_forms (id, organization_id, title, slug, intro, steps, destination, notify_user_ids, status, created_by)
       values ($1,$2,$3,$4,$5,$6::jsonb,'lead',$7::jsonb,'draft',$8)`,
      [formId, organizationId, parsed.data.title, formSlug, parsed.data.intro, JSON.stringify(parsed.data.steps), JSON.stringify([actor.id]), actor.id]);
    return owned(pool, organizationId, formId);
  }

  async function get(actor: Actor, formId: string) {
    const organizationId = manager(actor);
    const form = await owned(pool, organizationId, formId);
    const orgSlug = (await pool.query<{ slug: string }>("select slug from organizations where id=$1", [organizationId])).rows[0]?.slug ?? "";
    const members = (await pool.query(
      `select u.id, coalesce(nullif(u.name,''), u.email) as name from user_organizations uo join users u on u.id=uo.user_id
       where uo.organization_id=$1 and uo.status='active' and u.role <> 'client' order by name`, [organizationId])).rows;
    return { ...form, orgSlug, members };
  }

  async function update(actor: Actor, formId: string, raw: unknown) {
    const organizationId = manager(actor);
    await owned(pool, organizationId, formId);
    const parsed = updateInput.safeParse(raw);
    if (!parsed.success) throw fail(parsed.error.issues);
    const input = parsed.data;
    if (input.slug) {
      const clash = (await pool.query("select 1 from briefing_forms where organization_id=$1 and slug=$2 and id<>$3", [organizationId, input.slug, formId])).rowCount;
      if (clash) throw new BriefingError(409, "SLUG_TAKEN");
    }
    let notify = input.notifyUserIds;
    if (notify) {
      const members = new Set((await pool.query<{ user_id: string }>(
        "select uo.user_id from user_organizations uo join users u on u.id=uo.user_id where uo.organization_id=$1 and uo.user_id = any($2) and uo.status='active' and u.role <> 'client'", [organizationId, notify])).rows.map(row => row.user_id));
      notify = notify.filter(userId => members.has(userId));
    }
    await pool.query(
      `update briefing_forms set title=coalesce($3,title), intro=coalesce($4,intro), slug=coalesce($5,slug), steps=coalesce($6::jsonb,steps),
        destination=coalesce($7,destination), notify_user_ids=coalesce($8::jsonb,notify_user_ids), status=coalesce($9,status), updated_at=now()
       where id=$1 and organization_id=$2`,
      [formId, organizationId, input.title ?? null, input.intro ?? null, input.slug ?? null, input.steps ? JSON.stringify(input.steps) : null,
        input.destination ?? null, notify ? JSON.stringify(notify) : null, input.status ?? null]);
    return owned(pool, organizationId, formId);
  }

  async function remove(actor: Actor, formId: string) {
    const organizationId = manager(actor);
    await owned(pool, organizationId, formId);
    await pool.query("delete from briefing_forms where id=$1", [formId]);
    return { removed: true };
  }

  async function responses(actor: Actor, formId: string) {
    const organizationId = manager(actor);
    await owned(pool, organizationId, formId);
    return (await pool.query(`select ${responseColumns} from briefing_responses r where r.form_id=$1 order by r.created_at desc limit 500`, [formId])).rows;
  }

  async function ownedResponse(organizationId: string, responseId: string) {
    const row = (await pool.query(
      `select ${responseColumns}, f.title as "formTitle" from briefing_responses r join briefing_forms f on f.id=r.form_id
       where r.id=$1 and r.organization_id=$2`, [responseId, organizationId])).rows[0];
    if (!row) throw new BriefingError(404, "NOT_FOUND");
    return row;
  }

  async function response(actor: Actor, responseId: string) {
    return ownedResponse(manager(actor), responseId);
  }

  async function updateResponse(actor: Actor, responseId: string, raw: unknown) {
    const organizationId = manager(actor);
    await ownedResponse(organizationId, responseId);
    const parsed = responseUpdate.safeParse(raw);
    if (!parsed.success) throw new BriefingError(400, "INVALID_REQUEST");
    const { status, projectId } = parsed.data;
    if (projectId) {
      const found = (await pool.query("select 1 from projects where id=$1 and organization_id=$2", [projectId, organizationId])).rowCount;
      if (!found) throw new BriefingError(404, "PROJECT_NOT_FOUND");
    }
    await pool.query(
      `update briefing_responses set status=coalesce($2, case when $3::text is not null then 'project' else status end),
        project_id=case when $4 then $3 else project_id end where id=$1`,
      [responseId, status ?? null, projectId ?? null, projectId !== undefined]);
    if (projectId) {
      // The answers become a "Briefing" page in the project's Docs (once per answer and project).
      const row = await ownedResponse(organizationId, responseId);
      await addBriefingDoc(pool, { organizationId, projectId, responseId, name: row.name, answers: row.answers, files: row.files, userId: actor.id })
        .catch(error => logger.warn("Briefing doc was not created", { error: (error as Error)?.message }));
    }
    return ownedResponse(organizationId, responseId);
  }

  /** Creates (or updates) the lead for a response; used on submit and by the team afterwards. */
  async function toLead(organizationId: string, form: { title: string; createdBy: string | null }, row: { id: string; name: string; email: string; phone: string | null; answers: Answer[] }) {
    const fields = leadFields(row.answers);
    const existing = (await pool.query<{ id: string }>("select id from clients where organization_id=$1 and type='lead' and lower(email)=$2 limit 1", [organizationId, row.email])).rows[0];
    let leadId: string;
    if (existing) {
      leadId = existing.id;
      await pool.query("update clients set custom_fields=(coalesce(custom_fields::jsonb,'{}'::jsonb) || $2::jsonb)::json, last_interaction_at=now(), updated_at=now() where id=$1", [leadId, JSON.stringify(fields)]);
    } else {
      if (!(await deps.leadLimit(organizationId)).hasAccess) return null;
      const createdBy = form.createdBy ?? (await pool.query<{ user_id: string }>(
        "select uo.user_id from user_organizations uo join users u on u.id=uo.user_id where uo.organization_id=$1 and uo.status='active' and u.role <> 'client' order by uo.created_at limit 1", [organizationId])).rows[0]?.user_id;
      if (!createdBy) return null;
      leadId = randomUUID();
      await pool.query(
        `insert into clients (id, organization_id, name, email, phone, status, type, webhook_name, custom_fields, created_by, position, created_at, updated_at)
         values ($1,$2,$3,$4,$5,'New Lead','lead',$6,$7::json,$8,0,now(),now())`,
        [leadId, organizationId, row.name, row.email, row.phone, `Briefing: ${form.title}`.slice(0, 200), JSON.stringify(fields), createdBy]);
      deps.route(organizationId, { id: leadId, name: row.name, email: row.email, phone: row.phone, source: `Briefing: ${form.title}`, customFields: fields })
        .catch(error => logger.warn("Briefing lead routing failed", { error: (error as Error)?.message }));
    }
    await pool.query("update briefing_responses set lead_id=$2, status=case when status='new' then 'lead' else status end where id=$1", [row.id, leadId]);
    return leadId;
  }

  async function createLead(actor: Actor, responseId: string) {
    const organizationId = manager(actor);
    const row = await ownedResponse(organizationId, responseId);
    const form = (await pool.query("select title, created_by as \"createdBy\" from briefing_forms where id=$1", [row.formId])).rows[0];
    const leadId = await toLead(organizationId, form, row);
    if (!leadId) throw new BriefingError(403, "LEAD_LIMIT");
    return ownedResponse(organizationId, responseId);
  }

  // ── Public side: no account, looked up by the organization's slug and the form's slug ──

  async function published(orgSlug: string, formSlug: string) {
    const row = (await pool.query(
      `select f.id, f.organization_id as "organizationId", f.title, f.intro, f.steps, f.destination, f.notify_user_ids as "notifyUserIds",
        f.created_by as "createdBy", o.name as "organizationName", o.logo as "organizationLogo"
       from briefing_forms f join organizations o on o.id=f.organization_id
       where o.slug=$1 and f.slug=$2 and f.status='published'`, [orgSlug, formSlug])).rows[0];
    if (!row) throw new BriefingError(404, "NOT_FOUND");
    return row;
  }

  async function publicForm(orgSlug: string, formSlug: string) {
    const form = await published(orgSlug, formSlug);
    return { title: form.title, intro: form.intro, steps: form.steps, organizationName: form.organizationName, organizationLogo: form.organizationLogo };
  }

  async function submit(orgSlug: string, formSlug: string, raw: unknown) {
    const form = await published(orgSlug, formSlug);
    const parsed = submitInput.safeParse(raw);
    if (!parsed.success) throw new BriefingError(400, parsed.error.issues.some(issue => issue.path[0] === "consent") ? "CONSENT_REQUIRED" : "INVALID_REQUEST");
    const input = parsed.data;
    // A filled honeypot gets the same answer as a real submission, and nothing is saved.
    if (input.website) return { received: true };
    const answers = validateAnswers(form.steps, input.answers, input.files);

    const fileList = Object.entries(input.files).flatMap(([questionId, items]) => items.map(item => ({ questionId, ...item })));
    if (fileList.length > LIMITS.files) throw new BriefingError(413, "TOO_MANY_FILES");
    if (fileList.reduce((sum, item) => sum + bytesOf(item.data), 0) > LIMITS.fileBytes) throw new BriefingError(413, "FILES_TOO_LARGE");
    const stored: StoredFile[] = [];
    for (const item of fileList) {
      const { url } = await deps.upload(item.data);
      stored.push({ questionId: item.questionId, name: item.name, url, type: item.data.slice(5, item.data.indexOf(";")), size: bytesOf(item.data) });
    }

    const responseId = randomUUID();
    await pool.query(
      `insert into briefing_responses (id, organization_id, form_id, contact_name, contact_email, contact_phone, answers, files, status, consent_at, created_at)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,'new',now(),now())`,
      [responseId, form.organizationId, form.id, input.name, input.email, input.phone || null, JSON.stringify(answers), JSON.stringify(stored)]);

    if (form.destination === "lead") {
      try {
        await toLead(form.organizationId, form, { id: responseId, name: input.name, email: input.email, phone: input.phone || null, answers });
      } catch (error) {
        // The response is saved either way; the team can create the lead from it.
        logger.warn("Briefing lead creation failed", { error: (error as Error)?.message });
      }
    }

    try {
      const team = (await pool.query<{ user_id: string }>(
        "select uo.user_id from user_organizations uo join users u on u.id=uo.user_id where uo.organization_id=$1 and uo.user_id = any($2) and uo.status='active' and u.role <> 'client'",
        [form.organizationId, form.notifyUserIds ?? []])).rows.map(row => row.user_id);
      for (const userId of [...new Set(team)]) {
        await pool.query(
          `insert into notifications (id, user_id, organization_id, type, title, message, data, read, created_at) values ($1,$2,$3,'system',$4,$5,$6,false,now())`,
          [randomUUID(), userId, form.organizationId, `Novo briefing: ${form.title}`.slice(0, 200), `${input.name} respondeu o briefing.`.slice(0, 500),
            JSON.stringify({ briefingId: form.id, responseId })]);
      }
    } catch (error) {
      logger.warn("Briefing notifications failed", { error: (error as Error)?.message });
    }
    return { received: true };
  }

  return { list, create, get, update, remove, responses, response, updateResponse, createLead, publicForm, submit };
}
