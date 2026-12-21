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
