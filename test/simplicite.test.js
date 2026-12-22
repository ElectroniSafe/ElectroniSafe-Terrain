// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const { demo } = require('../scripts/essai');
const { store } = require('../lib/store');
const { conservation, localDay, plus } = require('../lib/conservation');
const { ledger, view } = require('../lib/simplicite');
async function server(t, app) {
  await new Promise((ok) => app.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => app.close(ok)));
  const origin = 'http://127.0.0.1:' + app.address().port;
  let cookie = '';
  return async (path, body, expected = 200) => {
    const response = await fetch(origin + path, {
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    assert.equal(response.status, expected, path);
    return response.headers.get('content-type')?.includes('application/json')
      ? response.json()
      : response.text();
  };
}
test('Palier 0.8 fermé même sur une 0.7 complète, y compris les ressources et variantes de casse', async (t) => {
  for (const hostingEnv of [
    {},
    { TERRAIN_EXTENSIONS: '1', TERRAIN_SUITE: '1' },
    { TERRAIN_SIMPLICITE: '1' },
    { TERRAIN_SIMPLICITE: '1', TERRAIN_SUITE: '1' },
    { TERRAIN_EXTENSIONS: '1', TERRAIN_SIMPLICITE: '1' },
  ]) {
    const call = await server(t, createServer({ filename: ':memory:', demo: true, hostingEnv }));
    assert.equal((await call('/api/state')).simplicite, undefined);
    assert.doesNotMatch(await call('/'), /simplicite\.|proximite\.|journee\.|bureau\./);
    for (const key of [
      'simplicite.js',
      'Proximite.js',
      'journee.css',
      'journee.js',
      'bureau.js',
      'api/bureau/state',
      'api/simplicite/reglages',
      'api/proximite/demandes',
    ])
      await call('/' + key, undefined, 404);
  }
});
test('Activation explicite, cache séparé, session exigée', async (t) => {
  const hostingEnv = { TERRAIN_EXTENSIONS: '1', TERRAIN_SUITE: '1', TERRAIN_SIMPLICITE: '1' };
  const call = await server(t, createServer({ filename: ':memory:', hostingEnv }));
  assert.equal((await call('/api/state')).simplicite, undefined);
  for (const key of ['bureau/state', 'simplicite/reglages', 'proximite/demandes'])
    await call('/api/' + key, undefined, 401);
  assert.match(await call('/'), /proximite\.js/);
  // Témoin : la même ressource est servie quand les trois interrupteurs sont allumés.
  assert.match(await call('/journee.js'), /const Journee/);
  assert.match(await call('/sw.js'), /-suite-simple'/);
  assert.throws(
    () => createServer({ filename: ':memory:', hostingEnv: { TERRAIN_SIMPLICITE: 'oui' } }),
    /TERRAIN_SIMPLICITE/,
  );
});
test('Préférences, favoris, ordre, thème, export, anonymisation et conflit de version', async (t) => {
  const call = await server(t, demo(true, true));
  const state = () => call('/api/state');
  const first = await state();
  assert.ok(first.simplicite);
  const data = {
    theme: 'clair',
    help: false,
    classic: true,
    favorites: ['jobs'],
    order: ['jobs', 'planning'],
    version: 0,
  };
  await call('/api/simplicite/vue', { ...data, order: ['jobs', 'jobs'] }, 400);
  await call('/api/simplicite/vue', { ...data, order: ['interdit'] }, 400);
  await call('/api/simplicite/vue', data);
  await call('/api/simplicite/vue', data, 409);
  const { prefs } = (await state()).simplicite;
  assert.deepEqual(prefs.favorites, ['jobs']);
  assert.equal(prefs.order[0], 'jobs');
  assert.equal(prefs.theme, 'clair');
  assert.equal(prefs.help, false);
  assert.equal(prefs.classic, true);
  assert.equal(prefs.expires, plus(localDay(), 0, 180));
  await call('/api/demo', { id: 'u1' });
  assert.equal((await state()).simplicite.prefs.version, 0);
  assert.deepEqual((await call('/api/simplicite/export')).vue, []);
  await call('/api/simplicite/vue', { ...data, theme: 'sombre' });
  assert.equal((await call('/api/simplicite/export')).vue.length, 1);
  await call('/api/simplicite/oublier', { version: 1 });
  assert.deepEqual((await call('/api/simplicite/export')).vue, []);
});
test('Menus d’entreprise indépendants des droits, mode actif à la requête suivante puis retrait', async (t) => {
  const call = await server(t, demo(true, true));
  await call('/api/state');
  await call('/api/simplicite/agence', { version: 0, modules: { video: false, alarmes: false } }, 400);
  await call('/api/simplicite/agence', { version: 0, modules: { facturation: false, portail: false } });
  assert.equal((await call('/api/state')).simplicite.modules.portail, false);
  await call('/api/simplicite/agence', { version: 0, modules: {} }, 409);
  await call('/api/simplicite/acces', { userId: 'u1', mode: 'proposer', advance: 0, days: 10, version: 0 });
  await call('/api/demo', { id: 'u1' });
  const user = await call('/api/state');
  assert.equal(user.simplicite.proximite, 'proposer');
  assert.equal(user.simplicite.modules.facturation, false);
  assert.equal(user.simplicite.pending, undefined);
  for (const key of ['acces', 'agence', 'initialiser', 'retirer', 'corbeille', 'vider', 'restaurer'])
    await call('/api/simplicite/' + key, {}, 403);
  await call('/api/simplicite/reglages', undefined, 403);
  await call('/api/bureau/state', undefined, 403);
  await call('/api/demo', { id: 'u0' });
  await call('/api/simplicite/retirer', { userId: 'u1' });
  await call('/api/simplicite/initialiser', { version: 1 });
  assert.equal((await call('/api/state')).simplicite.modules.facturation, true);
  await call('/api/demo', { id: 'u1' });
  await call('/api/proximite/demandes', undefined, 403);
});
test('La purge fonctionne même après extinction des options et hors effacement automatique des fiches', (t) => {
  const s = store(':memory:');
  t.after(() => s.db.close());
  const now = new Date();
  const r = ledger(s);
  r.insert('vue', { userId: 'un', theme: 'clair' }, { days: 180 });
  r.insert('acces', { userId: 'un', mode: 'prendre' }, { days: 5 });
  r.insert('demande', { userId: 'un', until: now.getTime() - 1 }, { days: 1 });
  r.insert('corbeille', { notes: 'Fictif' }, { days: 7 });
  require('../lib/simplicite').setCompany(s, { portail: true, facturation: false });
  const count = () =>
    s.db.prepare("SELECT count(*) n FROM extension_records WHERE domain='simplicite'").get().n;
  s.set('retention.policy', JSON.stringify({ ...require('../lib/conservation').defaults, automatic: false }));
  let offset = 0;
  const service = conservation({
    database: s,
    schedule: false,
    clock: () => new Date(plus(localDay(now), 0, offset) + 'T23:59:59.999'),
    security: { log() {} },
  });
  t.after(service.stop);
  for (const [days, expected] of [
    [0, 4],
    [5, 2],
    [7, 1],
    [180, 0],
    [3650, 0],
  ]) {
    offset = days;
    service.run();
    assert.equal(count(), expected);
  }
  // Le réglage de l'entreprise n'expire jamais : une rubrique éteinte ne se rallume pas seule.
  const kept = require('../lib/simplicite').settings(s).modules;
  assert.equal(kept.facturation, false);
  assert.equal(kept.portail, true);
  assert.equal(view(s, { id: 'un', role: 'tech' }).prefs.version, 0);
});
