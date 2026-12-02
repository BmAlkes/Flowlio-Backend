import crypto, { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { canManageClients, type Actor } from "../../security/resource-policy";
import { logger } from "../../utils/logger.util";
import { buildReport, DEFAULT_SECTIONS, isEmptyWeek, SECTIONS, type ReportData, type Sections } from "./data";
import { fallbackSummary, LANGUAGES, renderReportEmail, subjectFor } from "./email";

export class ReportError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

type Db = Pool | PoolClient;
export type Send = (input: { to: string; subject: string; html: string; fromName: string }) => Promise<boolean>;
export type Summarize = (data: ReportData, language: string, report: { organizationId: string; createdBy: string | null }) => Promise<string | null>;
export type Notify = (db: Db, input: { organizationId: string; userId: string; title: string; message: string; data: Record<string, unknown> }) => Promise<void>;
export type Deps = { send: Send; summarize: Summarize; notify: Notify; secret: string; portalUrl: string; unsubscribeBase: string };

export const LIMITS = { recipients: 10, summary: 3000 };
/** With review on, the draft is ready this many hours before sending. */
export const REVIEW_HOURS = 2;

const timeZone = z.string().min(1).max(64).refine(value => { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } });
const configInput = z.object({
  enabled: z.boolean(),
  weekday: z.number().int().min(0).max(6),
  hour: z.number().int().min(0).max(23),
  timezone: timeZone,
  language: z.enum(LANGUAGES),
  recipients: z.array(z.string().trim().toLowerCase().email().max(200)).max(LIMITS.recipients),
  sections: z.object(Object.fromEntries(SECTIONS.map(key => [key, z.boolean()])) as Record<(typeof SECTIONS)[number], z.ZodBoolean>).strict(),
  review: z.boolean(),
  reviewerId: z.string().min(1).max(128).nullable().optional(),
}).strict().refine(input => !input.enabled || input.recipients.length > 0, { message: "NO_RECIPIENTS" });
const runEdit = z.object({ summary: z.string().trim().max(LIMITS.summary) }).strict();

const configColumns = `r.id, r.project_id as "projectId", r.enabled, r.weekday, r.hour, r.timezone, r.language, r.recipients, r.sections, r.review,
  r.reviewer_id as "reviewerId", r.last_sent_at as "lastSentAt"`;

