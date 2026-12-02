const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.WHITEBOARD_TEST_DATABASE_URL) {
  test('Whiteboard library PostgreSQL integration (set WHITEBOARD_TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  const url = new URL(process.env.WHITEBOARD_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '55442' && url.pathname === '/flowlio_whiteboard_test', 'Dedicated local test database only');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url.toString() });
  const { createWhiteboards } = require('../src/modules/whiteboards/service');
  const service = createWhiteboards(pool);
  const owner = { id: 'owner', role: 'user', organizationId: 'org', isOrganizationOwner: true };
  const ana = { id: 'ana', role: 'operator', organizationId: 'org' };
  const vic = { id: 'vic', role: 'viewer', organizationId: 'org' };
  const outsider = { id: 'out', role: 'user', organizationId: 'other', isOrganizationOwner: true };
  const portal = { id: 'marcos', role: 'client', organizationId: 'org' };
  const item = id => ({ id, status: 'unpublished', created: 1, name: `Item ${id}`, elements: [{ id: `${id}-r`, type: 'rectangle', version: 1, versionNonce: 1 }] });

  before(async () => {
    await pool.query('drop schema public cascade; create schema public; drop schema if exists flowlio_releases cascade; drop schema if exists drizzle cascade');
    await require('../src/utils/release-migrations.util').runReleaseMigrations(pool);
    await pool.query(`
      insert into users(id,name,email,email_verified,two_factor_enabled,is_super_admin,timezone,role,created_at,updated_at) values
        ('owner','Owner','owner@x.test',true,false,false,'UTC','user',now(),now()),('ana','Ana','ana@x.test',true,false,false,'UTC','operator',now(),now());
      insert into organizations(id,name,slug,subscription_status,created_at,updated_at) values ('org','Org','org','active',now(),now()),('other','Other','other','active',now(),now());
    `);
  });
  after(() => pool.end());

  test('the library is shared by the organization and saved with a revision check', async () => {
    assert.deepEqual(await service.library(ana), { items: [], revision: 0, canEdit: true });
    const first = await service.saveLibrary(ana, { items: [item('a')], revision: 0 });
    assert.equal(first.revision, 1);
    const seen = await service.library(owner);
    assert.deepEqual(seen.items.map(i => i.id), ['a'], 'the whole team sees what Ana added');

    await service.saveLibrary(owner, { items: [item('a'), item('b')], revision: 1 });
    await assert.rejects(service.saveLibrary(ana, { items: [item('c')], revision: 1 }), { code: 'LIBRARY_CHANGED' }, 'a stale save does not overwrite');
    assert.deepEqual((await service.library(ana)).items.map(i => i.id), ['a', 'b']);
  });

  test('each organization has its own; viewers read only; clients have no access; size is limited', async () => {
    assert.deepEqual((await service.library(outsider)).items, []);
    assert.equal((await service.library(vic)).canEdit, false);
    await assert.rejects(service.saveLibrary(vic, { items: [], revision: 2 }), { code: 'FORBIDDEN' });
    await assert.rejects(service.library(portal), { code: 'FORBIDDEN' });
    await assert.rejects(service.saveLibrary(owner, { items: [{ id: 'x' }], revision: 2 }), { code: 'INVALID_REQUEST' });
    const huge = Array.from({ length: 300 }, (_, i) => ({ ...item(`h${i}`), elements: Array.from({ length: 50 }, (_, j) => ({ id: `h${i}-${j}`, type: 'freedraw', version: 1, versionNonce: 1, points: Array(30).fill([1.123456, 2.123456]) })) }));
    await assert.rejects(service.saveLibrary(owner, { items: huge, revision: 2 }), { code: 'LIBRARY_TOO_LARGE' });
  });
}
