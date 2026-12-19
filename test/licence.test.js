// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, randomUUID } = require('node:crypto');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const { createServer } = require('../server');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const licenceModule = require('../lib/licence');
const { service } = licenceModule;
const { localDay, plus } = require('../lib/conservation');
function signer(company = 'Atelier') {
  const pair = generateKeyPairSync('ed25519');
  return {
    key: pair.publicKey,
    file: (changes = {}) => {
      const payload = Buffer.from(
        JSON.stringify({
          version: 2,
          id: randomUUID(),
          company,
          options: ['cartographie_europe'],
          expires: '2030-07-31',
          ...changes,
        }),
      ).toString('base64url');
      return {
        payload,
        signature: sign(null, Buffer.from(payload, 'ascii'), pair.privateKey).toString('base64url'),
      };
    },
  };
}
function start(t, licencePublicKey) {
  const database = store(':memory:');
  const admin = { id: 'a', name: 'Administration', role: 'admin', active: true };
  database.insert('users', admin, admin.id);
  database.set('company', 'Atelier');
  const issuer = signer();
  let time = '2030-06-01';
  const actions = [];
  const licence = service({
    database,
    security: { log: (...args) => actions.push(args) },
    licencePublicKey: licencePublicKey ?? issuer.key,
    clock: () => new Date(time + 'T12:00:00'),
  });
  database.licence = licence;
  t.after(() => {
    licence.stop();
    database.db.close();
  });
  const activate = (file) => licence.change(admin, 'import', file);
  const seat = (record = {}, id) =>
    database.atomic(() =>
      mutate(database, admin, 'users', id ? 'PUT' : 'POST', id, {
        name: 'Technicien',
        active: true,
        email: randomUUID() + '@example.org',
        ...record,
      }),
    ).id;
  return { database, admin, licence, issuer, activate, setDay: (day) => (time = day), seat, actions };
}
const pem = ({ key }) => key.export({ type: 'spki', format: 'pem' });
function externalKey(t, issuer) {
  const folder = mkdtempSync(join(tmpdir(), 'terrain-verification-'));
  const previous = process.env.TERRAIN_PRO_PUBLIC_KEY_FILE;
  t.after(() => {
    if (previous === undefined) delete process.env.TERRAIN_PRO_PUBLIC_KEY_FILE;
    else process.env.TERRAIN_PRO_PUBLIC_KEY_FILE = previous;
    rmSync(folder, { recursive: true, force: true });
  });
  const file = join(folder, 'verification.pem');
  writeFileSync(file, pem(issuer));
  process.env.TERRAIN_PRO_PUBLIC_KEY_FILE = file;
}
test('seules les clés publiques Ed25519 sont admises, le format et la société sont vérifiés', (t) => {
  const { activate, issuer, licence } = start(t);
  const valid = issuer.file();
  activate(valid);
  assert(licence.has('cartographie_europe'));
  assert.throws(() => activate(signer().file()), /Signature/);
  assert.throws(() => activate(issuer.file({ company: 'Autre' })), /entreprise/);
  assert.throws(() => activate({ ...valid, key: 'refus' }));
  const invalid = start(t, [
    '',
    'invalide',
    generateKeyPairSync('ed25519').privateKey,
    generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey,
  ]);
  assert.equal(invalid.licence.info().keyReady, false);
  assert.throws(() => invalid.activate(valid), { status: 409 });
  for (const bad of [
    { version: 1 },
    { options: ['techniciens_illimites'] },
    { options: ['envoi_auto'] },
    { expires: '2030-02-31' },
    { options: ['inconnue'] },
    { options: ['cartographie_europe', 'cartographie_europe'] },
    { technicians: 0 },
    { technicians: 4.5 },
    { machine: 'refus' },
  ])
    assert.throws(() => activate(issuer.file(bad)));
});
test('rotation des clés de l’éditeur sans interruption et refus d’une clé inconnue proposée par l’environnement', (t) => {
  const first = signer(),
    next = signer(),
    unknown = signer();
  externalKey(t, unknown);
  const { database, licence, activate } = start(t, [pem(first), pem(next)]);
  activate(first.file({ id: 'ancien' }));
  assert.equal(licence.info().id, 'ancien');
  activate(next.file({ id: 'nouveau' }));
  assert.equal(licence.info().id, 'nouveau');
  assert.throws(() => activate(unknown.file()), /Signature/);
  assert.equal(licence.info().id, 'nouveau');
  const afterRotation = service({
    database,
    licencePublicKey: pem(next),
    clock: () => new Date('2030-07-01T12:00:00'),
  });
  try {
    assert.equal(afterRotation.info().id, 'nouveau');
    activate(first.file());
    assert.equal(afterRotation.info().state, 'invalid');
  } finally {
    afterRotation.stop();
  }
});
test('refus des signatures falsifiées ou expirées sans écraser une licence valide', (t) => {
  const { licence, issuer, activate } = start(t);
  const valid = issuer.file();
  activate(valid);
  const initial = licence.info();
  assert.equal(initial.state, 'active');
  assert.equal(initial.warning, false);
  const forged = { ...valid, payload: issuer.file({ technicians: 50 }).payload };
  assert.throws(() => activate(forged), /Signature/);
  assert.throws(() => activate(issuer.file({ expires: '2030-05-31' })), /expirée/);
  assert.throws(() => licence.change({ role: 'tech' }, 'remove', {}), { status: 403 });
  assert.deepEqual(licence.info(), initial);
});
test('préavis à 30 jours, dernier jour inclus, retour libre et retrait après 90 jours révolus', (t) => {
  const { licence, issuer, activate, setDay, actions } = start(t);
  activate(issuer.file());
  setDay('2030-06-30');
  assert(!licence.info().warning);
  setDay('2030-07-01');
  assert(licence.info().warning);
  setDay('2030-07-31');
  assert(licence.has('cartographie_europe'));
  setDay('2030-08-01');
  assert(!licence.has('cartographie_europe'));
  assert.equal(licence.info().state, 'expired');

  setDay('2030-10-29');
  licence.sweep();
  assert(licence.installed());
  setDay('2030-10-30');
  licence.sweep();
  assert(!licence.installed());
  assert.equal(actions.at(-1)[1], 'licence-expired');
});
test('création et réactivation de techniciens sans plafond, même sans licence', (t) => {
  const { database, admin, licence, issuer, activate, seat } = start(t);
  const existing = seat();
  for (let n = 0; n < 6; n++) seat();
  assert.throws(() => seat({ role: 'admin' }), { status: 403 });
  const dormant = seat({ active: false });
  seat({}, dormant);
  activate(issuer.file());
  seat();
  licence.change(admin, 'remove', {});
  seat();
  assert.equal(licence.info().active, 10);
  assert.equal(state(database, admin, false).users.filter((u) => u.active).length, 11);
  seat({ name: 'Changement de nom' }, existing);
  assert.equal(database.get('users', existing).name, 'Changement de nom');
});
async function setupServer(t, options = {}) {
  const server = createServer({
    filename: ':memory:',
    ...options,
    mailTransport: {
      simulated: true,
      from: 'test@example.org',
      transport: {
        sendMail() {
          throw Error('Pas de remise dans cet essai');
        },
      },
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  async function api(route, body, status = 200) {
    const headers = { origin: base, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const r = await fetch(base + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
    });
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    const value = await r.json();
    assert.equal(r.status, status, value.error);
    return value;
  }
  assert.equal((await api('state')).licence, undefined);
  await api('licence/import', {}, 401);
  await api('setup', {
    company: 'Atelier',
    name: 'Direction',
    password: randomUUID(),
    email: 'admin@example.org',
  });
  return api;
}
test('aucune confiance dans la clé proposée par un fichier externe, même pour une licence déjà enregistrée', async (t) => {
  const outsider = signer();
  externalKey(t, outsider);
  const file = outsider.file({
    options: ['cartographie_europe'],
    expires: plus(localDay(), 1),
  });
  const api = await setupServer(t, { licencePublicKey: outsider.key });
  const initial = await api('state');
  // La version en attente de la clé de l’éditeur ne peut valider aucune licence.
  assert.equal(initial.licence.keyReady, false);
  await api('licence/import', file, 409);
  const current = await api('state');

  assert.equal(current.automaticReports, true);
  const { database, activate } = start(t, outsider.key);
  activate(outsider.file({ options: ['cartographie_europe'] }));
  const production = service({ database, clock: () => new Date('2030-07-01T12:00:00') });
  try {
    assert.equal(production.info().state, 'missing_key');
    assert.equal(production.has('cartographie_europe'), false);

    assert(production.installed());
  } finally {
    production.stop();
  }
});
test('import par le responsable et envoi automatique indépendant des services de cartographie', async (t) => {
  const issuer = signer();
  t.mock.method(licenceModule, 'service', (options) => service({ ...options, licencePublicKey: issuer.key }));
  const api = await setupServer(t);
  const expires = plus(localDay(), 1);
  assert.equal((await api('state')).automaticReports, true);
  await api('licence/import', issuer.file({ options: [], expires }));
  assert.equal((await api('state')).automaticReports, true);
  await api('licence/import', issuer.file({ expires }));
  const active = await api('state');
  assert.equal(active.automaticReports, true);
  assert(!JSON.stringify(active).includes('"signature":'));
  await api('licence/remove', {});
  assert.equal((await api('state')).automaticReports, true);
  const worker = { name: 'Équipe', password: randomUUID(), email: 'equipe@example.org', informed: true };
  await api('users', worker);
  await api('logout', {});
  await api('login', worker);
  assert.equal((await api('state')).licence, undefined);
  await api('licence/import', issuer.file({ expires }), 403);
});
