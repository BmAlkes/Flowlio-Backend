import { z } from "zod";
import { canManageClients, canViewProjectFinancials, type Actor } from "../../security/resource-policy";
import type { FieldDefinition } from "../custom-fields/values";

/**
 * What a dashboard widget may ask for. Every table, column and expression comes from this file;
 * the request only picks names from these lists, so no user text ever becomes SQL.
 */
export const SOURCES = ["tasks", "projects", "leads", "clients", "time", "invoices"] as const;
export const PERIODS = ["7d", "30d", "90d", "12m", "ytd", "all"] as const;
export type Source = (typeof SOURCES)[number];
export type Unit = "count" | "hours" | "money" | "number" | "percent";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const widgetQuery = z.object({
  source: z.enum(SOURCES),
  measure: z.string().min(1).max(140).default("count"),
  agg: z.enum(["sum", "avg"]).default("sum"),
  groupBy: z.string().min(1).max(140).default("none"),
  dateField: z.string().max(20).optional(),
  filters: z.object({
    period: z.enum(PERIODS).default("all"),
    from: day.optional(),
    to: day.optional(),
    projectId: z.string().min(1).max(128).optional(),
    assignee: z.string().min(1).max(128).optional(),
    status: z.array(z.string().min(1).max(100)).max(30).optional(),
  }).strict().default({ period: "all" }),
}).strict();
export type WidgetQuery = z.infer<typeof widgetQuery>;

type Metric = { sql: string; unit: Unit; financial?: boolean };
type Group = { key: string; label?: "user" | "project" | "client" };
type Definition = {
  from: string;
  base: string[];
  /** Rows a person who is not an owner/manager may count; `$2` is their user id. */
  scope: (actor: Actor) => string | null;
  allowed?: (actor: Actor) => boolean;
  dates: Record<string, string>;
  metrics: Record<string, Metric>;
  groups: Record<string, Group>;
  status?: string;
  project?: string;
  assignee?: string;
  /** jsonb column holding custom field values, keyed by field id. */
  fields?: string;
};

const visibleProject = "(p.created_by=$2 or p.assigned_to=$2 or p.visibility='public')";
const ownedOrAssigned = (alias: string) => (actor: Actor) => canManageClients(actor) ? null : `(${alias}.assigned_to=$2 or ${alias}.created_by=$2)`;

export const DEFINITIONS: Record<Source, Definition> = {
  tasks: {
    from: "tasks t join projects p on p.id=t.project_id",
    base: ["p.organization_id=$1", "t.parent_id is null"],
    // Same rule as opening a task: the project and the task must both be visible to the person.
    scope: () => `${visibleProject} and (t.created_by=$2 or t.assigned_to=$2 or t.visibility='public')`,
    dates: { created: "t.created_at", due: "t.end_date", start: "t.start_date" },
    metrics: {
      estimated_hours: { sql: "t.estimated_hours", unit: "hours" },
      actual_hours: { sql: "t.actual_hours", unit: "hours" },
      overdue: { sql: "(case when t.end_date < now() and lower(coalesce(t.status,'')) not in ('completed','done','concluded','concluída','concluida') then 1 else 0 end)", unit: "count" },
    },
    groups: {
      status: { key: "t.status" },
      assignee: { key: "t.assigned_to", label: "user" },
      project: { key: "t.project_id", label: "project" },
      client: { key: "p.client_id", label: "client" },
      visibility: { key: "t.visibility" },
    },
    status: "t.status",
    project: "t.project_id",
    assignee: "t.assigned_to",
    fields: "t.custom_fields",
  },
  projects: {
    from: "projects p",
    base: ["p.organization_id=$1"],
    scope: () => visibleProject,
    dates: { created: "p.created_at", start: "p.start_date", end: "p.end_date" },
    metrics: {
      budget: { sql: "p.budget", unit: "money", financial: true },
      progress: { sql: "p.progress", unit: "percent" },
    },
    groups: {
      status: { key: "p.status" },
      assignee: { key: "p.assigned_to", label: "user" },
      client: { key: "p.client_id", label: "client" },
      currency: { key: "p.currency_code" },
    },
    status: "p.status",
    project: "p.id",
    assignee: "p.assigned_to",
  },
  leads: {
    from: "clients c",
    base: ["c.organization_id=$1", "c.type='lead'"],
    scope: ownedOrAssigned("c"),
    dates: { created: "c.created_at", follow_up: "c.follow_up_at", last_contact: "c.last_interaction_at" },
    metrics: {
      value: { sql: "c.lead_value", unit: "money" },
      probability: { sql: "c.lead_probability", unit: "percent" },
      weighted_value: { sql: "(coalesce(c.lead_value,0) * coalesce(c.lead_probability,0) / 100.0)", unit: "money" },
    },
    groups: {
      status: { key: "c.status" },
      temperature: { key: "c.lead_temperature" },
      assignee: { key: "c.assigned_to", label: "user" },
      source: { key: "c.webhook_name" },
      industry: { key: "c.business_industry" },
    },
    status: "c.status",
    assignee: "c.assigned_to",
  },
  clients: {
    from: "clients c",
    base: ["c.organization_id=$1", "c.type='client'"],
    scope: ownedOrAssigned("c"),
    dates: { created: "c.created_at", last_contact: "c.last_interaction_at" },
    metrics: {},
    groups: {
      status: { key: "c.status" },
      industry: { key: "c.business_industry" },
      assignee: { key: "c.assigned_to", label: "user" },
      portal: { key: "(case when c.portal_access_enabled then 'on' else 'off' end)" },
    },
    status: "c.status",
    assignee: "c.assigned_to",
  },
  time: {
    from: "time_entries e join projects p on p.id=e.project_id",
    base: ["p.organization_id=$1"],
    // Owners and managers see everyone's hours on projects they can see; others only their own.
    scope: actor => canManageClients(actor) ? visibleProject : `${visibleProject} and e.user_id=$2`,
    dates: { started: "e.start_time" },
    metrics: {
      hours: { sql: "(coalesce(e.duration,0) / 60.0)", unit: "hours" },
      billable_hours: { sql: "(case when e.billable then coalesce(e.duration,0) / 60.0 else 0 end)", unit: "hours" },
    },
    groups: {
      person: { key: "e.user_id", label: "user" },
      project: { key: "e.project_id", label: "project" },
      client: { key: "p.client_id", label: "client" },
      billable: { key: "(case when e.billable then 'yes' else 'no' end)" },
    },
    status: "e.status",
    project: "e.project_id",
    assignee: "e.user_id",
  },
  invoices: {
    from: "invoices i",
    base: ["i.organization_id=$1"],
    scope: () => null,
    allowed: canViewProjectFinancials,
    dates: { created: "i.created_at", due: "i.due_date", paid: "i.date_paid" },
    metrics: { amount: { sql: "i.amount", unit: "money", financial: true } },
    groups: {
      status: { key: "i.status" },
      client: { key: "i.client_id", label: "client" },
      project: { key: "i.project_id", label: "project" },
      currency: { key: "i.currency_code" },
    },
    status: "i.status",
    project: "i.project_id",
  },
};

