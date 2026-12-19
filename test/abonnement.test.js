// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createServer } = require('../server');
const abonnement = require('../lib/abonnement');

const key = 'a'.repeat(64);
const env = {
  TERRAIN_HOSTED: '1',
  TERRAIN_LEGAL_URL: 'https://example.org/mentions',
  TERRAIN_DPA_URL: 'https://example.org/contrat',
  TERRAIN_PLAN: 'solo',
  TERRAIN_SLUG: 'demo-fictive',
  TERRAIN_DIRECTORY_KEY: key,
  TERRAIN_PORTAIL_URL: 'https://portail.example.org',
};

test('abonnement : jeton dérivé de la clé de l’espace, aucun secret de paiement côté Terrain', () => {
  assert.equal(abonnement.create({ ...env, TERRAIN_PORTAIL_URL: '' }), null);
  assert.equal(abonnement.create({ ...env, TERRAIN_HOSTED: '0' }), null);
  assert.throws(() => abonnement.create({ ...env, TERRAIN_PORTAIL_URL: 'http://portail.example.org' }));
  const expected = crypto.createHmac('sha256', key).update('terrain-portail-v1|demo-fictive').digest('hex');
  assert.equal(abonnement.create(env).token, expected);
});

test('abonnement : réservé au responsable, baisse impossible refusée avant le portail, nombre seul transmis', async (t) => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://portail.example.org/')) return realFetch(url, options);
    const body = JSON.parse(options.body);
    calls.push({ url: String(url), body });
    const reply = String(url).endsWith('/etat')
      ? { ok: true, vente: 'test', grille: {}, place_ht: 9, abonnement: null }
      : { ok: true, url: 'https://checkout.example.org/session' };
    return new Response(JSON.stringify(reply), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  t.after(() => (globalThis.fetch = realFetch));
  const server = createServer({ filename: ':memory:', hostingEnv: { ...env, TERRAIN_PLAN: 'artisan' } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  const call = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const headers = { origin, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const res = await realFetch(origin + '/api/' + path, { method, headers, body: JSON.stringify(body) });
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data: await res.json() };
  };
  assert.equal((await call('abonnement')).status, 401);
  const password = randomUUID();
  assert.equal(
    (
      await call('setup', {
        company: 'Entreprise fictive',
        name: 'Patron',
        email: 'patron@example.org',
        password,
      })
    ).status,
    200,
  );
  assert.equal((await call('state')).data.billing, true);
  const etat = await call('abonnement');
  assert.equal(etat.status, 200, JSON.stringify(etat.data));
  assert.equal(calls[0].body.espace, 'demo-fictive');
  assert.match(calls[0].body.jeton, /^[0-9a-f]{64}$/);

  // 1 actif : passer en artisan + 1 place ouvre la page de paiement ; seul le nombre d'actifs part.
  const pay = await call('abonnement/paiement', { formule: 'artisan', places: 1 });
  assert.equal(pay.status, 200, JSON.stringify(pay.data));
  assert.equal(pay.data.url, 'https://checkout.example.org/session');
  const sent = calls.at(-1).body;
  assert.deepEqual(Object.keys(sent).sort(), [
    'actifs',
    'duree',
    'espace',
    'formule',
    'jeton',
    'langue',
    'places',
  ]);
  assert.equal(sent.actifs, 1);
  assert.equal(sent.duree, 'mois');
  // Durée d'engagement : 1 an ou 2 ans transmis au portail, toute autre valeur refusée par Terrain.
  assert.equal(
    (await call('abonnement/paiement', { formule: 'artisan', places: 1, duree: '2ans' })).status,
    200,
  );
  assert.equal(calls.at(-1).body.duree, '2ans');
  assert.equal(
    (await call('abonnement/paiement', { formule: 'artisan', places: 1, duree: '5ans' })).status,
    400,
  );
  assert.equal((await call('abonnement/paiement', { formule: 'gratuit', places: 0 })).status, 400);
  assert.equal((await call('abonnement/paiement', { formule: 'solo', places: 51 })).status, 400);
  assert.equal((await call('abonnement/inconnu', {})).status, 404);
  // 3 actifs : revenir en solo sans place est refusé par Terrain, sans appeler le portail.
  for (const n of [1, 2])
    assert.equal(
      (
        await call('users', {
          name: 'Technicien ' + n,
          email: `tech${n}@example.org`,
          password,
          role: 'tech',
          informed: true,
        })
      ).status,
      200,
    );
  const before = calls.length;
  const down = await call('abonnement/paiement', { formule: 'solo', places: 0 });
  assert.equal(down.status, 409);
  assert.match(down.data.error, /3 utilisateurs actifs pour 1 places/);
  assert.equal(calls.length, before);
});

test('abonnement : version sans portail configuré, pas de route', async (t) => {
  const server = createServer({
    filename: ':memory:',
    hostingEnv: { ...env, TERRAIN_PORTAIL_URL: undefined },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const view = await (await fetch(origin + '/api/state')).json();
  assert.ok(!view.billing);
  assert.equal((await fetch(origin + '/api/abonnement')).status, 404);
});

test('abonnement : pendant un paiement, aucun compte n’est activé au-delà de la formule demandée', async (t) => {
  let fail = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://portail.example.org/')) return realFetch(url, options);
    assert.equal(options.redirect, 'error');
    const reply = fail
      ? { ok: false, erreur: 'paiement_en_cours' }
      : { ok: true, url: 'https://checkout.example.org/session' };
    return new Response(JSON.stringify(reply), {
      status: fail ? 409 : 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  t.after(() => (globalThis.fetch = realFetch));
  const password = randomUUID();
  async function space() {
    const server = createServer({ filename: ':memory:', hostingEnv: { ...env, TERRAIN_PLAN: 'equipe' } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const origin = 'http://127.0.0.1:' + server.address().port;
    let cookie;
    const call = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
      const headers = { origin, 'content-type': 'application/json' };
      if (cookie) headers.cookie = cookie;
      const res = await realFetch(origin + '/api/' + path, { method, headers, body: JSON.stringify(body) });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      return { status: res.status, data: await res.json() };
    };
    await call('setup', {
      company: 'Entreprise fictive',
      name: 'Patron',
      email: 'patron@example.org',
      password,
    });
    const tech = (n) => ({
      name: 'Technicien ' + n,
      email: `tech${n}@example.org`,
      password,
      role: 'tech',
      informed: true,
    });
    assert.equal((await call('users', tech(1))).status, 200);
    const account = async () => (await call('state')).data.users.find((u) => u.role === 'tech');
    const put = async (changes) => {
      const current = await account();
      return call('users/' + current.id, { ...current, ...changes }, 'PUT');
    };
    assert.equal((await put({ active: false })).status, 200);
    return { call, tech, put };
  }

  // Formule Équipe (6 places), 1 compte actif : la page de paiement d’une formule Solo est ouverte.
  const a = await space();
  assert.equal((await a.call('abonnement/paiement', { formule: 'solo', places: 0 })).status, 200);
  // Réactiver ou créer un compte pendant le paiement dépasserait la formule payée : refusé.
  const back = await a.put({ active: true });
  assert.equal(back.status, 403, JSON.stringify(back.data));
  assert.match(back.data.error, /paiement/);
  assert.equal((await a.call('users', a.tech(2))).status, 403);
  assert.equal((await a.call('state')).data.plan.used, 1);
  // Modifier un compte sans l’activer reste possible.
  assert.equal((await a.put({ name: 'Renommé' })).status, 200);
  // Une demande plus large ensuite ne lève pas la retenue de la première.
  assert.equal((await a.call('abonnement/paiement', { formule: 'entreprise', places: 0 })).status, 200);
  assert.equal((await a.call('users', a.tech(2))).status, 403);

  // Demande refusée par le portail : aucune place n’est retenue, le message du portail est affiché.
  const b = await space();
  fail = true;
  const refused = await b.call('abonnement/paiement', { formule: 'solo', places: 0 });
  assert.equal(refused.status, 409);
  assert.match(refused.data.error, /paiement vient d’être validé/);
  assert.equal((await b.put({ active: true })).status, 200);
});
