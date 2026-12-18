// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('../server');
const { version } = require('../package.json');
test('santé anonyme sans nom, chemin, compte ni cookie, erreur générique si le disque est illisible', async (t) => {
  const app = createServer({ filename: ':memory:', demo: true });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  const url = `http://127.0.0.1:${app.address().port}/api/sante`;
  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.has('set-cookie'), false);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const result = await res.json();
  assert.deepEqual(result, { etat: 'ok', version, disqueLibrePct: result.disqueLibrePct });
  assert.ok(
    Number.isInteger(result.disqueLibrePct) && result.disqueLibrePct >= 0 && result.disqueLibrePct <= 100,
  );
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  t.mock.method(require('node:fs'), 'statfsSync', () => {
    throw Error('détail confidentiel');
  });
  const failed = await fetch(url);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { etat: 'erreur', version, disqueLibrePct: null });
});