export const TIME_GROUPS = ["day", "week", "month", "quarter", "year"] as const;
const NUMERIC_FIELDS = ["number", "currency", "rating", "progress"];
const GROUPABLE_FIELDS = ["select", "boolean", "rating", "person", "text"];

export class QueryError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

/** Which sources, measures and groupings this person may use; the builder screen reads it. */
export function catalog(actor: Actor) {
  return Object.fromEntries(SOURCES.filter(source => DEFINITIONS[source].allowed?.(actor) ?? true).map(source => {
    const def = DEFINITIONS[source];
    const metrics = Object.entries(def.metrics).filter(([, metric]) => !metric.financial || canViewProjectFinancials(actor));
    return [source, {
      measures: ["count", ...metrics.map(([name]) => name)],
      units: Object.fromEntries([["count", "count"], ...metrics.map(([name, metric]) => [name, metric.unit])]),
      groups: ["none", ...Object.keys(def.groups), ...TIME_GROUPS],
      dates: Object.keys(def.dates),
      filters: { status: !!def.status, project: !!def.project, assignee: !!def.assignee },
      customFields: !!def.fields,
    }];
  }));
}

export function periodStart(filters: WidgetQuery["filters"], now: Date): Date | null {
  if (filters.from) return new Date(`${filters.from}T00:00:00Z`);
  const days = { "7d": 7, "30d": 30, "90d": 90 }[filters.period as "7d"];
  if (days) return new Date(now.getTime() - days * 86400000);
  if (filters.period === "12m") return new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), 1));
  if (filters.period === "ytd") return new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  return null;
}

export const fieldId = (name: string) => name.startsWith("field:") ? name.slice(6) : null;

export type BuildContext = {
  actor: Actor & { organizationId: string };
  timeZone: string;
  now: Date;
  /** Custom fields named by `measure` or `groupBy`, already checked to belong to the organization. */
  fields: Map<string, FieldDefinition>;
};

