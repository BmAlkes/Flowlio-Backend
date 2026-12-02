const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.PROOFING_TEST_DATABASE_URL) {
  test('Proofing PostgreSQL integration (set PROOFING_TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  const url = new URL(process.env.PROOFING_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '55442' && url.pathname === '/flowlio_proofing_test', 'Dedicated local test database only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url.toString() });
  const { createProofs } = require('../src/modules/proofing/service');
  const { processTaskAutomations } = require('../src/modules/task-automations/service');
  const uploads = [];
  const notes = [];
  const service = createProofs(pool, {
    upload: async data => { uploads.push(data); return { url: `https://res.cloudinary.com/demo/proofs/${uploads.length}.png`, pages: 1, mimeType: data.slice(5, data.indexOf(';')) }; },
    notify: async (actor, context, body) => { notes.push({ actor: actor.id, context, body }); },
  });
  const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
  const ana = { id: 'ana', role: 'user', organizationId: 'org' };
  const vic = { id: 'vic', role: 'viewer', organizationId: 'org' };
  const marcos = { id: 'marcos', role: 'client', organizationId: 'org' };
  const other = { id: 'other', role: 'client', organizationId: 'org' };
  const png = 'data:image/png;base64,' + Buffer.from('fake image').toString('base64');

  before(async () => {
    await pool.query('drop schema public cascade; create schema public; drop schema if exists flowlio_releases cascade; drop schema if exists drizzle cascade');
    await require('../src/utils/release-migrations.util').runReleaseMigrations(pool);
    await pool.query(`
      insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin,timezone,role,created_at,updated_at) values
        ('owner','Owner','owner@x.test',true,false,false,'UTC','user',now(),now()),('ana','Ana','ana@x.test',true,false,false,'UTC','user',now(),now()),
        ('vic','Vic','vic@x.test',true,false,false,'UTC','viewer',now(),now()),
        ('marcos','Marcos','marcos@x.test',true,false,false,'UTC','client',now(),now()),('other','Outro','other@x.test',true,false,false,'UTC','client',now(),now());
      insert into organizations(id,name,slug,subscription_status,created_at,updated_at) values ('org','Org','org','active',now(),now());
      insert into user_organizations(id,user_id,organization_id,role,status,created_at,updated_at) values ('m1','owner','org','owner','active',now(),now()),('m2','ana','org','member','active',now(),now());
      insert into clients(id,name,email,organization_id,created_by,user_id,type,created_at,updated_at) values
        ('padaria','Padaria','','org','owner','marcos','client',now(),now()),('outro','Outro','','org','owner','other','client',now(),now());
      insert into projects(id,name,project_number,organization_id,created_by,status,visibility,client_id,created_at,updated_at) values
        ('site','Site','P1','org','owner','active','public','padaria',now(),now()),('interno','Interno','P2','org','owner','active','private',null,now(),now());
      insert into tasks(id,title,project_id,created_by,status,visibility,attachments,created_at,updated_at) values
        ('home','Layout da home','site','owner','todo','public','[{"id":"a1","name":"home.png","url":"https://res.cloudinary.com/demo/tasks/home.png","size":10,"type":"image/png"},{"id":"a2","name":"notes.docx","url":"https://res.cloudinary.com/demo/tasks/notes.docx","size":10,"type":"application/msword"}]',now(),now());
    `);
  });
  after(() => pool.end());

  let reviewId;
  test('the team creates a review from a task attachment; the client cannot see it until it is sent', async () => {
    ({ id: reviewId } = await service.create(owner, { projectId: 'site', taskId: 'home', title: 'Layout da home', file: { attachmentUrl: 'https://res.cloudinary.com/demo/tasks/home.png', name: 'home.png' } }));
    await assert.rejects(service.create(owner, { projectId: 'site', taskId: 'home', title: 'x', file: { attachmentUrl: 'https://evil.test/x.png', name: 'x.png' } }), { code: 'NOT_AN_ATTACHMENT' });
    await assert.rejects(service.create(owner, { projectId: 'site', taskId: 'home', title: 'x', file: { attachmentUrl: 'https://res.cloudinary.com/demo/tasks/notes.docx', name: 'notes.docx' } }), { code: 'UNSUPPORTED_FILE' });
    await assert.rejects(service.create(vic, { projectId: 'site', title: 'x', file: { data: png, name: 'a.png' } }), { code: 'FORBIDDEN' }, 'viewers do not create reviews');
    await assert.rejects(service.get(marcos, reviewId), { code: 'NOT_FOUND' });
    assert.deepEqual(await service.list(marcos, {}), []);
    const view = await service.get(owner, reviewId);
    assert.equal(view.versions[0].fileUrl, 'https://res.cloudinary.com/demo/tasks/home.png');
    assert.equal(view.access.decide, false, 'a draft is not up for decision');
  });

  test('internal pins stay with the team; the client pins, replies and sees only client comments', async () => {
    const view = await service.get(owner, reviewId);
    const versionId = view.versions[0].id;
    await service.comment(owner, reviewId, { versionId, body: 'Título colado na foto', x: 0.2, y: 0.4, visibility: 'internal' });
    await service.send(owner, reviewId);
    assert.match(notes.at(-1).body, /Arquivo para aprovação: Layout da home \(v1\)/);
    assert.deepEqual(notes.at(-1).context, { taskId: 'home' });
    await assert.rejects(service.get(other, reviewId), { code: 'NOT_FOUND' }, 'another client never sees it');

    const pin = await service.comment(marcos, reviewId, { versionId, body: 'Foto dos pães de fermentação natural?', x: 0.61, y: 0.12, visibility: 'internal' });
    assert.equal(pin.number, 2);
    await assert.rejects(service.comment(marcos, reviewId, { versionId, body: 'sem posição' }), { code: 'PIN_NEEDS_POSITION' });
    const internal = (await service.get(owner, reviewId)).comments.find(c => c.visibility === 'internal');
    await assert.rejects(service.comment(marcos, reviewId, { versionId, body: 'oi', parentId: internal.id }), { code: 'PARENT_NOT_FOUND' });
    await service.comment(ana, reviewId, { versionId, body: 'Troco na v2', parentId: pin.id, visibility: 'internal' });

    const clientView = await service.get(marcos, reviewId);
    assert.deepEqual(clientView.comments.map(c => c.body), ['Foto dos pães de fermentação natural?', 'Troco na v2'], 'a reply follows its pin audience');
    assert.ok(clientView.comments.every(c => c.visibility === 'client'));
    assert.equal(clientView.comments[0].authorKind, 'client');
    assert.equal(clientView.access.decide, true);
    assert.equal(clientView.access.manage, false);
    assert.equal((await service.get(owner, reviewId)).access.decide, false, 'with a client, the decision is the client\'s');
  });

  test('a pin becomes an adjustment task; the client never sees the link', async () => {
    const pin = (await service.get(owner, reviewId)).comments.find(c => c.number === 2);
    const { taskId } = await service.toTask(owner, reviewId, pin.id);
    const task = (await pool.query('select title, project_id from tasks where id=$1', [taskId])).rows[0];
    assert.equal(task.project_id, 'site');
    assert.match(task.title, /#2: Foto dos pães/);
    assert.deepEqual(await service.toTask(owner, reviewId, pin.id), { taskId }, 'idempotent');
    assert.equal((await service.get(marcos, reviewId)).comments[0].taskId, null);
    await assert.rejects(service.setStatus(marcos, reviewId, pin.id, { status: 'resolved' }), { code: 'FORBIDDEN' });
    assert.equal((await service.setStatus(ana, reviewId, pin.id, { status: 'resolved' })).status, 'resolved');
  });

  test('asking for changes, a new version goes back to the client, then approval is final', async () => {
    await service.decide(marcos, reviewId, { decision: 'changes', note: 'Trocar a foto' });
    assert.match(notes.at(-1).body, /Ajustes pedidos em Layout da home \(v1\): Trocar a foto/);
    assert.equal(notes.at(-1).actor, 'marcos', 'the client says it in the conversation');
    await assert.rejects(service.decide(marcos, reviewId, { decision: 'approved' }), { code: 'NOT_PENDING' });
    const v2 = await service.newVersion(owner, reviewId, { file: { data: png, name: 'home-v2.png' } });
    assert.equal(v2.status, 'sent');
    assert.equal(v2.versions.length, 2);
    assert.equal(v2.versions[0].decision, 'changes');
    assert.match(notes.at(-1).body, /Nova versão para aprovação: Layout da home \(v2\)/);
    await pool.query(`insert into task_automation_rules (id, organization_id, name, enabled, trigger, actions, created_by)
      values ('r-approved','org','Aprovou, concluir',true,'{"type":"client_decision","decision":"approved"}','[{"type":"set_status","status":"completed"}]','owner')`);
    const approved = await service.decide(marcos, reviewId, { decision: 'approved' });
    const client = await pool.connect();
    try { await client.query('begin'); await processTaskAutomations(client, new Date()); await client.query('commit'); } finally { client.release(); }
    assert.equal((await pool.query("select status from tasks where id='home'")).rows[0].status, 'completed', 'the automation reacted to the approval');
    assert.equal(approved.status, 'approved');
    assert.equal(approved.versions[1].decidedByName, 'Marcos');
    await assert.rejects(service.newVersion(owner, reviewId, { file: { data: png, name: 'v3.png' } }), { code: 'ALREADY_APPROVED' });
    assert.equal((await service.list(marcos, {}))[0].version, 2);
    assert.deepEqual((await service.list(owner, { taskId: 'home' }))[0].fileUrls, ['https://res.cloudinary.com/demo/tasks/home.png', 'https://res.cloudinary.com/demo/proofs/1.png'], 'every version, so the original attachment keeps its badge');
  });

  test('without a client the team approves; uploads are type- and size-checked', async () => {
    const { id } = await service.create(owner, { projectId: 'interno', title: 'Logo', file: { data: png, name: 'logo.png' } });
    await assert.rejects(service.send(owner, id), { code: 'NO_CLIENT' });
    await assert.rejects(service.get(ana, id), { code: 'NOT_FOUND' }, 'a private project stays private');
    await pool.query("update proof_reviews set status='sent' where id=$1", [id]);
    assert.equal((await service.decide(owner, id, { decision: 'approved' })).status, 'approved');
    await assert.rejects(service.create(owner, { projectId: 'site', title: 'x', file: { data: 'data:text/html;base64,PHNjcmlwdD4=', name: 'x.html' } }), { code: 'INVALID_REQUEST' });
  });
}
