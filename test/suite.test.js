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
test('Activation contrôlée des cinq écrans métier et refus de chaque accès sans session', async (t) => {
  const call = await start(t, demo(true));
  const anon = await start(
    t,
    createServer({ filename: ':memory:', extensions: true, suite: true, hostingEnv: {} }),
  );
  await call('state');
  for (const route of modules.slice(1)) {
    assert.equal((await call(route)).status, 200, route);
    assert.equal((await anon(route)).status, 401, route);
  }
  assert.equal((await call('portail/state', { method: 'POST', body: '{}' })).status, 200);
  for (const name of ['gouvernance', 'engagements', 'patrimoine', 'chantiers', 'portail']) {
    assert.equal(
      (
        await call(name + '/action', {
          method: 'POST',
          headers: { Origin: 'https://example.invalid' },
          body: '{}',
        })
      ).status,
      403,
    );
  }
});
test('Les ajouts du menu restent invisibles avec les seules extensions de la version corrigée', () => {
  const code = require('node:fs').readFileSync(
    require('node:path').resolve(__dirname, '../public/outils.js'),
    'utf8',
  );
  for (const suite of [false, true]) {
    let html = '';
    const context = {
      admin: true,
      db: { extensions: true, suite },
      icon: () => '',
      esc: (v) => v,
      errorBox: '',
      show: (title, body) => (html = body),
      modal: { querySelectorAll: () => [] },
    };
    require('node:vm').runInNewContext(code + ';Outils.open();', context);
    for (const title of [
      'Relation client',
      'Études et chantiers',
      'Contrats et organisation',
      'Parc et atelier',
      'Passations et contrôles',
    ]) {
      assert.equal(html.includes(title), suite, title);
    }
  }
});
test('Sans la suite, ses fichiers ne sont ni chargés ni mis en cache, comme en 0.6', async (t) => {
  const vm = require('node:vm');
  const files = [
    '/portail.js',
    '/gouvernance.js',
    '/chantiers.js',
    '/chantiers.css',
    '/engagements.js',
    '/engagements.css',
    '/patrimoine.js',
    '/patrimoine.css',
  ];
  const caches = new Map();
  for (const hostingEnv of [
    {},
    { TERRAIN_EXTENSIONS: '1' },
    { TERRAIN_EXTENSIONS: '1', TERRAIN_SUITE: '1' },
  ]) {
    const suite = hostingEnv.TERRAIN_SUITE === '1';
    const app = createServer({ filename: ':memory:', demo: true, hostingEnv });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => app.close(resolve)));
    const origin = 'http://127.0.0.1:' + app.address().port;
    const html = await (await fetch(origin + '/')).text();
    for (const name of files) {
      assert.equal(html.includes('"' + name + '"'), suite, name);
      assert.equal((await fetch(origin + name)).status, suite ? 200 : 404, name);
    }
    assert.match(html, /"\/outils\.js"/);
    // Installation du service worker servi, avec la page servie par la même instance.
    const source = await (await fetch(origin + '/sw.js')).text();
    const listeners = {};
    let cached, name;
    vm.runInNewContext(source, {
      self: { location: { origin }, addEventListener: (k, f) => (listeners[k] = f) },
      URL,
      Request: class {
        constructor(url) {
          this.url = url;
        }
      },
      fetch: (url) => fetch(origin + url),
      caches: {
        open: async (key) => {
          name = key;
          return { addAll: async (list) => (cached = list.map((r) => r.url)) };
        },
      },
    });
    let task;
    listeners.install({ waitUntil: (p) => (task = p) });
    await task;
    for (const file of files) assert.equal(cached.includes(file), suite, file);
    assert.ok(cached.includes('/outils.js'));
    caches.set(suite, name);
  }
  // Activer ou retirer la suite change le cache et force la réinstallation de l’interface.
  assert.notEqual(caches.get(true), caches.get(false));
  assert.match(caches.get(false), /^terrain-interface-/);
});