/** Weekday (0 = Sunday), hour and calendar day in the report's time zone. */
export function localTime(date: Date, zone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(date).map(part => [part.type, part.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { weekday, hour: Number(parts.hour), day: `${parts.year}-${parts.month}-${parts.day}` };
}

export function unsubscribeToken(reportId: string, email: string, secret: string) {
  return crypto.createHmac("sha256", secret).update(`client-report:${reportId}:${email.toLowerCase()}`).digest("base64url").slice(0, 32);
}

export function createClientReports(pool: Pool, deps: Deps) {
  function manager(actor: Actor) {
    if (!actor.organizationId || actor.role === "client" || !canManageClients(actor)) throw new ReportError(403, "FORBIDDEN");
    return actor.organizationId;
  }

  async function project(db: Db, organizationId: string, projectId: string) {
    const row = (await db.query(
      `select p.id, p.name, c.email as "clientEmail", c.name as "clientName" from projects p left join clients c on c.id=p.client_id
       where p.id=$1 and p.organization_id=$2`, [projectId, organizationId])).rows[0];
    if (!row) throw new ReportError(404, "PROJECT_NOT_FOUND");
    return row as { id: string; name: string; clientEmail: string | null; clientName: string | null };
  }

  const sectionsOf = (value: unknown): Sections => ({ ...DEFAULT_SECTIONS, ...((value as Partial<Sections>) ?? {}) });
  const fromName = (data: ReportData) => `${data.organizationName} via Flowlio`;
  const unsubscribeUrl = (reportId: string, email: string) =>
    `${deps.unsubscribeBase}?r=${encodeURIComponent(reportId)}&e=${encodeURIComponent(email)}&t=${unsubscribeToken(reportId, email, deps.secret)}`;

  async function list(actor: Actor) {
    const organizationId = manager(actor);
    const projects = (await pool.query(
      `select p.id as "projectId", p.name as "projectName", p.status, c.name as "clientName", c.email as "clientEmail",
         (select row_to_json(x) from (select ${configColumns} from client_reports r where r.project_id=p.id) x) as report,
         (select row_to_json(y) from (select id, status, sent_at as "sentAt", send_at as "sendAt" from client_report_runs where project_id=p.id order by created_at desc limit 1) y) as "lastRun"
       from projects p left join clients c on c.id=p.client_id
       where p.organization_id=$1 and p.client_id is not null and lower(coalesce(p.status,'')) not in ('completed','cancelled','archived')
       order by p.name limit 300`, [organizationId])).rows;
    const drafts = (await pool.query(
      `select x.id, x.project_id as "projectId", p.name as "projectName", x.send_at as "sendAt" from client_report_runs x join projects p on p.id=x.project_id
       where x.organization_id=$1 and x.status='draft' order by x.send_at`, [organizationId])).rows;
    const members = (await pool.query(
      `select u.id, coalesce(nullif(u.name,''), u.email) as name from user_organizations m join users u on u.id=m.user_id
       where m.organization_id=$1 and m.status='active' and u.role <> 'client' order by name`, [organizationId])).rows;
    return { projects, drafts, members };
  }

  async function save(actor: Actor, projectId: string, raw: unknown) {
    const organizationId = manager(actor);
    await project(pool, organizationId, projectId);
    const parsed = configInput.safeParse(raw);
    if (!parsed.success) throw new ReportError(400, parsed.error.issues.some(issue => issue.message === "NO_RECIPIENTS") ? "NO_RECIPIENTS" : "INVALID_REQUEST");
    const input = parsed.data;
    let reviewerId = input.reviewerId ?? actor.id;
    const member = (await pool.query("select 1 from user_organizations m join users u on u.id=m.user_id where m.organization_id=$1 and m.user_id=$2 and m.status='active' and u.role <> 'client'", [organizationId, reviewerId])).rowCount;
    if (!member) reviewerId = actor.id;
    await pool.query(
      `insert into client_reports (id, organization_id, project_id, enabled, weekday, hour, timezone, language, recipients, sections, review, reviewer_id, created_by, created_at, updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,now(),now())
       on conflict (project_id) do update set enabled=excluded.enabled, weekday=excluded.weekday, hour=excluded.hour, timezone=excluded.timezone,
         language=excluded.language, recipients=excluded.recipients, sections=excluded.sections, review=excluded.review, reviewer_id=excluded.reviewer_id, updated_at=now()`,
      [randomUUID(), organizationId, projectId, input.enabled, input.weekday, input.hour, input.timezone, input.language, JSON.stringify([...new Set(input.recipients)]),
        JSON.stringify(input.sections), input.review, reviewerId, actor.id]);
    return (await pool.query(`select ${configColumns} from client_reports r where r.project_id=$1`, [projectId])).rows[0];
  }

  async function configOf(db: Db, organizationId: string, projectId: string) {
    return (await db.query(`select ${configColumns} from client_reports r where r.project_id=$1 and r.organization_id=$2`, [projectId, organizationId])).rows[0] ?? null;
  }

  /** What the e-mail looks like this week. Lio's summary is written only when the real e-mail is prepared. */
  async function preview(actor: Actor, projectId: string, raw: unknown) {
    const organizationId = manager(actor);
    const info = await project(pool, organizationId, projectId);
    const config = await configOf(pool, organizationId, projectId);
    const overrides = z.object({ language: z.enum(LANGUAGES).optional(), sections: z.record(z.string(), z.boolean()).optional() }).strip().safeParse(raw ?? {});
    const language = (overrides.success && overrides.data.language) || config?.language || "pt";
    const sections = sectionsOf({ ...(config?.sections ?? {}), ...(overrides.success ? overrides.data.sections : {}) });
    const data = await buildReport(pool, projectId, new Date(), sections);
    if (!data) throw new ReportError(404, "PROJECT_NOT_FOUND");
    const html = renderReportEmail({ data, language, sections, summary: fallbackSummary(data, language), reviewerName: null, recipientName: info.clientName, portalUrl: deps.portalUrl, unsubscribeUrl: "#" });
    return { subject: subjectFor(data, language), html, empty: isEmptyWeek(data) };
  }

  async function sendTest(actor: Actor, projectId: string, raw: unknown) {
    const result = await preview(actor, projectId, raw);
    const me = (await pool.query<{ email: string }>("select email from users where id=$1", [actor.id])).rows[0];
    if (!me?.email) throw new ReportError(400, "NO_EMAIL");
    const organizationName = (await pool.query<{ name: string }>("select name from organizations where id=$1", [actor.organizationId])).rows[0]?.name ?? "Flowlio";
    const ok = await deps.send({ to: me.email, subject: `[Teste] ${result.subject}`, html: result.html, fromName: `${organizationName} via Flowlio` });
    if (!ok) throw new ReportError(502, "SEND_FAILED");
    return { sentTo: me.email };
  }

  async function ownedRun(db: Db, actor: Actor, runId: string, lock = false) {
    const organizationId = manager(actor);
    const run = (await db.query(`select * from client_report_runs where id=$1 and organization_id=$2 ${lock ? "for update" : ""}`, [runId, organizationId])).rows[0];
    if (!run) throw new ReportError(404, "NOT_FOUND");
    return run;
  }

  async function runView(db: Db, run: Record<string, any>) {
    const report = (await db.query("select * from client_reports where id=$1", [run.report_id])).rows[0];
    const sections = sectionsOf(report?.sections);
    const html = renderReportEmail({ data: run.data, language: report?.language ?? "pt", sections, summary: run.summary ?? "", reviewerName: null, recipientName: null, portalUrl: deps.portalUrl, unsubscribeUrl: "#" });
    return { id: run.id, projectId: run.project_id, status: run.status, summary: run.summary ?? "", sendAt: run.send_at, sentAt: run.sent_at, recipients: report?.recipients ?? [], subject: subjectFor(run.data, report?.language ?? "pt"), html };
  }

  async function getRun(actor: Actor, runId: string) {
    return runView(pool, await ownedRun(pool, actor, runId));
  }

  async function editRun(actor: Actor, runId: string, raw: unknown) {
    const parsed = runEdit.safeParse(raw);
    if (!parsed.success) throw new ReportError(400, "INVALID_REQUEST");
    const run = await ownedRun(pool, actor, runId);
    if (run.status !== "draft") throw new ReportError(409, "NOT_A_DRAFT");
    await pool.query("update client_report_runs set summary=$2, reviewed_by=$3 where id=$1", [runId, parsed.data.summary, actor.id]);
    return getRun(actor, runId);
  }

  async function skipRun(actor: Actor, runId: string) {
    const run = await ownedRun(pool, actor, runId);
    if (run.status !== "draft") throw new ReportError(409, "NOT_A_DRAFT");
    await pool.query("update client_report_runs set status='skipped', reviewed_by=$2 where id=$1", [runId, actor.id]);
    return getRun(actor, runId);
  }

  async function sendRunNow(actor: Actor, runId: string) {
    const run = await ownedRun(pool, actor, runId);
    if (run.status !== "draft") throw new ReportError(409, "NOT_A_DRAFT");
    await pool.query("update client_report_runs set send_at=now(), reviewed_by=$2 where id=$1", [runId, actor.id]);
    await deliver(pool, runId);
    return getRun(actor, runId);
  }

  /** Sends one prepared week to every recipient. A run is sent once: its status changes before the e-mails go out. */
  async function deliver(db: Db, runId: string) {
    const claimed = (await db.query("update client_report_runs set status='sending' where id=$1 and status='draft' returning *", [runId])).rows[0];
    if (!claimed) return;
    const report = (await db.query("select * from client_reports where id=$1", [claimed.report_id])).rows[0];
    if (!report?.enabled) { await db.query("update client_report_runs set status='skipped' where id=$1", [runId]); return; }
    const reviewer = claimed.reviewed_by ? (await db.query<{ name: string }>("select name from users where id=$1", [claimed.reviewed_by])).rows[0]?.name ?? null : null;
    const sections = sectionsOf(report.sections);
    let sent = 0;
    for (const email of (report.recipients ?? []) as string[]) {
      const html = renderReportEmail({ data: claimed.data, language: report.language, sections, summary: claimed.summary ?? "", reviewerName: reviewer, recipientName: null, portalUrl: deps.portalUrl, unsubscribeUrl: unsubscribeUrl(report.id, email) });
      try {
        if (await deps.send({ to: email, subject: subjectFor(claimed.data, report.language), html, fromName: fromName(claimed.data) })) sent++;
      } catch (error) {
        logger.warn("Client report e-mail failed", { error: (error as Error)?.message });
      }
    }
    await db.query("update client_report_runs set status=$2, sent_at=now() where id=$1", [runId, sent ? "sent" : "failed"]);
    if (sent) await db.query("update client_reports set last_sent_at=now() where id=$1", [report.id]);
  }

  /** Called every hour by the job queue: prepares the weeks that are due, then sends the drafts whose time has come. */
  async function processDue(now: Date) {
    const reports = (await pool.query("select * from client_reports where enabled=true")).rows;
    for (const report of reports) {
      try {
        const local = localTime(now, report.timezone);
        const buildHour = report.review ? Math.max(0, report.hour - REVIEW_HOURS) : report.hour;
        if (local.weekday !== report.weekday || local.hour !== buildHour) continue;
        const exists = (await pool.query("select 1 from client_report_runs where report_id=$1 and week_key=$2", [report.id, local.day])).rowCount;
        if (exists) continue;
        const sections = sectionsOf(report.sections);
        const data = await buildReport(pool, report.project_id, now, sections);
        if (!data) continue;
        const empty = isEmptyWeek(data);
        const summary = empty || !sections.summary ? "" : (await deps.summarize(data, report.language, { organizationId: report.organization_id, createdBy: report.created_by }).catch(() => null)) ?? fallbackSummary(data, report.language);
        const sendAt = new Date(now.getTime() + (report.hour - buildHour) * 60 * 60 * 1000);
        const runId = randomUUID();
        const inserted = (await pool.query(
          `insert into client_report_runs (id, report_id, organization_id, project_id, week_key, status, data, summary, send_at, created_at)
           values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,now()) on conflict (report_id, week_key) do nothing returning id`,
          [runId, report.id, report.organization_id, report.project_id, local.day, empty ? "skipped" : "draft", JSON.stringify(data), summary, sendAt])).rowCount;
        if (!inserted || empty || !report.review || !report.reviewer_id) continue;
        await deps.notify(pool, {
          organizationId: report.organization_id, userId: report.reviewer_id,
          title: `Relatório semanal pronto para revisar: ${data.projectName}`.slice(0, 200),
          message: "Revise o resumo ou pule esta semana. Sem revisão, ele é enviado no horário marcado.",
          data: { clientReportRunId: runId, projectId: report.project_id },
        });
      } catch (error) {
        logger.error("Client report preparation failed", { reportId: report.id, error: (error as Error)?.message });
      }
    }
    const due = (await pool.query("select id from client_report_runs where status='draft' and send_at <= $1 order by send_at limit 200", [now])).rows;
    for (const run of due) {
      try { await deliver(pool, run.id); } catch (error) { logger.error("Client report delivery failed", { runId: run.id, error: (error as Error)?.message }); }
    }
  }

  /** The "stop receiving" link: removes that one address from that one report. */
  async function unsubscribe(reportId: string, email: string, token: string) {
    const expected = unsubscribeToken(reportId, email, deps.secret);
    if (typeof token !== "string" || token.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected))) throw new ReportError(400, "INVALID_LINK");
    await pool.query(
      `update client_reports set recipients=coalesce((select jsonb_agg(value) from jsonb_array_elements(recipients) value where lower(value #>> '{}') <> lower($2)), '[]'::jsonb), updated_at=now() where id=$1`,
      [reportId, email]);
    return { unsubscribed: true };
  }

  return { list, save, preview, sendTest, getRun, editRun, skipRun, sendRunNow, processDue, unsubscribe, deliver };
}
