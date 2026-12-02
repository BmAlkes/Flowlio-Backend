const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.PROJECT_DOCS_TEST_DATABASE_URL) {
  test('Project docs PostgreSQL integration (set PROJECT_DOCS_TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  const url = new URL(process.env.PROJECT_DOCS_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '55442' && url.pathname === '/flowlio_project_docs_test', 'Dedicated local test database only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url.toString() });
  const { createProjectDocs } = require('../src/modules/project-docs/service');
  const service = createProjectDocs(pool);
  const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
  const ana = { id: 'ana', role: 'operator', organizationId: 'org' };
  const vic = { id: 'vic', role: 'viewer', organizationId: 'org' };
  const marina = { id: 'marina', role: 'client', organizationId: 'org' };
  const outsider = { id: 'out', role: 'user', organizationId: 'other', isOrganizationOwner: true };
  const text = (value, extra = []) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }, ...extra] });

  before(async () => {
    await pool.query('drop schema public cascade; create schema public; drop schema if exists flowlio_releases cascade; drop schema if exists drizzle cascade');
    await require('../src/utils/release-migrations.util').runReleaseMigrations(pool);
    await pool.query(`
      insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin,timezone,role,created_at,updated_at) values
        ('owner','Owner','owner@x.test',true,false,false,'UTC','user',now(),now()),('ana','Ana','ana@x.test',true,false,false,'UTC','operator',now(),now()),
        ('vic','Vic','vic@x.test',true,false,false,'UTC','viewer',now(),now()),('marina','Marina','marina@x.test',true,false,false,'UTC','client',now(),now());
      insert into organizations(id,name,slug,subscription_status,created_at,updated_at) values ('org','Org','org','active',now(),now()),('other','Other','other','active',now(),now());
      insert into clients(id,organization_id,name,email,status,type,user_id,created_by,position,created_at,updated_at) values ('c1','org','Padaria','marina@x.test','active','client','marina','owner',0,now(),now());
      insert into projects(id,name,project_number,organization_id,created_by,client_id,status,visibility,created_at,updated_at) values
        ('p1','Site','', 'org','owner','c1','pending','public',now(),now()),('p2','Interno','', 'org','owner',null,'pending','private',now(),now());
      insert into tasks(id,title,project_id,created_by,status,visibility,created_at,updated_at) values
        ('t1','Layout da home','p1','owner','in_progress','public',now(),now()),('t2','Orçamento interno','p1','owner','todo','private',now(),now());
    `);
  });
  after(() => pool.end());

  let scope;
  test('the team writes pages; viewers and outsiders cannot', async () => {
    scope = await service.create(ana, 'p1', { title: 'Escopo', content: text('Site institucional') });
    assert.equal(scope.revision, 0);
    assert.equal(scope.visibility, 'team');
    const sub = await service.create(ana, 'p1', { title: 'Ata 12/11', parentId: scope.id });
    await assert.rejects(service.create(ana, 'p1', { title: 'Neta', parentId: sub.id }), { code: 'TOO_DEEP' }, 'only two levels');
    await assert.rejects(service.create(vic, 'p1', { title: 'X' }), { code: 'FORBIDDEN' });
    assert.equal((await service.list(vic, 'p1')).canEdit, false, 'viewers read');
    await assert.rejects(service.list(outsider, 'p1'), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(service.list(ana, 'p2'), { code: 'PROJECT_NOT_FOUND' }, 'a private project stays private');
    await assert.rejects(service.create(ana, 'p1', { title: 'X', content: { type: 'html', content: [] } }), { code: 'INVALID_CONTENT' });
    await assert.rejects(service.create(ana, 'p1', { title: 'X', content: { type: 'doc', content: 'oi' } }), { code: 'INVALID_CONTENT' });
  });

  test('saving checks the revision, keeps versions and shows linked tasks', async () => {
    const withTasks = text('Entregas', [{ type: 'taskRef', attrs: { taskId: 't1' } }, { type: 'taskRef', attrs: { taskId: 't2' } }, { type: 'taskRef', attrs: { taskId: 'ghost' } }]);
    const saved = await service.save(ana, scope.id, { content: withTasks, revision: 0 });
    assert.equal(saved.revision, 1);
    assert.deepEqual(saved.tasks.map(t => t.id).sort(), ['t1', 't2'], 'only tasks of this project');
    await assert.rejects(service.save(owner, scope.id, { title: 'Escopo v2', revision: 0 }), { code: 'DOC_CHANGED' }, 'a stale save is refused');

    await service.save(ana, scope.id, { content: text('Entregas 2'), revision: 1 });
    let versions = await service.versions(ana, scope.id);
    assert.equal(versions.length, 1, 'quick saves by the same person share one version');
    await service.save(owner, scope.id, { title: 'Escopo do projeto', revision: 2 });
    versions = await service.versions(ana, scope.id);
    assert.equal(versions.length, 2, 'another person editing keeps a version');

    const first = versions[versions.length - 1];
    const restored = await service.restore(ana, scope.id, first.id, { revision: 3 });
    assert.equal(restored.title, 'Escopo');
    assert.deepEqual(restored.content, text('Site institucional'));
    assert.equal((await service.versions(ana, scope.id)).length, 3, 'the replaced text is kept too');
  });

  test('clients read only pages shared with them, without private tasks', async () => {
    assert.deepEqual((await service.list(marina, 'p1')).docs, []);
    await assert.rejects(service.get(marina, scope.id), { code: 'NOT_FOUND' });
    const current = await service.get(ana, scope.id);
    await service.save(ana, scope.id, { visibility: 'client', content: text('Para o cliente', [{ type: 'taskRef', attrs: { taskId: 't1' } }, { type: 'taskRef', attrs: { taskId: 't2' } }]), revision: current.revision });
    const list = await service.list(marina, 'p1');
    assert.deepEqual(list.docs.map(d => d.title), ['Escopo']);
    assert.equal(list.canEdit, false);
    const seen = await service.get(marina, scope.id);
    assert.deepEqual(seen.tasks.map(t => t.id), ['t1'], 'private tasks are not shown to the client');
    await assert.rejects(service.save(marina, scope.id, { title: 'hack', revision: seen.revision }), { code: 'FORBIDDEN' });
    await assert.rejects(service.versions(marina, scope.id), { code: 'FORBIDDEN' });
    await assert.rejects(service.list(marina, 'p2'), { code: 'PROJECT_NOT_FOUND' });
  });

  test('a briefing answer linked to the project becomes a Briefing page once', async () => {
    const { createBriefings } = require('../src/modules/briefings/service');
    const briefings = createBriefings(pool, { upload: async () => ({ url: '' }), leadLimit: async () => ({ hasAccess: true }), route: async () => {} });
    await pool.query(`
      insert into user_organizations(id,user_id,organization_id,role,status,created_at,updated_at) values ('m1','owner','org','owner','active',now(),now());
      insert into briefing_forms(id,organization_id,title,slug,steps,created_by) values ('f1','org','Site','site','[]','owner');
      insert into briefing_responses(id,organization_id,form_id,contact_name,contact_email,answers,files,status) values
        ('r1','org','f1','Marina','marina@x.test','[{"questionId":"g","label":"Objetivo","type":"single","value":"Gerar contatos"}]','[{"name":"ref.pdf","url":"https://files.test/1"}]','new');
    `);
    await briefings.updateResponse(owner, 'r1', { projectId: 'p1' });
    const briefing = (await service.list(ana, 'p1')).docs.filter(d => d.source === 'briefing');
    assert.equal(briefing.length, 1);
    assert.equal(briefing[0].title, 'Briefing · Marina');
    const doc = await service.get(ana, briefing[0].id);
    assert.equal(doc.content.content[0].content[0].text, 'Objetivo');
    assert.equal(doc.content.content[1].content[0].text, 'Gerar contatos');
    assert.equal(doc.content.content[2].type, 'bulletList');
    await briefings.updateResponse(owner, 'r1', { projectId: 'p1' });
    assert.equal((await service.list(ana, 'p1')).docs.filter(d => d.source === 'briefing').length, 1, 'linking again does not duplicate it');
    await service.remove(ana, briefing[0].id);
    assert.equal((await service.list(ana, 'p1')).docs.filter(d => d.source === 'briefing').length, 0, 'a deleted page stays deleted');
  });

  test('deleting a page deletes its subpages', async () => {
    await service.remove(owner, scope.id);
    const left = (await service.list(owner, 'p1')).docs;
    assert.deepEqual(left, []);
  });
}
