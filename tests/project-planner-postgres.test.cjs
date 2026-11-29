const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.PROJECT_PLANNER_TEST_DATABASE_URL) {
  test('Project planner PostgreSQL integration (set PROJECT_PLANNER_TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  const url = new URL(process.env.PROJECT_PLANNER_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '55442' && url.pathname === '/flowlio_project_planner_test', 'Dedicated local test database only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url.toString() });
  const { createPlanner } = require('../src/modules/project-planner/service');
  const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
  const ana = { id: 'ana', role: 'user', organizationId: 'org' };
  const viewer = { id: 'vic', role: 'viewer', organizationId: 'org' };
  const prompts = [];
  let reply;
  const service = createPlanner(pool, async messages => { prompts.push(messages); return reply; });

  before(async () => {
    await pool.query('drop schema public cascade; create schema public; drop schema if exists flowlio_releases cascade; drop schema if exists drizzle cascade');
    await require('../src/utils/release-migrations.util').runReleaseMigrations(pool);
    await pool.query(`
      insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin,timezone,role,created_at,updated_at) values
        ('owner','Owner','owner@x.test',true,false,false,'UTC','user',now(),now()),('ana','Ana','ana@x.test',true,false,false,'UTC','user',now(),now()),
        ('vic','Vic','vic@x.test',true,false,false,'UTC','viewer',now(),now()),('out','Out','out@x.test',true,false,false,'UTC','user',now(),now());
      insert into organizations(id,name,slug,subscription_status,created_at,updated_at) values ('org','Org','org','active',now(),now()),('other','Other','other','active',now(),now());
      insert into user_organizations(id,user_id,organization_id,role,status,created_at,updated_at) values
        ('m1','owner','org','owner','active',now(),now()),('m2','ana','org','member','active',now(),now()),('m3','out','other','owner','active',now(),now());
      insert into member_capacity(organization_id,user_id,weekly_minutes,team) values ('org','ana',1800,'design');
      insert into clients(id,name,email,organization_id,created_by,type,created_at,updated_at) values ('padaria','Padaria','','org','owner','client',now(),now()),('foreign','X','','other','out','client',now(),now());
      insert into projects(id,name,project_number,organization_id,created_by,status,visibility,created_at,updated_at) values
        ('old','Site antigo','P1','org','owner','completed','public',now(),now()),('secret','Segredo','P2','org','owner','active','private',now(),now());
      insert into tasks(id,title,project_id,created_by,assigned_to,status,visibility,estimated_hours,actual_hours,created_at,updated_at)
        select 'h'||g, 'Layout da home '||g, 'old', 'owner', 'ana', 'completed', 'public', 10, 13, now(), now() from generate_series(1,10) g;
      insert into tasks(id,title,project_id,created_by,status,visibility,estimated_hours,actual_hours,created_at,updated_at) values
        ('s1','Plano confidencial','secret','owner','completed','private',5,50,now(),now());
      insert into proposals(id,organization_id,client_id,created_by,project_title,client_name,proposal_data,status,created_at,updated_at) values
        ('prop','org','padaria','owner','Site da Padaria','Padaria','{"scope":"Site com cardápio e blog"}','approved',now(),now());
    `);
  });
  after(() => pool.end());

  const plan = {
    name: 'Site Padaria', summary: 'Site institucional',
    phases: [
      { name: 'Descoberta', tasks: [{ ref: 't1', title: 'Briefing', description: 'Reunião', estimatedHours: 4, assigneeId: 'owner', dependsOn: [] }] },
      { name: 'Design', tasks: [{ ref: 't2', title: 'Layout', description: '', estimatedHours: 20, assigneeId: 'ana', dependsOn: ['t1'] }, { ref: 't3', title: 'Revisão', estimatedHours: 3, assigneeId: 'out', dependsOn: ['t2', 'ghost'] }] },
    ],
    assumptions: ['5 páginas'], questions: ['Tem fotos?'], risks: [],
  };

  test('a draft uses only history the person can see and calibrates hours by it', async () => {
    reply = plan;
    const draft = await service.draft(ana, { briefing: 'Site com cardápio, blog e contato', startDate: '2026-12-01', deadline: '2026-12-04', language: 'pt' });
    const sent = JSON.parse(prompts.at(-1)[1].content);
    assert.ok(!JSON.stringify(sent).includes('Plano confidencial'), 'tasks of a private project never reach the model');
    assert.deepEqual(sent.team.map(m => m.id).sort(), ['ana', 'owner'], 'only members of this organization');
    assert.equal(draft.calibration.sample, 10);
    assert.equal(draft.calibration.factor, 1.3, 'the team takes 30% longer than estimated');
    const [briefing, layout, review] = draft.phases.flatMap(p => p.tasks);
    assert.equal(layout.estimatedHours, 26);
    assert.equal(review.assigneeId, null, 'someone outside the organization is not assigned');
    assert.deepEqual(review.dependsOn, ['t2'], 'unknown dependencies are dropped');
    assert.ok(layout.startDate > briefing.endDate);
    assert.ok(draft.warnings.some(w => w.code === 'DEADLINE_AT_RISK'));
  });

  test('a proposal can seed the draft for owners and managers only', async () => {
    reply = plan;
    const draft = await service.draft(owner, { proposalId: 'prop', startDate: '2026-12-01' });
    assert.match(JSON.parse(prompts.at(-1)[1].content).proposal, /cardápio e blog/);
    assert.equal(draft.clientId, 'padaria');
    await assert.rejects(service.draft(ana, { proposalId: 'prop', startDate: '2026-12-01' }), { code: 'FORBIDDEN' });
    await assert.rejects(service.draft(viewer, { briefing: 'Site com cardápio, blog e contato', startDate: '2026-12-01' }), { code: 'FORBIDDEN' });
  });

  test('bad model output is rejected', async () => {
    reply = { name: 'x', phases: 'nope' };
    await assert.rejects(service.draft(owner, { briefing: 'Site com cardápio, blog e contato', startDate: '2026-12-01' }), { code: 'INVALID_AI_OUTPUT' });
  });

  test('applying creates the project, one milestone per phase and scheduled tasks with dependencies', async () => {
    const result = await service.apply(owner, { name: 'Site Padaria', description: 'Plano do Lio', clientId: 'padaria', startDate: '2026-12-01', phases: plan.phases });
    const project = (await pool.query('select * from projects where id=$1', [result.projectId])).rows[0];
    assert.equal(project.client_id, 'padaria');
    assert.equal(project.visibility, 'public');
    const milestones = (await pool.query('select title, to_char(due_date, \'YYYY-MM-DD\') due from project_milestones where project_id=$1 order by position', [result.projectId])).rows;
    assert.deepEqual(milestones.map(m => m.title), ['Descoberta', 'Design']);
    const tasks = (await pool.query("select id, title, assigned_to, start_after, to_char(start_date,'YYYY-MM-DD') s, to_char(end_date,'YYYY-MM-DD') e, estimated_hours::float h from tasks where project_id=$1", [result.projectId])).rows;
    const by = Object.fromEntries(tasks.map(t => [t.title, t]));
    assert.equal(by.Layout.start_after, by.Briefing.id);
    assert.equal(by.Revisão.start_after, by.Layout.id);
    assert.equal(by.Revisão.assigned_to, null);
    assert.equal(by.Layout.h, 20, 'apply keeps the hours the person reviewed');
    assert.equal(milestones[1].due, by.Revisão.e);
    await assert.rejects(service.apply(owner, { name: 'x', clientId: 'foreign', startDate: '2026-12-01', phases: plan.phases }), { code: 'CLIENT_NOT_FOUND' });
    await assert.rejects(service.apply(ana, { name: 'x', clientId: 'padaria', startDate: '2026-12-01', phases: plan.phases }), { code: 'FORBIDDEN' });
  });
}
