// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { createServer } = require('../server');

async function fixture(t) {
  const server = createServer({ filename: ':memory:', demo: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.close();
    await once(server, 'close');
  });
  let cookie;
  const boss = async (path, body, status = 200, method = body === undefined ? 'GET' : 'POST') => {
    const headers = { origin, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const res = await fetch(origin + '/api/' + path, { method, headers, body: JSON.stringify(body) });
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const data = await res.json();
    assert.equal(res.status, status, method + ' ' + path + ' → ' + JSON.stringify(data).slice(0, 200));
    return data;
  };
  const { me } = await boss('state');
  const audit = async () =>
    (await boss('security/audit')).items.filter((e) => e.action === 'information-technicien');
  return { boss, me, audit };
}

const person = (email, extra = {}) => ({
  name: 'Technicien fictif',
  email,
  password: randomUUID(),
  ...extra,
});

test('nouveau technicien : refusé sans la confirmation d’information, rien n’est créé ni consigné', async (t) => {
  const { boss, audit } = await fixture(t);
  const before = (await boss('state')).users.length;
  for (const informed of [undefined, false, 'true', 1]) {
    const refused = await boss('users', person('refus@example.org', { informed }), 400);
    assert.match(refused.error, /J’ai informé ce technicien/);
  }
  assert.equal((await boss('state')).users.length, before);
  assert.deepEqual(await audit(), []);
});

test('nouveau technicien : accepté avec la case, date et compte du responsable consignés sans autre donnée', async (t) => {
  const { boss, me, audit } = await fixture(t);
  const start = Date.now();
  const { id } = await boss('users', person('informe@example.org', { phone: '0600000000', informed: true }));
  const created = (await boss('state')).users.find((u) => u.id === id);
  assert.equal(created.role, 'tech');
  assert.equal(Object.hasOwn(created, 'informed'), false);
  const [entry, ...others] = await audit();
  assert.deepEqual(others, []);
  assert.equal(entry.actor, me.id);
  assert.equal(entry.resource, 'users');
  assert.equal(entry.target, id);
  assert.ok(entry.at >= start && entry.at <= Date.now());
  // Ni nom, ni adresse électronique, ni téléphone du technicien dans la trace.
  const trace = JSON.stringify({ ...entry, name: undefined });
  for (const secret of ['informe@example.org', 'Technicien fictif', '0600000000'])
    assert.ok(!trace.includes(secret));
});

test('technicien existant : modification sans la case acceptée, aucune nouvelle confirmation consignée', async (t) => {
  const { boss, audit } = await fixture(t);
  const existing = (await boss('state')).users.find((u) => u.role === 'tech');
  await boss('users/' + existing.id, { ...existing, phone: '0611111111' }, 200, 'PUT');
  const { id } = await boss('users', person('nouveau@example.org', { informed: true }));
  const created = (await boss('state')).users.find((u) => u.id === id);
  await boss('users/' + id, { ...created, name: 'Nom corrigé', informed: false }, 200, 'PUT');
  assert.equal((await audit()).length, 1);
});

test('écran Techniciens : rappel employeur, lien du kit et case obligatoire pour une création seulement', () => {
  const forms = readFileSync(require.resolve('../public/forms'), 'utf8');
  assert.match(forms, /Avant de remettre Terrain à ce technicien/);
  assert.match(forms, /à partir de 50 salariés, consultez le CSE/);
  assert.match(forms, /Terrain ne localise pas le téléphone et ne pointe pas les heures\./);
  assert.match(
    forms,
    /<a href="https:\/\/terrain\.electronisafe\.cloud\/kit-employeur\.html" target="_blank" rel="noopener noreferrer">Kit employeur \(modèles à compléter\)<\/a>/,
  );
  assert.match(forms, /<input type="checkbox" name="informed" required> J’ai informé ce technicien/);
  assert.match(forms, /\(o\.id \? '' : employerNotice\(\)\)/);
  const tournees = readFileSync(require.resolve('../public/tournees'), 'utf8');
  assert.match(
    tournees,
    /<fieldset class="rt-point" hidden disabled>\s*<small class="rt-inform">Informez le technicien avant d’enregistrer ce point ; un point de rendez-vous proche suffit souvent\.<\/small>/,
  );
});
