// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createServer } = require('../server');
const formules = require('../lib/formules');

const env = {
  TERRAIN_HOSTED: '1',
  TERRAIN_LEGAL_URL: 'https://example.org/mentions',
  TERRAIN_DPA_URL: 'https://example.org/contrat',
};

test('formules : places comprises, places supplémentaires et valeurs refusées', () => {
  assert.equal(formules.parse({}), null);
  assert.deepEqual(formules.parse({ TERRAIN_PLAN: 'equipe', TERRAIN_EXTRA_SEATS: '2' }), {
    code: 'equipe',
    label: 'Équipe',
    included: 6,
    extra: 2,
    seats: 8,
    pricing: 'lancement',
  });
  for (const bad of [
    { TERRAIN_PLAN: 'gratuit' },
    { TERRAIN_PLAN: 'solo', TERRAIN_EXTRA_SEATS: '-1' },
    { TERRAIN_PLAN: 'solo', TERRAIN_EXTRA_SEATS: '51' },
    { TERRAIN_PLAN: 'solo', TERRAIN_EXTRA_SEATS: '1.5' },
    { TERRAIN_PLAN: 'solo', TERRAIN_PRICING: 'promo' },
  ])
    assert.throws(() => formules.parse(bad));
});

test('grille : une place ajoutée coûte un peu plus que la formule du dessus, et la formule moins chère est proposée', () => {
  // Prix de lancement : Solo 19, Artisan 35, Équipe 59, Entreprise 95, place 9.
  assert.equal(formules.monthly('solo', 2, 'lancement'), 37);
  assert.equal(formules.monthly('artisan', 3, 'lancement'), 62);
  assert.equal(formules.monthly('equipe', 5, 'lancement'), 104);
  assert.equal(formules.monthly('equipe', 5, 'normal'), 139);
  const plan = (code, extra) => formules.parse({ TERRAIN_PLAN: code, TERRAIN_EXTRA_SEATS: String(extra) });
  assert.equal(formules.summary(plan('solo', 1), 2).cheaper, null);
  const s = formules.summary(plan('artisan', 3), 5);
  assert.deepEqual(s.cheaper, { code: 'equipe', label: 'Équipe', extra: 0, monthly: 59, saving: 3 });
  assert.equal(formules.summary(plan('entreprise', 4), 15).cheaper, null);
  const full = formules.summary(plan('solo', 0), 1);
  assert.equal(full.full, true);
  assert.equal(full.over, 0);
  assert.equal(formules.summary(plan('solo', 0), 3).over, 2);
});

test('places : refus au-delà de la formule, désactivation libère une place, rien n’est effacé', async (t) => {
  const server = createServer({
    filename: ':memory:',
    hostingEnv: { ...env, TERRAIN_PLAN: 'artisan' },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  const call = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const headers = { origin, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const res = await fetch(origin + '/api/' + path, { method, headers, body: JSON.stringify(body) });
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data: await res.json() };
  };
  const password = randomUUID();
  const setup = await call('setup', {
    company: 'Entreprise fictive',
    name: 'Patron',
    email: 'patron@example.org',
    password,
  });
  assert.equal(setup.status, 200, JSON.stringify(setup.data));
  const tech = (n) => ({
    name: 'Technicien ' + n,
    email: `tech${n}@example.org`,
    password,
    role: 'tech',
    informed: true,
  });

  let view = (await call('state')).data;
  assert.equal(view.plan.label, 'Artisan');
  assert.equal(view.plan.used, 1);
  assert.equal(view.plan.seats, 3);
  assert.equal(view.hosting.plan, undefined);

  const a = await call('users', tech(1));
  const b = await call('users', tech(2));
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const refused = await call('users', tech(3));
  assert.equal(refused.status, 403);
  assert.match(refused.data.error || JSON.stringify(refused.data), /places de la formule Artisan/);
  view = (await call('state')).data;
  assert.equal(view.users.length, 3);
  assert.equal(view.plan.full, true);

  // Modifier un compte actif quand tout est plein reste possible.
  const first = view.users.find((u) => u.email === 'tech1@example.org');
  const second = view.users.find((u) => u.email === 'tech2@example.org');
  assert.equal(
    (await call('users/' + first.id, { ...first, name: 'Technicien 1 renommé' }, 'PUT')).status,
    200,
  );

  // Désactiver libère la place sans rien effacer ; réactiver quand c'est plein est refusé.
  assert.equal((await call('users/' + second.id, { ...second, active: false }, 'PUT')).status, 200);
  assert.equal((await call('users', tech(3))).status, 200);
  view = (await call('state')).data;
  assert.equal(view.users.length, 4);
  assert.equal(view.users.find((u) => u.id === second.id).active, false);
  const inactive = view.users.find((u) => u.id === second.id);
  const again = await call('users/' + second.id, { ...inactive, active: true }, 'PUT');
  assert.equal(again.status, 403, JSON.stringify(again.data));
  assert.equal((await call('state')).data.plan.used, 3);
});

test('version libre : aucune limite de places', async (t) => {
  const server = createServer({ filename: ':memory:', hostingEnv: env });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const view = await (await fetch(origin + '/api/state')).json();
  assert.equal(view.plan, undefined);
});
