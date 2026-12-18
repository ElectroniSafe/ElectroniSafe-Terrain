// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('../server');
const { config, guard } = require('../lib/hebergement');
const env = {
  TERRAIN_HOSTED: '1',
  TERRAIN_LEGAL_URL: 'https://example.org/mentions',
  TERRAIN_DPA_URL: 'https://example.org/contrat',
};
test('mode hébergé explicite et adresses juridiques HTTPS, sans paramètres ni secrets', () => {
  assert.equal(config({}), null);
  for (const invalid of [
    '',
    'javascript:void(0)',
    'http://example.org',
    'https://example.org/?parametre=x',
  ]) {
    assert.throws(() => config({ ...env, TERRAIN_DPA_URL: invalid }), /HTTPS/);
  }
  assert.deepEqual(config(env), { legal: env.TERRAIN_LEGAL_URL, dpa: env.TERRAIN_DPA_URL, suspended: false });
});
test('suspension : consultation et export, aucun changement de dossiers ni de droits', () => {
  for (const path of ['/api/login', '/api/logout', '/api/export', '/api/routes/day']) guard('POST', path);
  for (const path of [
    '/api/jobs',
    '/api/clients',
    '/api/setup',
    '/api/security/begin',
    '/api/routes/apply',
    '/api/reports/x/send',
    '/api/droits/test',
    '/api/retention/erase',
  ])
    assert.throws(() => guard('POST', path), { status: 403 });
  assert.throws(() => guard('DELETE', '/api/clients/a'), { status: 403 });
});
test('accès hébergé avant connexion, code source AGPL disponible, configuration privée absente et refus HTTP en suspension', async (t) => {
  const secret = randomUUID();
  const server = createServer({
    filename: ':memory:',
    hostingEnv: { ...env, TERRAIN_SUSPENDED: '1', TERRAIN_SMTP_PASSWORD: secret },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const view = await (await fetch(origin + '/api/state')).json();
  assert.equal(view.hosted, true);
  assert.equal(view.suspended, true);
  assert.equal(view.hosting.dpa, env.TERRAIN_DPA_URL);
  assert.equal(view.sourceUrl, '/source.tar.gz');
  assert.equal(JSON.stringify(view).includes(secret), false);
  assert.equal((await fetch(origin + '/api/clients', { method: 'POST', headers: { origin } })).status, 403);
  assert.equal((await fetch(origin + view.sourceUrl)).status, 200);
});
