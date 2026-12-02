const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.BRIEFING_TEST_DATABASE_URL) {
  test('Briefings PostgreSQL integration (set BRIEFING_TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  const url = new URL(process.env.BRIEFING_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '55442' && url.pathname === '/flowlio_briefing_test', 'Dedicated local test database only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url.toString() });
  const { createBriefings } = require('../src/modules/briefings/service');
  const uploads = [];
  const routed = [];
  let leadRoom = true;
  const service = createBriefings(pool, {
    upload: async dataUrl => { uploads.push(dataUrl.slice(0, 30)); return { url: `https://files.test/${uploads.length}` }; },
    leadLimit: async () => ({ hasAccess: leadRoom }),
    route: async (_org, lead) => { routed.push(lead.id); },
  });
  const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
  const ana = { id: 'ana', role: 'operator', organizationId: 'org' };
  const outsider = { id: 'out', role: 'user', organizationId: 'other', isOrganizationOwner: true };
  const steps = [
    { title: 'O projeto', questions: [
      { id: 'goal', label: 'Objetivo do site', type: 'single', required: true, options: ['Vender online', 'Gerar contatos'] },
      { id: 'budget', label: 'Orçamento', type: 'single', options: ['Até 5 mil', 'Acima de 5 mil'] },
      { id: 'pages', label: 'Páginas', type: 'multi', options: ['Home', 'Blog', 'Contato'] },
      { id: 'when', label: 'Prazo', type: 'date' },
      { id: 'refs', label: 'Referências', type: 'file' },
    ] },
  ];
  const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 test').toString('base64');
  const answer = (extra = {}) => ({ name: 'Marina', email: 'Marina@Padaria.test', consent: true, answers: { goal: 'Gerar contatos', pages: ['Home', 'Contato'], when: '2027-02-20' }, ...extra });

  before(async () => {
    await pool.query('drop schema public cascade; create schema public; drop schema if exists flowlio_releases cascade; drop schema if exists drizzle cascade');
    await require('../src/utils/release-migrations.util').runReleaseMigrations(pool);
    await pool.query(`
      insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin,timezone,role,created_at,updated_at) values
        ('owner','Owner','owner@x.test',true,false,false,'UTC','user',now(),now()),('ana','Ana','ana@x.test',true,false,false,'UTC','operator',now(),now()),
        ('portal','Portal','portal@x.test',true,false,false,'UTC','client',now(),now());
      insert into organizations(id,name,slug,subscription_status,created_at,updated_at) values ('org','Agência X','agencia-x','active',now(),now()),('other','Other','other','active',now(),now());
      insert into user_organizations(id,user_id,organization_id,role,status,created_at,updated_at) values
        ('m1','owner','org','owner','active',now(),now()),('m2','ana','org','member','active',now(),now()),('m3','portal','org','client','active',now(),now());
    `);
  });
  after(() => pool.end());

  let form;
  test('managers create and publish a form; others cannot see it', async () => {
    form = await service.create(owner, { title: 'Site institucional', steps });
    assert.equal(form.slug, 'site-institucional');
    assert.equal(form.status, 'draft');
    assert.deepEqual(form.notifyUserIds, ['owner']);
    const twin = await service.create(owner, { title: 'Site institucional', steps });
    assert.equal(twin.slug, 'site-institucional-2', 'slugs stay unique inside the organization');
    await service.remove(owner, twin.id);

    await assert.rejects(service.list(ana), { code: 'FORBIDDEN' }, 'operators do not see prospects\' data');
    await assert.rejects(service.get(outsider, form.id), { code: 'NOT_FOUND' });
    await assert.rejects(service.create(owner, { title: 'X', steps: [{ title: 'A', questions: [{ id: 'q', label: 'Q', type: 'single', options: ['só uma'] }] }] }), { code: 'OPTIONS_REQUIRED' });

    await assert.rejects(service.publicForm('agencia-x', 'site-institucional'), { code: 'NOT_FOUND' }, 'a draft is not public');
    form = await service.update(owner, form.id, { status: 'published', notifyUserIds: ['owner', 'ana', 'portal', 'stranger'] });
    assert.deepEqual(form.notifyUserIds, ['owner', 'ana'], 'only team members can be notified');
    const pub = await service.publicForm('agencia-x', 'site-institucional');
    assert.equal(pub.organizationName, 'Agência X');
    assert.equal(pub.steps[0].questions.length, 5);
    assert.equal(pub.notifyUserIds, undefined, 'the public view leaks no internal settings');
  });

  test('an answer becomes a lead with the answers as fields, and the team is notified', async () => {
    await service.submit('agencia-x', 'site-institucional', answer({ files: { refs: [{ name: 'moodboard.pdf', data: pdf }] } }));
    const [response] = await service.responses(owner, form.id);
    assert.equal(response.email, 'marina@padaria.test');
    assert.equal(response.status, 'lead');
    assert.equal(response.files[0].url, 'https://files.test/1');
    assert.equal(response.files[0].type, 'application/pdf');
    const lead = (await pool.query('select name, type, status, webhook_name, custom_fields from clients where id=$1', [response.leadId])).rows[0];
    assert.equal(lead.type, 'lead');
    assert.equal(lead.webhook_name, 'Briefing: Site institucional');
    assert.deepEqual(lead.custom_fields, { 'Objetivo do site': 'Gerar contatos', 'Páginas': 'Home, Contato', 'Prazo': '2027-02-20' });
    assert.deepEqual(routed, [response.leadId]);
    const notes = (await pool.query("select user_id, data from notifications order by user_id")).rows;
    assert.deepEqual(notes.map(n => n.user_id), ['ana', 'owner']);
    assert.equal(notes[0].data.responseId, response.id);

    await service.submit('agencia-x', 'site-institucional', answer({ answers: { goal: 'Vender online' } }));
    const leads = (await pool.query("select custom_fields from clients where type='lead'")).rows;
    assert.equal(leads.length, 1, 'the same e-mail updates the existing lead');
    assert.equal(leads[0].custom_fields['Objetivo do site'], 'Vender online');
  });

  test('bad answers, missing consent, bots and big files are refused', async () => {
    const submit = body => service.submit('agencia-x', 'site-institucional', body);
    await assert.rejects(submit(answer({ consent: false })), { code: 'CONSENT_REQUIRED' });
    await assert.rejects(submit(answer({ answers: {} })), { code: 'MISSING_ANSWER' });
    await assert.rejects(submit(answer({ answers: { goal: 'Hackear' } })), { code: 'INVALID_ANSWER' });
    await assert.rejects(submit(answer({ answers: { goal: 'Gerar contatos', when: 'amanhã' } })), { code: 'INVALID_ANSWER' });
    await assert.rejects(submit(answer({ files: { goal: [{ name: 'a.pdf', data: pdf }] } })), { code: 'INVALID_ANSWER' }, 'files only go to file questions');
    await assert.rejects(submit(answer({ files: { refs: [{ name: 'a.exe', data: 'data:application/x-msdownload;base64,AAAA' }] } })), { code: 'INVALID_REQUEST' });
    const big = 'data:image/png;base64,' + 'A'.repeat(3.5 * 1024 * 1024);
    await assert.rejects(submit(answer({ files: { refs: [{ name: '1.png', data: big }, { name: '2.png', data: big }, { name: '3.png', data: big }] } })), { code: 'FILES_TOO_LARGE' });
    const before = (await service.responses(owner, form.id)).length;
    assert.deepEqual(await submit(answer({ website: 'http://spam.test' })), { received: true });
    assert.equal((await service.responses(owner, form.id)).length, before, 'the honeypot saves nothing');
    assert.equal(uploads.length, 1, 'nothing is uploaded for refused answers');
  });

  test('project forms keep the answer for the team; the lead and project links are set later', async () => {
    await service.update(owner, form.id, { destination: 'project' });
    await service.submit('agencia-x', 'site-institucional', answer({ email: 'novo@cliente.test' }));
    const [latest] = await service.responses(owner, form.id);
    assert.equal(latest.status, 'new');
    assert.equal(latest.leadId, null);

    leadRoom = false;
    await assert.rejects(service.createLead(owner, latest.id), { code: 'LEAD_LIMIT' });
    leadRoom = true;
    const withLead = await service.createLead(owner, latest.id);
    assert.ok(withLead.leadId);

    await pool.query("insert into projects (id, name, project_number, organization_id, created_by, status, created_at, updated_at) values ('p1','Site','', 'org','owner','pending',now(),now())");
    const linked = await service.updateResponse(owner, latest.id, { projectId: 'p1' });
    assert.equal(linked.projectId, 'p1');
    assert.equal(linked.status, 'project');
    await assert.rejects(service.updateResponse(outsider, latest.id, { status: 'archived' }), { code: 'NOT_FOUND' });
  });
}
