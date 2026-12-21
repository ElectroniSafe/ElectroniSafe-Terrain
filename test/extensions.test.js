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
const paths = ['pilotage/state', 'liaison/state', 'commerce/state', 'logistique/state/30'];
test('Sans activation explicite la copie conserve les routes de la version de départ', async (t) => {
  const call = await start(t, createServer({ filename: ':memory:', demo: true, hostingEnv: {} }));
  assert.equal((await (await call('state')).json()).extensions, undefined);
  for (const path of paths) assert.equal((await call(path)).status, 404, path);
});
test('Démonstration isolée sans accès constructeur, routes et contrôle de l’origine', async (t) => {
  const app = demo();
  const call = await start(t, app);
  const notice = await fetch('http://127.0.0.1:' + app.address().port + '/confidentialite.html');
  assert.equal(notice.status, 200);
  assert.match(await notice.text(), /relevés manuels/);
  assert.equal((await (await call('state')).json()).extensions, true);
  for (const path of paths) assert.equal((await call(path)).status, 200, path);
  assert.equal((await (await call('liaison/state')).json()).active, false);
  assert.equal(
    (
      await call('liaison/appearance', {
        method: 'POST',
        headers: { Origin: 'https://example.invalid', 'Content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    403,
  );
});
test('Les modules demandent une session sur une installation sans démo', async (t) => {
  const call = await start(t, createServer({ filename: ':memory:', extensions: true, hostingEnv: {} }));
  for (const path of paths.concat(['parc/pdf/exemple', 'liaison/notifications']))
    assert.equal((await call(path)).status, 401, path);
});
test('TERRAIN_EXTENSIONS accepte seulement 0 ou 1 et refuse une valeur ambiguë avant d’ouvrir la base', () => {
  const { extensions } = require('../lib/hebergement');
  for (const value of [undefined, '', '0']) assert.equal(extensions({ TERRAIN_EXTENSIONS: value }), false);
  assert.equal(extensions({}), false);
  assert.equal(extensions({ TERRAIN_EXTENSIONS: '1' }), true);
  for (const value of ['oui', 'true', ' 1', '2'])
    assert.throws(() => extensions({ TERRAIN_EXTENSIONS: value }), /TERRAIN_EXTENSIONS doit valoir 0 ou 1/);
  assert.throws(
    () => createServer({ filename: ':memory:', hostingEnv: { TERRAIN_EXTENSIONS: 'oui' } }),
    /TERRAIN_EXTENSIONS/,
  );
});
test('Menu des outils masqué sans activation, affiché avec', () => {
  const vm = require('node:vm');
  const code = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../public/outils.js'),
    'utf8',
  );
  const titles = (extensions) => {
    let html = '';
    const context = {
      admin: true,
      db: extensions ? { extensions: true } : {},
      icon: () => '',
      esc: (x) => x,
      errorBox: '',
      show: (title, body) => (html = body),
      modal: { querySelectorAll: () => [] },
    };
    vm.runInNewContext(code + ';Outils.open();', context);
    return html;
  };
  for (const title of ['Pilotage de l’activité', 'Commerce et prévisions', 'Accueil client et échanges']) {
    assert.ok(!titles(false).includes(title), title);
    assert.ok(titles(true).includes(title), title);
  }
  assert.ok(titles(false).includes('Stocks et chargement'));
  const app = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../public/app.js'),
    'utf8',
  );
  assert.match(app, /\$\{admin \? `<p id="extensions-state">Outils métier · \$\{db\.extensions \? 'Activés/);
});
test('Activation par entreprise : variable absente, puis 1, 0 et 1 sans perte des dossiers', async (t) => {
  const fs = require('node:fs');
  const { join } = require('node:path');
  const { randomUUID } = require('node:crypto');
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'terrain-activation-'));
  const old = process.env.TERRAIN_DB_KEY_FILE;
  delete process.env.TERRAIN_DB_KEY_FILE;
  t.after(() => {
    if (old) process.env.TERRAIN_DB_KEY_FILE = old;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const filename = join(dir, 'terrain.sqlite');
  const password = randomUUID();
  const account = { email: 'responsable@example.org', password };
  async function open(env, first = false) {
    const app = createServer({ filename, hostingEnv: env });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    const close = () => new Promise((resolve) => (app.listening ? app.close(resolve) : resolve()));
    t.after(close);
    const origin = 'http://127.0.0.1:' + app.address().port;
    let cookie = '';
    const call = async (key, body) => {
      const response = await fetch(origin + '/api/' + key, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: origin, 'Content-type': 'application/json', Cookie: cookie },
        body: body && JSON.stringify(body),
      });
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return response;
    };
    const signed = await call(
      first ? 'setup' : 'login',
      first ? { company: 'Fictive', name: 'Test', ...account } : account,
    );
    assert.equal(signed.status, 200);
    return { call, close };
  }
  const card = { title: 'Fictif', message: 'Essai', color: '#123ABC', hours: '', version: 0, cardId: '' };
  // Variable absente : installation 0.5 inchangée.
  let server = await open({}, true);
  assert.equal((await (await server.call('state')).json()).extensions, undefined);
  for (const path of paths) assert.equal((await server.call(path)).status, 404, path);
  await server.close();
  // Activation : outils disponibles et accueil client enregistré.
  server = await open({ TERRAIN_EXTENSIONS: '1' });
  assert.equal((await (await server.call('state')).json()).extensions, true);
  for (const path of paths) assert.equal((await server.call(path)).status, 200, path);
  assert.equal((await server.call('liaison/appearance', card)).status, 200);
  await server.close();
  // Désactivation : écrans retirés, dossier gardé en base.
  server = await open({ TERRAIN_EXTENSIONS: '0' });
  assert.equal((await (await server.call('state')).json()).extensions, undefined);
  for (const path of paths) assert.equal((await server.call(path)).status, 404, path);
  assert.equal((await server.call('liaison/appearance', { ...card, version: 1 })).status, 404);
  await server.close();
  const s = require('../lib/store').store(filename);
  try {
    assert.equal(s.extensions, undefined);
    const kept = require('../lib/dossiers').records(s, 'liaison').list('accueil');
    assert.equal(kept.length, 1);
    assert.equal(kept[0].title, 'Fictif');
    // Les purges de conservation continuent sans les écrans.
    const { conservation, localDay } = require('../lib/conservation');
    const r = require('../lib/dossiers').records(s, 'logistique');
    const id = r.insert('flotte', { action: 'Essai' }, { days: 1 });
    const later = require('../lib/conservation').plus(localDay(), 0, 1);
    const service = conservation({
      database: s,
      clock: () => new Date(later + 'T12:00:00'),
      schedule: false,
      security: { log() {} },
    });
    service.run();
    service.stop();
    assert.equal(r.get('flotte', id), null);
    assert.equal(require('../lib/dossiers').records(s, 'liaison').list('accueil').length, 1);
  } finally {
    s.db.close();
  }
  // Réactivation : le même accueil réapparaît.
  server = await open({ TERRAIN_EXTENSIONS: '1' });
  const state = await (await server.call('liaison/state')).json();
  assert.equal(state.appearance.title, 'Fictif');
  for (const path of paths) assert.equal((await server.call(path)).status, 200, path);
  await server.close();
});
