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

// Grille telle que le portail l'envoie (réponse « etat ») : aucun prix n'est écrit dans Terrain.
const portail = (
  tarif = 'lancement',
  prix = { solo: 19, artisan: 35, equipe: 59, entreprise: 95 },
  place = 9,
) => ({
  ok: true,
  tarif,
  grille: Object.fromEntries(
    Object.entries(prix).map(([code, prix_ht]) => [
      code,
      { places: formules.PLANS[code]?.included ?? 1, prix_ht },
    ]),
  ),
  place_ht: place,
});

test('grille : une place ajoutée coûte un peu plus que la formule du dessus, et la formule moins chère est proposée', () => {
  const grid = formules.gridFromPortal(portail());
  const normal = formules.gridFromPortal(
    portail('normal', { solo: 24, artisan: 49, equipe: 79, entreprise: 129 }, 12),
  );
  assert.equal(formules.monthly('solo', 2, grid), 37);
  assert.equal(formules.monthly('artisan', 3, grid), 62);
  assert.equal(formules.monthly('equipe', 5, grid), 104);
  assert.equal(formules.monthly('equipe', 5, normal), 139);
  const plan = (code, extra) => formules.parse({ TERRAIN_PLAN: code, TERRAIN_EXTRA_SEATS: String(extra) });
  assert.equal(formules.summary(plan('solo', 1), 2, grid).cheaper, null);
  const s = formules.summary(plan('artisan', 3), 5, grid);
  assert.deepEqual(s.cheaper, { code: 'equipe', label: 'Équipe', extra: 0, monthly: 59, saving: 3 });
  assert.equal(s.priceUnavailable, false);
  assert.equal(formules.summary(plan('entreprise', 4), 15, grid).cheaper, null);
  const full = formules.summary(plan('solo', 0), 1, grid);
  assert.equal(full.full, true);
  assert.equal(full.over, 0);
  assert.equal(formules.summary(plan('solo', 0), 3, grid).over, 2);
});

test('grille du portail : décimales au centime, et tout écart refusé (jamais de prix inventé)', () => {
  const g = formules.gridFromPortal(
    portail('lancement', { solo: 19.5, artisan: 35, equipe: 59.99, entreprise: 95 }, 9.1),
  );
  assert.equal(formules.monthly('solo', 3, g), 46.8);
  assert.equal(formules.monthly('equipe', 1, g), 69.09);
  const bad = [
    null,
    {},
    { ...portail(), tarif: 'promo' },
    { ...portail(), place_ht: 0.4 },
    { ...portail(), place_ht: '9' },
    { ...portail(), place_ht: 10_000.01 },
    portail('lancement', { solo: 19.555, artisan: 35, equipe: 59, entreprise: 95 }),
    portail('lancement', { solo: Number.NaN, artisan: 35, equipe: 59, entreprise: 95 }),
    portail('lancement', { solo: 19, artisan: 35, equipe: 59 }),
    portail('lancement', { solo: 19, artisan: 35, equipe: 59, entreprise: 95, illimite: 1 }),
    { ...portail(), grille: { ...portail().grille, solo: { places: 2, prix_ht: 19 } } },
  ];
  for (const data of bad) assert.equal(formules.gridFromPortal(data), null, JSON.stringify(data));
});

test('sans grille du portail : « tarif indisponible », aucun montant', () => {
  const plan = formules.parse({ TERRAIN_PLAN: 'artisan', TERRAIN_EXTRA_SEATS: '3' });
  const s = formules.summary(plan, 5);
  assert.equal(s.priceUnavailable, true);
  assert.equal(s.monthly, null);
  assert.equal(s.extraPrice, null);
  assert.equal(s.cheaper, null);
  assert.equal(formules.monthly('solo', 0, null), null);
  assert.equal(formules.cheapest(3, null), null);
  // Aucun prix n'est écrit dans le module.
  assert.ok(Object.values(formules.PLANS).every((p) => !('price' in p)));
  assert.equal('EXTRA' in formules, false);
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
  assert.equal(view.plan.priceUnavailable, true);
  assert.equal(view.plan.monthly, null);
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

test('mission temporaire : le compte occupe une place, ni la limite ni sa levée ne contournent la formule', async (t) => {
  const { today } = require('../lib/business');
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
    name: 'Renfort ' + n,
    email: `renfort${n}@example.org`,
    password,
    role: 'tech',
    informed: true,
  });
  const from = today();
  const to = new Date(Date.parse(from + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);

  // Compte créé pour une mission temporaire : il prend une place comme les autres.
  const a = await call('users', tech(1));
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const mission = await call('equipe/limit', { id: a.data.id, from, to });
  assert.equal(mission.status, 200, JSON.stringify(mission.data));
  assert.equal((await call('state')).data.plan.used, 2);
  assert.equal((await call('users', tech(2))).status, 200);

  // Formule pleine (3 places) : un nouveau renfort est refusé, même destiné à une mission.
  const refused = await call('users', tech(3));
  assert.equal(refused.status, 403);
  assert.match(refused.data.error || JSON.stringify(refused.data), /places de la formule Artisan/);

  // Lever la mission ne crée ni ne libère de place.
  assert.equal((await call('equipe/limit', { id: a.data.id, clear: true })).status, 200);
  let view = (await call('state')).data;
  assert.equal(view.plan.used, 3);
  assert.equal(view.plan.full, true);

  // Désactiver le renfort libère la place ; le réactiver quand c'est plein est refusé,
  // y compris après lui avoir posé une nouvelle période de mission.
  const renfort = view.users.find((u) => u.id === a.data.id);
  assert.equal((await call('users/' + renfort.id, { ...renfort, active: false }, 'PUT')).status, 200);
  assert.equal((await call('users', tech(3))).status, 200);
  view = (await call('state')).data;
  const inactive = view.users.find((u) => u.id === a.data.id);
  assert.equal(inactive.active, false);
  await call('equipe/limit', { id: inactive.id, from, to });
  const again = await call('users/' + inactive.id, { ...inactive, active: true }, 'PUT');
  assert.equal(again.status, 403, JSON.stringify(again.data));
  assert.equal((await call('state')).data.plan.used, 3);
});