/** Turns a widget into one parameterized SQL statement returning `key`, `label` and `value` rows. */
export function buildQuery(query: WidgetQuery, ctx: BuildContext) {
  const def = DEFINITIONS[query.source];
  if (def.allowed && !def.allowed(ctx.actor)) throw new QueryError(403, "SOURCE_NOT_ALLOWED");
  const params: unknown[] = [ctx.actor.organizationId, ctx.actor.id];
  const param = (value: unknown) => { params.push(value); return `$${params.length}`; };
  const where = [...def.base];
  const scope = def.scope(ctx.actor);
  if (scope) where.push(scope);

  const dateName = query.dateField && def.dates[query.dateField] ? query.dateField : Object.keys(def.dates)[0];
  const dateColumn = def.dates[dateName];
  const { filters } = query;
  const start = periodStart(filters, ctx.now);
  if (start) where.push(`${dateColumn} >= ${param(start.toISOString())}`);
  if (filters.to) where.push(`${dateColumn} < ${param(new Date(new Date(`${filters.to}T00:00:00Z`).getTime() + 86400000).toISOString())}`);
  if (filters.status?.length && def.status) where.push(`${def.status} = any(${param(filters.status)}::text[])`);
  if (filters.projectId && def.project) where.push(`${def.project} = ${param(filters.projectId)}`);
  if (filters.assignee && def.assignee) where.push(`${def.assignee} = ${filters.assignee === "me" ? "$2" : param(filters.assignee)}`);

  const field = (name: string, allowedTypes: string[]) => {
    const id = fieldId(name);
    const definition = id ? ctx.fields.get(id) : undefined;
    if (!def.fields || !definition || !allowedTypes.includes(definition.type)) throw new QueryError(400, "UNKNOWN_FIELD");
    return { definition, ref: `${def.fields}->(${param(definition.id)}::text)` };
  };

  let unit: Unit = "count";
  let value = "count(*)";
  if (query.measure !== "count") {
    let expression: string;
    if (fieldId(query.measure)) {
      const { definition, ref } = field(query.measure, NUMERIC_FIELDS);
      expression = `(case when jsonb_typeof(${ref})='number' then (${ref})::text::numeric end)`;
      unit = definition.type === "currency" ? "money" : definition.type === "progress" ? "percent" : "number";
    } else {
      const metric = def.metrics[query.measure];
      if (!metric || (metric.financial && !canViewProjectFinancials(ctx.actor))) throw new QueryError(400, "UNKNOWN_MEASURE");
      expression = metric.sql;
      unit = metric.unit;
    }
    value = query.agg === "avg" ? `avg(${expression})` : `coalesce(sum(${expression}),0)`;
  }

  let key = "null::text";
  let label: Group["label"] | "person" | undefined;
  let byTime = false;
  if (TIME_GROUPS.includes(query.groupBy as never)) {
    byTime = true;
    const format = { day: "YYYY-MM-DD", week: "IYYY-\"W\"IW", month: "YYYY-MM", quarter: "YYYY-\"Q\"Q", year: "YYYY" }[query.groupBy as (typeof TIME_GROUPS)[number]];
    key = `to_char(date_trunc('${query.groupBy}', (${dateColumn})::timestamptz at time zone ${param(ctx.timeZone)}), '${format}')`;
    where.push(`${dateColumn} is not null`);
  } else if (fieldId(query.groupBy)) {
    const { definition, ref } = field(query.groupBy, GROUPABLE_FIELDS);
    key = `nullif(${ref.replace("->", "->>")}, '')`;
    if (definition.type === "person") label = "person";
  } else if (query.groupBy !== "none") {
    const group = def.groups[query.groupBy];
    if (!group) throw new QueryError(400, "UNKNOWN_GROUP");
    key = `${group.key}::text`;
    label = group.label;
  }

  // Names are looked up only for the groups that came back, so nothing outside the counted rows is read.
  const labels = {
    user: "(select coalesce(nullif(u.name,''), u.email) from users u where u.id=g.key)",
    person: "(select coalesce(nullif(u.name,''), u.email) from users u where u.id=g.key)",
    project: "(select x.name from projects x where x.id=g.key and x.organization_id=$1)",
    client: "(select x.name from clients x where x.id=g.key and x.organization_id=$1)",
  };
  const labelSql = label ? labels[label] : "g.key";
  const order = byTime ? "g.key asc" : "g.value desc nulls last, g.key asc nulls last";
  const sql = `select g.key, ${labelSql} as label, g.value from (
    select ${key} as key, ${value} as value from ${def.from} where ${where.join(" and ")} group by 1
  ) g order by ${order} limit ${MAX_ROWS + 1}`;
  // Postgres refuses unused parameters, so drop the person's id when nothing scopes by it (owners, invoices).
  if (!/\$2(?!\d)/.test(sql)) {
    params.splice(1, 1);
    return { sql: sql.replace(/\$(\d+)/g, (match, n) => Number(n) > 2 ? `$${Number(n) - 1}` : match), params, unit, byTime, dateField: dateName };
  }
  return { sql, params, unit, byTime, dateField: dateName };
}

export const MAX_ROWS = 50;
