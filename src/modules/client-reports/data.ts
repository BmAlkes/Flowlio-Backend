import type { Pool, PoolClient } from "pg";

type Db = Pool | PoolClient;
export const SECTIONS = ["summary", "progress", "done", "next", "waiting", "hours"] as const;
export type Section = (typeof SECTIONS)[number];
export type Sections = Record<Section, boolean>;
export const DEFAULT_SECTIONS: Sections = { summary: true, progress: true, done: true, next: true, waiting: true, hours: false };

export type ReportData = {
  projectId: string; projectName: string; clientName: string | null;
  organizationName: string; organizationLogo: string | null;
  weekStart: string; weekEnd: string;
  progress: { percent: number; weekPercent: number; total: number; done: number };
  deadline: { date: string | null; onTrack: boolean; lateTasks: number };
  done: string[]; next: string[];
  waiting: { kind: "approval" | "request"; title: string; since: string }[];
  hours: number | null;
};

const DONE = "lower(coalesce(t.status,'')) in ('completed','done')";
const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * What the client sees about one week of a project. Only what the client may see is used:
 * tasks marked public, approvals sent to them and requests addressed to them.
 */
export async function buildReport(db: Db, projectId: string, now: Date, sections: Sections): Promise<ReportData | null> {
  const project = (await db.query(
    `select p.id, p.name, p.end_date, c.name as client_name, o.name as org_name, o.logo as org_logo
     from projects p join organizations o on o.id=p.organization_id left join clients c on c.id=p.client_id where p.id=$1`, [projectId])).rows[0];
  if (!project) return null;
  const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const counts = (await db.query<{ total: number; done: number; week: number; late: number }>(
    `select count(*)::int total,
       count(*) filter (where ${DONE})::int done,
       count(*) filter (where ${DONE} and t.updated_at >= $2)::int week,
       count(*) filter (where not ${DONE} and t.end_date < $3)::int late
     from tasks t where t.project_id=$1 and t.visibility='public' and t.parent_id is null`, [projectId, weekStart, now])).rows[0];
  const percent = counts.total ? Math.round((counts.done / counts.total) * 100) : 0;
  const weekPercent = counts.total ? Math.round((counts.week / counts.total) * 100) : 0;

  const done = sections.done ? (await db.query<{ title: string }>(
    `select t.title from tasks t where t.project_id=$1 and t.visibility='public' and ${DONE} and t.updated_at >= $2 order by t.updated_at desc limit 10`,
    [projectId, weekStart])).rows.map(row => row.title) : [];
  const next = sections.next ? (await db.query<{ title: string }>(
    `select t.title from tasks t where t.project_id=$1 and t.visibility='public' and not ${DONE}
       and (lower(coalesce(t.status,'')) = 'in_progress' or (t.end_date is not null and t.end_date <= $2))
     order by t.end_date nulls last limit 8`, [projectId, nextWeek])).rows.map(row => row.title) : [];

  const waiting: ReportData["waiting"] = [];
  if (sections.waiting) {
    const approvals = (await db.query<{ title: string; sent_at: Date | null }>(
      "select title, sent_at from proof_reviews where project_id=$1 and status='sent' order by sent_at limit 10", [projectId])).rows;
    for (const row of approvals) waiting.push({ kind: "approval", title: row.title, since: row.sent_at ? day(new Date(row.sent_at)) : day(now) });
    const requests = (await db.query<{ title: string; created_at: Date }>(
      "select title, created_at from client_requests where project_id=$1 and state='open' order by created_at limit 10", [projectId])).rows;
    for (const row of requests) waiting.push({ kind: "request", title: row.title, since: day(new Date(row.created_at)) });
  }

  let hours: number | null = null;
  if (sections.hours) {
    const minutes = (await db.query<{ minutes: number }>(
      "select coalesce(sum(duration),0)::int minutes from time_entries where project_id=$1 and start_time >= $2 and start_time < $3", [projectId, weekStart, now])).rows[0].minutes;
    hours = Math.round((minutes / 60) * 10) / 10;
  }

  const deadline = project.end_date ? day(new Date(project.end_date)) : null;
  return {
    projectId, projectName: project.name, clientName: project.client_name ?? null,
    organizationName: project.org_name, organizationLogo: project.org_logo ?? null,
    weekStart: day(weekStart), weekEnd: day(now),
    progress: { percent, weekPercent, total: counts.total, done: counts.done },
    deadline: { date: deadline, onTrack: counts.late === 0 && (!deadline || deadline >= day(now) || percent === 100), lateTasks: counts.late },
    done, next, waiting, hours,
  };
}

/** True when nothing happened and nothing is pending: the week is skipped instead of sending an empty e-mail. */
export function isEmptyWeek(data: ReportData) {
  return !data.done.length && !data.next.length && !data.waiting.length && !data.progress.weekPercent && !(data.hours ?? 0);
}
