// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const { demo } = require('../scripts/essai');
async function start(t, app) {
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const origin = 'http://127.0.0.1:' + app.address().port;
  let cookie = '';
  return async (key, options = {}) => {
    const response = await fetch(origin + '/api/' + key, {
      ...options,
      headers: { Origin: origin, 'Content-type': 'application/json', Cookie: cookie, ...options.headers },
    });
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return response;
  };
}
const modules = [
  'portail/actif',
  'chantiers/state',
  'engagements/state',
  'patrimoine/state',
  'gouvernance/state',
];
test('Le nouveau palier reste éteint lors de la mise à jour, même avec les extensions', async (t) => {
  for (const hostingEnv of [
    {},
    { TERRAIN_EXTENSIONS: '1' },
    { TERRAIN_SUITE: '1' },
    { TERRAIN_EXTENSIONS: '1', TERRAIN_SUITE: '0' },
  ]) {
    const call = await start(t, createServer({ filename: ':memory:', demo: true, hostingEnv }));
    assert.equal((await (await call('state')).json()).suite, undefined);
    for (const key of modules) assert.equal((await call(key)).status, 404, key);
  }
  assert.throws(
    () => createServer({ filename: ':memory:', hostingEnv: { TERRAIN_SUITE: 'oui' } }),
    /TERRAIN_SUITE/,
  );
});
test('Il faut les deux options pour ouvrir les outils et une session pour voir leur contenu', async (t) => {
  const hostingEnv = { TERRAIN_EXTENSIONS: '1', TERRAIN_SUITE: '1' };
  const call = await start(t, createServer({ filename: ':memory:', demo: true, hostingEnv }));
  assert.equal((await (await call('state')).json()).suite, true);
  assert.equal((await call('portail/actif')).status, 200);
  const anon = await start(t, createServer({ filename: ':memory:', hostingEnv }));
  assert.equal((await (await anon('state')).json()).suite, undefined);
  assert.equal((await anon('portail/state', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await (await (await start(t, demo()))('state')).json()).suite, undefined);
});
