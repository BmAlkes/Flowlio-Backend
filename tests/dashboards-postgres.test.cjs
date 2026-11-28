const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.DASHBOARDS_TEST_DATABASE_URL) {
  test('Dashboards PostgreSQL integration (set DASHBOARDS_TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  const url = new URL(process.env.DASHBOARDS_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '55442' && url.pathname === '/flowlio_dashboards_test', 'Dedicated local test database only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url.toString() });
  const { createDashboards } = require('../src/modules/dashboards/service');
  const service = createDashboards(pool, () => new Date('2026-11-28T12:00:00Z'));
  const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
  const ana = { id: 'ana', role: 'user', organizationId: 'org' };
  const viewer = { id: 'vic', role: 'viewer', organizationId: 'org' };
  const portal = { id: 'marcos', role: 'client', organizationId: 'org' };
  const byKey = result => Object.fromEntries(result.rows.map(r => [r.key, r.value]));

  before(async () => {
    await pool.query('drop schema public cascade; create schema public; drop schema if exists flowlio_releases cascade; drop schema if exists drizzle cascade');
    await require('../src/utils/release-migrations.util').runReleaseMigrations(pool);
    await pool.query(`
      insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin,timezone,role,created_at,updated_at) values
        ('owner','Owner','owner@x.test',true,false,false,'UTC','user',now(),now()),('ana','Ana','ana@x.test',true,false,false,'UTC','user',now(),now()),
        ('vic','Vic','vic@x.test',true,false,false,'UTC','viewer',now(),now()),('marcos','Marcos','marcos@x.test',true,false,false,'UTC','client',now(),now());
      insert into organizations(id,name,slug,subscription_status,created_at,updated_at) values ('org','Org','org','active',now(),now()),('other','Other','other','active',now(),now());
      insert into clients(id,name,email,organization_id,created_by,type,status,lead_value,lead_probability,lead_temperature,assigned_to,created_at,updated_at) values
        ('padaria','Padaria','','org','owner','client','Active',null,null,null,null,now(),now()),
        ('l1','Lead 1','','org','owner','lead','new',1000,50,'hot','ana',now(),now()),
        ('l2','Lead 2','','org','owner','lead','new',3000,10,'cold','owner',now(),now());
      insert into projects(id,name,project_number,organization_id,created_by,status,visibility,client_id,budget,created_at,updated_at) values
        ('site','Site','P1','org','owner','active','public','padaria',5000,now(),now()),('secret','Interno','P2','org','owner','active','private',null,900,now(),now()),
        ('far','Far','P3','other','owner','active','public',null,1,now(),now());
      insert into custom_field_definitions(id,organization_id,entity_type,name,type,options,position,created_at,updated_at) values
        ('pts','org','task','Pontos','number',null,0,now(),now()),
        ('prio','org','task','Prioridade','select','[{"label":"Alta","color":"#ff0000"},{"label":"Baixa","color":"#00ff00"}]',1,now(),now());
      insert into tasks(id,title,project_id,created_by,assigned_to,status,visibility,estimated_hours,end_date,custom_fields,created_at,updated_at) values
        ('t1','A','site','owner','ana','todo','public',2,'2026-10-15','{"pts":3,"prio":"Alta"}',now(),now()),
        ('t2','B','site','owner','ana','completed','public',4,'2026-11-10','{"pts":5,"prio":"Alta"}',now(),now()),
        ('t3','C','site','owner',null,'todo','public',1,'2026-11-20','{"pts":"x","prio":"Baixa"}',now(),now()),
        ('t4','D','site','owner','owner','todo','private',8,'2026-11-21','{}',now(),now()),
        ('t5','E','secret','owner','owner','todo','public',8,'2026-11-22','{}',now(),now()),
        ('t6','F','far','owner','owner','todo','public',100,'2026-11-22','{"pts":100}',now(),now());
      insert into time_entries(id,user_id,project_id,start_time,end_time,duration,billable,status,created_at,updated_at) values
        ('e1','ana','site','2026-11-27T10:00:00Z','2026-11-27T12:00:00Z',120,true,'completed',now(),now()),
        ('e2','owner','site','2026-11-27T13:00:00Z','2026-11-27T13:30:00Z',30,false,'completed',now(),now());
      insert into invoices(id,organization_id,client_id,created_by,invoice_number,client_name,amount,status,created_at,updated_at) values
        ('i1','org','padaria','owner','1','Padaria',1500,'paid',now(),now()),('i2','org','padaria','owner','2','Padaria',500,'pending',now(),now());
    `);
  });
  after(() => pool.end());

  test('counts follow what each person can see, never another organization', async () => {
    assert.deepEqual(byKey(await service.run(owner, { source: 'tasks', groupBy: 'status' })), { todo: 4, completed: 1 }, 'the owner sees the tasks they can open in the org');
    assert.deepEqual(byKey(await service.run(ana, { source: 'tasks', groupBy: 'status' })), { todo: 2, completed: 1 }, 'Ana does not see the private task or the private project');
    const hours = await service.run(ana, { source: 'tasks', measure: 'estimated_hours', groupBy: 'assignee' });
    assert.equal(hours.unit, 'hours');
    assert.deepEqual(hours.rows.map(r => [r.label, r.value]), [['Ana', 6], [null, 1]]);
  });

  test('custom fields: numbers are summed (text values ignored) and options grouped', async () => {
    const result = await service.run(owner, { source: 'tasks', measure: 'field:pts', groupBy: 'field:prio' });
    assert.deepEqual(byKey(result), { Alta: 8, Baixa: 0, null: 0 }, 'tasks without a value form their own group');
    await assert.rejects(service.run(owner, { source: 'tasks', groupBy: 'field:nope' }), { code: 'UNKNOWN_FIELD' });
  });

  test('time groupings and periods', async () => {
    assert.deepEqual((await service.run(owner, { source: 'tasks', groupBy: 'month', dateField: 'due' })).rows.map(r => [r.key, r.value]), [['2026-10', 1], ['2026-11', 4]]);
    assert.deepEqual(byKey(await service.run(owner, { source: 'tasks', groupBy: 'status', dateField: 'due', filters: { period: '30d' } })), { todo: 3, completed: 1 });
  });

  test('hours, leads and money respect roles', async () => {
    assert.deepEqual(byKey(await service.run(owner, { source: 'time', measure: 'hours', groupBy: 'person' })), { ana: 2, owner: 0.5 });
    assert.deepEqual(byKey(await service.run(ana, { source: 'time', measure: 'hours', groupBy: 'person' })), { ana: 2 }, 'a member only counts their own hours');
    assert.equal((await service.run(owner, { source: 'leads', measure: 'weighted_value' })).rows[0].value, 800);
    assert.equal((await service.run(ana, { source: 'leads', measure: 'value' })).rows[0].value, 1000, 'a member sees only leads assigned to them');
    assert.deepEqual(byKey(await service.run(owner, { source: 'invoices', measure: 'amount', groupBy: 'status' })), { paid: 1500, pending: 500 });
    await assert.rejects(service.run(ana, { source: 'invoices' }), { code: 'SOURCE_NOT_ALLOWED' });
    await assert.rejects(service.run(portal, { source: 'tasks' }), { code: 'FORBIDDEN' });
  });

  test('dashboards are private until shared; only the owner shares, managers of shared ones can edit', async () => {
    const mine = await service.create(ana, { title: 'Meu painel', widgets: [{ id: 'w1', source: 'tasks', groupBy: 'status', chart: 'pie' }] });
    assert.equal(mine.widgets[0].chart, 'pie');
    assert.deepEqual((await service.list(owner)).map(d => d.title), [], 'private by default');
    await service.update(ana, mine.id, { shared: true });
    const seen = (await service.list(owner))[0];
    assert.equal(seen.ownerName, 'Ana');
    assert.equal(seen.canEdit, true, 'the owner of the organization can tidy shared dashboards');
    await assert.rejects(service.update(owner, mine.id, { shared: false }), { code: 'FORBIDDEN' });
    assert.equal((await service.list(viewer))[0].canEdit, false);
    await assert.rejects(service.create(viewer, { title: 'x' }), { code: 'FORBIDDEN' });
    await assert.rejects(service.create(ana, { title: 'x', widgets: [{ id: 'w', source: 'users' }] }), { code: 'INVALID_DASHBOARD' });
    await service.remove(ana, mine.id);
    assert.deepEqual(await service.list(ana), []);
  });
}
