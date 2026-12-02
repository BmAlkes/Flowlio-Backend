const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.CLIENT_REPORTS_TEST_DATABASE_URL) {
  test('Client reports PostgreSQL integration (set CLIENT_REPORTS_TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  const url = new URL(process.env.CLIENT_REPORTS_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '55442' && url.pathname === '/flowlio_client_reports_test', 'Dedicated local test database only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url.toString() });
  const { createClientReports, localTime, unsubscribeToken } = require('../src/modules/client-reports/service');
  const sent = [];
  const notes = [];
  let aiText = 'Semana boa: a home ficou pronta.';
  const service = createClientReports(pool, {
    send: async mail => { sent.push(mail); return true; },
    summarize: async () => { if (aiText === null) throw new Error('no credits'); return aiText; },
    notify: async (_db, input) => { notes.push(input); },
    secret: 'test-secret', portalUrl: 'https://app.test/auth/signin', unsubscribeBase: 'https://api.test/api/public/client-reports/unsubscribe',
  });
  const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
  const ana = { id: 'ana', role: 'operator', organizationId: 'org' };
  const outsider = { id: 'out', role: 'user', organizationId: 'other', isOrganizationOwner: true };
  // Friday 4 Dec 2026, 17:00 UTC.
  const friday17 = new Date('2026-12-04T17:00:00Z');
  const sections = { summary: true, progress: true, done: true, next: true, waiting: true, hours: true };
  const config = (extra = {}) => ({ enabled: true, weekday: 5, hour: 17, timezone: 'UTC', language: 'pt', recipients: ['marina@padaria.test'], sections, review: false, ...extra });

  before(async () => {
    await pool.query('drop schema public cascade; create schema public; drop schema if exists flowlio_releases cascade; drop schema if exists drizzle cascade');
    await require('../src/utils/release-migrations.util').runReleaseMigrations(pool);
    await pool.query(`
      insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin,timezone,role,created_at,updated_at) values
        ('owner','Bruno Dono','owner@x.test',true,false,false,'UTC','user',now(),now()),('ana','Ana Souza','ana@x.test',true,false,false,'UTC','operator',now(),now());
      insert into organizations(id,name,slug,subscription_status,created_at,updated_at) values ('org','Agência X','agencia-x','active',now(),now()),('other','Other','other','active',now(),now());
      insert into user_organizations(id,user_id,organization_id,role,status,created_at,updated_at) values ('m1','owner','org','owner','active',now(),now()),('m2','ana','org','member','active',now(),now());
      insert into clients(id,organization_id,name,email,status,type,created_by,position,created_at,updated_at) values ('c1','org','Padaria','marina@padaria.test','active','client','owner',0,now(),now());
      insert into projects(id,name,project_number,organization_id,created_by,client_id,status,visibility,end_date,created_at,updated_at) values
        ('p1','Site <Padaria>','', 'org','owner','c1','in_progress','public','2026-12-19',now(),now()),
        ('p2','Quieto','', 'org','owner','c1','in_progress','public',null,now(),now());
      insert into tasks(id,title,project_id,created_by,status,visibility,end_date,created_at,updated_at) values
        ('t1','Formulário de contato','p1','owner','completed','public',null,'2026-11-20','2026-12-02T10:00:00Z'),
        ('t2','Layout da home','p1','owner','in_progress','public','2026-12-08','2026-11-20','2026-12-01'),
        ('t3','Orçamento interno','p1','owner','completed','private',null,'2026-11-20','2026-12-02T10:00:00Z'),
        ('t4','Domínio antigo','p1','owner','completed','public',null,'2026-11-01','2026-11-10'),
        ('t5','Página de cardápio','p1','owner','todo','public','2026-12-10','2026-11-20','2026-11-20'),
        ('q1','Antiga','p2','owner','completed','public',null,'2026-10-01','2026-10-02');
      insert into proof_reviews(id,organization_id,project_id,title,status,sent_at,created_at,updated_at) values ('r1','org','p1','Layout da home v2','sent','2026-11-27',now(),now());
      insert into time_entries(id,user_id,project_id,start_time,duration,created_at,updated_at) values ('e1','ana','p1','2026-12-03T10:00:00Z',150,now(),now());
    `);
  });
  after(() => pool.end());

  test('local time follows the report time zone', () => {
    assert.deepEqual(localTime(friday17, 'UTC'), { weekday: 5, hour: 17, day: '2026-12-04' });
    assert.deepEqual(localTime(friday17, 'America/Sao_Paulo'), { weekday: 5, hour: 14, day: '2026-12-04' });
    assert.deepEqual(localTime(new Date('2026-12-04T23:00:00Z'), 'Asia/Jerusalem'), { weekday: 6, hour: 1, day: '2026-12-05' });
  });

  test('only managers configure; recipients are required when on', async () => {
    await assert.rejects(service.save(ana, 'p1', config()), { code: 'FORBIDDEN' });
    await assert.rejects(service.save(outsider, 'p1', config()), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(service.save(owner, 'p1', config({ recipients: [] })), { code: 'NO_RECIPIENTS' });
    await assert.rejects(service.save(owner, 'p1', config({ timezone: 'Mars/Base' })), { code: 'INVALID_REQUEST' });
    const saved = await service.save(owner, 'p1', config({ recipients: ['Marina@Padaria.test', 'marina@padaria.test'] }));
    assert.deepEqual(saved.recipients, ['marina@padaria.test']);
    assert.equal(saved.reviewerId, 'owner');
    const list = await service.list(owner);
    assert.deepEqual(list.projects.map(p => p.projectId).sort(), ['p1', 'p2']);
    assert.equal(list.projects.find(p => p.projectId === 'p1').report.enabled, true);
  });

  test('the preview shows only what the client may see, escaped', async () => {
    const preview = await service.preview(owner, 'p1', {});
    assert.match(preview.subject, /Site <Padaria>/);
    assert.match(preview.html, /Site &lt;Padaria&gt;/);
    assert.doesNotMatch(preview.html, /<Padaria>/);
    assert.match(preview.html, /Layout da home v2/, 'approval waiting for the client');
    assert.doesNotMatch(preview.html, /Orçamento interno/, 'private tasks never show');
    assert.equal(preview.empty, false);
  });

  test('at the chosen hour the week is prepared and sent once, with Lio\'s summary and a stop link', async () => {
    await service.processDue(new Date('2026-12-04T16:00:00Z'));
    assert.equal(sent.length, 0, 'not before the hour');
    await service.processDue(friday17);
    assert.equal(sent.length, 1);
    const mail = sent[0];
    assert.equal(mail.to, 'marina@padaria.test');
    assert.equal(mail.fromName, 'Agência X via Flowlio');
    assert.match(mail.html, /Semana boa: a home ficou pronta\./);
    assert.match(mail.html, /Formulário de contato/, 'done this week');
    assert.doesNotMatch(mail.html, /Domínio antigo/, 'done long ago');
    assert.match(mail.html, /Página de cardápio/, 'next week');
    assert.match(mail.html, /2,5 h|2\.5 h/, 'hours of the week');
    assert.match(mail.html, /api\.test\/api\/public\/client-reports\/unsubscribe\?r=/);
    await service.processDue(friday17);
    assert.equal(sent.length, 1, 'never twice for the same week');
    const run = (await pool.query("select status from client_report_runs where project_id='p1'")).rows[0];
    assert.equal(run.status, 'sent');
  });

  test('with review on, a draft is ready two hours before; the edited summary is sent', async () => {
    await pool.query("delete from client_report_runs");
    sent.length = 0;
    await service.save(owner, 'p1', config({ review: true, reviewerId: 'ana' }));
    await service.processDue(new Date('2026-12-04T15:00:00Z'));
    assert.equal(sent.length, 0);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].userId, 'ana');
    const runId = notes[0].data.clientReportRunId;
    const draft = await service.getRun(owner, runId);
    assert.equal(draft.status, 'draft');
    await service.editRun(owner, runId, { summary: 'Texto revisado pela equipe.' });
    await service.processDue(new Date('2026-12-04T16:00:00Z'));
    assert.equal(sent.length, 0, 'still waiting for the hour');
    await service.processDue(friday17);
    assert.equal(sent.length, 1);
    assert.match(sent[0].html, /Texto revisado pela equipe\./);
    assert.match(sent[0].html, /revisado por Bruno Dono/);
  });

  test('a skipped week sends nothing; a quiet project is skipped by itself; no credits uses the plain summary', async () => {
    await pool.query("delete from client_report_runs");
    sent.length = 0; notes.length = 0;
    await service.processDue(new Date('2026-12-04T15:00:00Z'));
    await service.skipRun(owner, notes[0].data.clientReportRunId);
    await service.processDue(friday17);
    assert.equal(sent.length, 0);

    await service.save(owner, 'p2', config({ review: false }));
    await service.save(owner, 'p1', config({ review: false }));
    await pool.query("delete from client_report_runs");
    aiText = null;
    await service.processDue(friday17);
    const quiet = (await pool.query("select status from client_report_runs where project_id='p2'")).rows[0];
    assert.equal(quiet.status, 'skipped');
    assert.equal(sent.length, 1);
    assert.match(sent[0].html, /avançou para 50% concluído/);
  });

  test('the stop link removes only that address, and only with a valid signature', async () => {
    const report = (await pool.query("select id from client_reports where project_id='p1'")).rows[0];
    await assert.rejects(service.unsubscribe(report.id, 'marina@padaria.test', 'x'.repeat(32)), { code: 'INVALID_LINK' });
    await service.save(owner, 'p1', config({ recipients: ['marina@padaria.test', 'financeiro@padaria.test'] }));
    await service.unsubscribe(report.id, 'marina@padaria.test', unsubscribeToken(report.id, 'marina@padaria.test', 'test-secret'));
    const left = (await pool.query("select recipients from client_reports where id=$1", [report.id])).rows[0].recipients;
    assert.deepEqual(left, ['financeiro@padaria.test']);
  });
}
