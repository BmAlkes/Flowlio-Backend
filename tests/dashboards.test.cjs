const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildQuery, catalog, periodStart, widgetQuery, QueryError } = require('../src/modules/dashboards/sources');
const { validTimeZone } = require('../src/modules/dashboards/service');

const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
const manager = { id: 'mia', role: 'user', organizationId: 'org', isOrganizationManager: true };
const member = { id: 'ana', role: 'user', organizationId: 'org' };
const now = new Date('2026-11-28T12:00:00Z');
const ctx = (actor, fields = []) => ({ actor, timeZone: 'America/Sao_Paulo', now, fields: new Map(fields.map(f => [f.id, f])) });
const q = input => widgetQuery.parse(input);

test('a widget only names things from the whitelist; anything else is refused, never turned into SQL', () => {
  for (const [input, code] of [
    [{ source: 'tasks', groupBy: 'title; drop table tasks' }, 'UNKNOWN_GROUP'],
    [{ source: 'tasks', measure: 'password' }, 'UNKNOWN_MEASURE'],
    [{ source: 'tasks', measure: 'field:nope' }, 'UNKNOWN_FIELD'],
  ]) {
    assert.throws(() => buildQuery(q(input), ctx(owner)), e => e instanceof QueryError && e.code === code);
  }
  assert.throws(() => widgetQuery.parse({ source: 'users' }));
  assert.throws(() => widgetQuery.parse({ source: 'tasks', filters: { where: '1=1' } }));
});

test('filter values travel as parameters', () => {
  const built = buildQuery(q({ source: 'tasks', groupBy: 'status', filters: { status: ["x' or 1=1 --"], projectId: 'p1', assignee: 'me' } }), ctx(member));
  assert.ok(!built.sql.includes("1=1 --"));
  assert.deepEqual(built.params, ['org', 'ana', ["x' or 1=1 --"], 'p1']);
  assert.match(built.sql, /t\.assigned_to = \$2/);
});

test('tasks follow the same visibility as opening them, for every role', () => {
  const sql = buildQuery(q({ source: 'tasks' }), ctx(owner)).sql;
  assert.match(sql, /p\.visibility='public'/);
  assert.match(sql, /t\.visibility='public'/);
});

test('leads and hours of other people are counted only for owners and managers', () => {
  assert.doesNotMatch(buildQuery(q({ source: 'leads' }), ctx(manager)).sql, /c\.assigned_to=\$2/);
  assert.match(buildQuery(q({ source: 'leads' }), ctx(member)).sql, /c\.assigned_to=\$2 or c\.created_by=\$2/);
  assert.match(buildQuery(q({ source: 'time', measure: 'hours' }), ctx(member)).sql, /e\.user_id=\$2/);
  assert.doesNotMatch(buildQuery(q({ source: 'time', measure: 'hours' }), ctx(manager)).sql, /e\.user_id=\$2/);
});

test('money is for the owner: invoices and project budgets', () => {
  assert.throws(() => buildQuery(q({ source: 'invoices' }), ctx(manager)), e => e.code === 'SOURCE_NOT_ALLOWED');
  assert.throws(() => buildQuery(q({ source: 'projects', measure: 'budget' }), ctx(manager)), e => e.code === 'UNKNOWN_MEASURE');
  assert.equal(buildQuery(q({ source: 'invoices', measure: 'amount' }), ctx(owner)).unit, 'money');
  assert.ok(!('invoices' in catalog(manager)));
  assert.ok(!catalog(manager).projects.measures.includes('budget'));
  assert.ok(catalog(owner).projects.measures.includes('budget'));
});

test('custom number fields can be summed and select fields grouped; other types are refused', () => {
  const fields = [{ id: 'pts', name: 'Pontos', type: 'number' }, { id: 'prio', name: 'Prioridade', type: 'select' }, { id: 'site', name: 'Site', type: 'url' }, { id: 'who', name: 'Revisor', type: 'person' }];
  const built = buildQuery(q({ source: 'tasks', measure: 'field:pts', groupBy: 'field:prio' }), ctx(owner, fields));
  assert.equal(built.unit, 'number');
  assert.deepEqual(built.params.slice(2), ['pts', 'prio']);
  assert.throws(() => buildQuery(q({ source: 'tasks', groupBy: 'field:site' }), ctx(owner, fields)), e => e.code === 'UNKNOWN_FIELD');
  assert.throws(() => buildQuery(q({ source: 'tasks', measure: 'field:prio' }), ctx(owner, fields)), e => e.code === 'UNKNOWN_FIELD');
  assert.throws(() => buildQuery(q({ source: 'leads', groupBy: 'field:prio' }), ctx(owner, fields)), e => e.code === 'UNKNOWN_FIELD');
  assert.match(buildQuery(q({ source: 'tasks', groupBy: 'field:who' }), ctx(owner, fields)).sql, /from users u where u\.id=g\.key/);
});

test('time groupings use the viewer time zone and come back in date order', () => {
  const built = buildQuery(q({ source: 'tasks', groupBy: 'month', dateField: 'due' }), ctx(owner));
  assert.equal(built.byTime, true);
  assert.equal(built.dateField, 'due');
  assert.ok(built.params.includes('America/Sao_Paulo'));
  assert.match(built.sql, /order by g\.key asc/);
  assert.equal(validTimeZone('Not/AZone'), 'UTC');
  assert.equal(validTimeZone('Asia/Jerusalem'), 'Asia/Jerusalem');
});

test('queries that do not scope by the person drop that parameter and renumber the rest', () => {
  const built = buildQuery(q({ source: 'leads', groupBy: 'status', filters: { status: ['new'] } }), ctx(manager));
  assert.deepEqual(built.params, ['org', ['new']]);
  assert.match(built.sql, /c\.status = any\(\$2::text\[\]\)/);
});

test('periods', () => {
  assert.equal(periodStart({ period: '30d' }, now).toISOString(), '2026-10-29T12:00:00.000Z');
  assert.equal(periodStart({ period: 'ytd' }, now).toISOString(), '2026-01-01T00:00:00.000Z');
  assert.equal(periodStart({ period: '12m' }, now).toISOString(), '2025-11-01T00:00:00.000Z');
  assert.equal(periodStart({ period: 'all' }, now), null);
  assert.equal(periodStart({ period: 'all', from: '2026-03-01' }, now).toISOString(), '2026-03-01T00:00:00.000Z');
});
