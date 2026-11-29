import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { canManageClients, canPerform, type Actor } from "../../security/resource-policy";
import type { FieldDefinition } from "../custom-fields/values";
import { buildQuery, catalog, fieldId, MAX_ROWS, QueryError, widgetQuery } from "./sources";

export { QueryError as DashboardError } from "./sources";

export const LIMITS = { dashboards: 50, widgets: 24, title: 120 };
export const CHARTS = ["bar", "column", "pie", "line", "number", "table"] as const;

const widget = widgetQuery.extend({
  id: z.string().min(1).max(64),
  title: z.string().trim().max(LIMITS.title).default(""),
  chart: z.enum(CHARTS).default("bar"),
  size: z.enum(["sm", "md", "lg"]).default("md"),
});
const createInput = z.object({
  title: z.string().trim().min(1).max(LIMITS.title),
  shared: z.boolean().default(false),
  widgets: z.array(widget).max(LIMITS.widgets).default([]),
}).strict();
const updateInput = z.object({
  title: z.string().trim().min(1).max(LIMITS.title).optional(),
  shared: z.boolean().optional(),
  widgets: z.array(widget).max(LIMITS.widgets).optional(),
}).strict();
const runInput = widgetQuery.extend({ timeZone: z.string().max(64).optional() });

const STAFF = ["superadmin", "subadmin", "user", "operator", "viewer"];

function member(actor: Actor) {
  if (!actor.organizationId || !STAFF.includes(actor.role)) throw new QueryError(403, "FORBIDDEN");
  return actor.organizationId;
}

export function validTimeZone(value: unknown) {
  if (typeof value !== "string" || !value) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

export function createDashboards(pool: Pool, now: () => Date = () => new Date()) {
  const view = (row: Record<string, any>, actor: Actor) => ({
    id: row.id, title: row.title, shared: row.shared, widgets: row.widgets, ownerId: row.owner_id, ownerName: row.owner_name ?? null,
    createdAt: row.created_at, updatedAt: row.updated_at,
    canEdit: row.owner_id === actor.id || (row.shared && canManageClients(actor)),
    canDelete: row.owner_id === actor.id || (row.shared && canManageClients(actor)),
  });

  /** A person sees their own dashboards and the ones shared with the organization. */
  async function load(actor: Actor, id: string) {
    const organizationId = member(actor);
    const row = (await pool.query(
      `select d.*, coalesce(nullif(u.name,''), u.email) as owner_name from dashboards d left join users u on u.id=d.owner_id
       where d.id=$1 and d.organization_id=$2 and (d.owner_id=$3 or d.shared)`, [id, organizationId, actor.id])).rows[0];
    if (!row) throw new QueryError(404, "NOT_FOUND");
    return row;
  }

  async function list(actor: Actor) {
    const organizationId = member(actor);
    const rows = (await pool.query(
      `select d.*, coalesce(nullif(u.name,''), u.email) as owner_name from dashboards d left join users u on u.id=d.owner_id
       where d.organization_id=$1 and (d.owner_id=$2 or d.shared) order by d.updated_at desc limit 200`, [organizationId, actor.id])).rows;
    return rows.map(row => view(row, actor));
  }

  async function create(actor: Actor, raw: unknown) {
    const organizationId = member(actor);
    if (!canPerform(actor, "update")) throw new QueryError(403, "FORBIDDEN");
    const parsed = createInput.safeParse(raw);
    if (!parsed.success) throw new QueryError(400, "INVALID_DASHBOARD");
    const count = (await pool.query("select count(*)::int n from dashboards where organization_id=$1 and owner_id=$2", [organizationId, actor.id])).rows[0].n;
    if (count >= LIMITS.dashboards) throw new QueryError(409, "TOO_MANY_DASHBOARDS");
    const row = (await pool.query(
      `insert into dashboards (id, organization_id, owner_id, title, shared, widgets) values ($1,$2,$3,$4,$5,$6::jsonb) returning *`,
      [randomUUID(), organizationId, actor.id, parsed.data.title, parsed.data.shared, JSON.stringify(parsed.data.widgets)])).rows[0];
    return view(row, actor);
  }

  async function get(actor: Actor, id: string) {
    return view(await load(actor, id), actor);
  }

  async function update(actor: Actor, id: string, raw: unknown) {
    const row = await load(actor, id);
    if (!view(row, actor).canEdit || !canPerform(actor, "update")) throw new QueryError(403, "FORBIDDEN");
    const parsed = updateInput.safeParse(raw);
    if (!parsed.success) throw new QueryError(400, "INVALID_DASHBOARD");
    // Only the owner decides who else sees their dashboard.
    if (parsed.data.shared !== undefined && row.owner_id !== actor.id && parsed.data.shared !== row.shared) throw new QueryError(403, "FORBIDDEN");
    const next = (await pool.query(
      `update dashboards set title=coalesce($2,title), shared=coalesce($3,shared), widgets=coalesce($4::jsonb,widgets), updated_at=now()
       where id=$1 returning *`,
      [id, parsed.data.title ?? null, parsed.data.shared ?? null, parsed.data.widgets ? JSON.stringify(parsed.data.widgets) : null])).rows[0];
    return view({ ...next, owner_name: row.owner_name }, actor);
  }

  async function remove(actor: Actor, id: string) {
    const row = await load(actor, id);
    if (!view(row, actor).canDelete) throw new QueryError(403, "FORBIDDEN");
    await pool.query("delete from dashboards where id=$1", [id]);
    return { id };
  }

  /** Task fields the widget names, limited to organization fields and fields of projects the person can see. */
  async function fieldsFor(organizationId: string, actor: Actor, names: string[]) {
    const ids = names.map(fieldId).filter((id): id is string => !!id);
    if (!ids.length) return new Map<string, FieldDefinition>();
    const rows = (await pool.query<FieldDefinition>(
      `select f.id, f.name, f.type, f.options, f.project_id as "projectId" from custom_field_definitions f
       left join projects p on p.id=f.project_id
       where f.organization_id=$1 and f.entity_type='task' and f.id = any($2::text[])
         and (f.project_id is null or p.created_by=$3 or p.assigned_to=$3 or p.visibility='public')`,
      [organizationId, ids, actor.id])).rows;
    return new Map(rows.map(row => [row.id, row]));
  }

  async function run(actor: Actor, raw: unknown) {
    const organizationId = member(actor);
    const parsed = runInput.safeParse(raw);
    if (!parsed.success) throw new QueryError(400, "INVALID_QUERY");
    const { timeZone, ...query } = parsed.data;
    const fields = await fieldsFor(organizationId, actor, [query.measure, query.groupBy]);
    const built = buildQuery(query, { actor: { ...actor, organizationId }, timeZone: validTimeZone(timeZone), now: now(), fields });
    const rows = (await pool.query(built.sql, built.params)).rows;
    return {
      rows: rows.slice(0, MAX_ROWS).map(row => ({ key: row.key ?? null, label: row.label ?? null, value: row.value === null ? null : Number(row.value) })),
      truncated: rows.length > MAX_ROWS,
      unit: built.unit,
      byTime: built.byTime,
      dateField: built.dateField,
    };
  }

  return { list, create, get, update, remove, run, catalog: (actor: Actor) => { member(actor); return catalog(actor); } };
}
