// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { service } = require('../lib/importation');

function fixture(t) {
  const s = store(':memory:', () => ({
    company: 'Test',
    users: [
      { id: 'u0', role: 'admin' },
      { id: 'u1', role: 'tech' },
      { id: 'u2', role: 'admin' },
    ],
  }));
  t.after(() => s.db.close());
  const events = [];
  let now = Date.now();
  const route = service({
    database: s,
    signedIn: (req) => s.get('users', req.user),
    security: { log: (actor, action, table, id) => events.push({ actor: actor.id, action, table, id }) },
    clock: () => now,
  });
  const call = async (path, b, user = 'u0') => {
    const req = Readable.from([Buffer.from(JSON.stringify(b))]);
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json' };
    req.user = user;
    let result;
    await route(
      req,
      { writeHead: (code) => assert.equal(code, 200), end: (data) => (result = JSON.parse(data)) },
      '/api/importation/' + path,
    );
    return result;
  };
  const preview = async (source, mode = 'sites', fields = {}) => {
    const body = { source, mode };
    const info = await call('inspect', body);
    return call('preview', { ...body, mapping: info.mapping, ...fields });
  };
  const apply = (token, options = {}) => call('apply', { token, confirm: true, ...options });
  return { s, events, call, preview, apply, advance: () => (now += 600001) };
}
const sample =
  'Client;Site;Adresse;Code postal;Ville;Téléphone;Courriel;Maintenance (minutes);Installation (minutes);Notes\r\n';
test('CSV UTF-8, BOM, guillemets, retours de ligne, plusieurs sites et aucune action avant confirmation', async (t) => {
  const { s, preview, apply, events } = fixture(t);
  const source =
    '\uFEFF' +
    sample +
    'Société test;"Local ; A";1 rue Test;01234;Commune;0123456789;site@example.invalid;45;120;"Une ""ligne""\r\npuis deux"\r\nSociété test;Local B;2 rue Test;01234;Commune;+33 1 00 00 00 00;;30;90;';
  const p = await preview(source);
  assert.deepEqual(p.stats, { customers: 1, sites: 2, linked: 0, invalid: 0, duplicates: 0 });
  assert.equal(p.lines[1].line, 4);
  assert.equal(s.list('customers').length, 0);
  await assert.rejects(apply(p.token, { confirm: false }), { status: 400 });
  await apply(p.token);
  const [a, b] = s.list('clients');
  assert.equal(a.customerId, b.customerId);
  assert.equal(a.zip, '01234');
  assert.equal(a.name, 'Local ; A');
  assert.equal(a.notes, 'Une "ligne"\npuis deux');
  assert.equal(a.maintenanceMinutes, 45);
  assert.equal(b.installationMinutes, 90);
  assert.equal(a.autoReport, false);
  assert.equal(a.geoSource, undefined);
  assert.equal(events.length, 3);
  assert.ok(events.every((e) => e.action === 'importation' && e.actor === 'u0'));
  await assert.rejects(apply(p.token), { status: 409 });
});
test('Collage tabulé, client existant, doublons normalisés et ajout explicite sans écrasement', async (t) => {
  const { s, preview, apply } = fixture(t);
  const customerId = s.insert('customers', { name: 'Société test', phone: '000' });
  const site = s.insert('clients', { customerId, name: 'Site A', address: '1 rue test', city: 'Commune' });
  const before = s.get('clients', site);
  const source =
    'Client\tSite\tAdresse\tVille\nSOCIETE TEST\tLocal A\t1 RUE-TEST\tCommune\nSociété test\tLocal B\t2 rue test\tCommune\nSociété test\tAutre\t2 rue test\tCommune';
  const p = await preview(source);
  assert.deepEqual(p.stats, { customers: 0, sites: 1, linked: 1, invalid: 0, duplicates: 2 });
  await assert.rejects(apply(p.token), { status: 400 });
  await assert.rejects(apply(p.token, { skip: true }), { status: 400 });
  await apply(p.token, { skip: true, attach: true });
  assert.equal(s.list('customers').length, 1);
  assert.ok(s.list('clients').every((c) => c.customerId === customerId));
  assert.deepEqual(s.get('clients', site), before);
  assert.equal((await preview(source)).token, undefined);
});
test('Clients seuls, correspondance manuelle, colonnes ignorées et doublons', async (t) => {
  const { s, preview, apply } = fixture(t);
  const source =
    'Libellé,Contact,E-mail,Ignorer\r\n"Activité, test",Accueil,contact@example.invalid,INTERNE\r\n"Activité, test",Accueil,contact@example.invalid,INTERNE';
  const p = await preview(source, 'customers', {
    mapping: ['customerName', 'customerContact', 'customerEmail', ''],
  });
  assert.equal(p.stats.duplicates, 1);
  await apply(p.token, { skip: true });
  const [entry] = s.list('customers');
  assert.equal(entry.name, 'Activité, test');
  assert.equal(entry.contact, 'Accueil');
  assert.equal(entry.email, 'contact@example.invalid');
  assert.ok(!JSON.stringify(entry).includes('INTERNE'));
  assert.equal(s.list('clients').length, 0);
});
test('Les erreurs de format ou de correspondance et les colonnes inattendues sont refusées', async (t) => {
  const { preview, call } = fixture(t);
  for (const source of [
    '',
    'Nom;Site\n"inachevé',
    'Nom;Site\nvaleur"incorrecte;test',
    'Nom;Site\na\u0000;b',
    'Nom;Site\n' + 'a;b\n'.repeat(501),
  ])
    await assert.rejects(call('inspect', { mode: 'sites', source }), { status: 400 });
  for (const mapping of [
    ['customerName', 'address', 'address'],
    ['customerName', 'address', 'autoReport'],
    ['customerName', 'address', ''],
  ])
    await assert.rejects(preview('a;b;c\nx;y;z', 'sites', { mapping }), { status: 400 });
  const p = await preview(
    'Client;Adresse;Ville;Courriel;Maintenance\nTest;Adresse;Ville;incorrect;30\nTest;Adresse;Ville;;0\nTest;Adresse;Ville;;45.3\n=FORMULE;Adresse;Ville;;50\nTest;Adresse;Ville;',
  );
  assert.equal(p.stats.invalid, 5);
  assert.equal(p.token, undefined);
});
test('Les homonymes et les coordonnées contradictoires sont signalés', async (t) => {
  const { s, preview } = fixture(t);
  const a = s.insert('customers', { name: 'Test', email: 'test@example.invalid' });
  s.insert('customers', { name: 'Test' });
  const ambiguous = await preview('Client;Adresse;Ville\nTest;Adresse;Ville');
  assert.equal(ambiguous.stats.invalid, 1);
  const p = await preview(
    `Client;Adresse;Ville;Identifiant client Terrain;Courriel client\nTest;Adresse;Ville;${a};test@example.invalid\nTest;Autre;Ville;${a};autre@example.invalid`,
  );
  assert.equal(p.stats.linked, 1);
  assert.equal(p.stats.invalid, 1);
});
test('Accès responsable, jeton lié au compte et rejet des aperçus périmés', async (t) => {
  const { s, call, preview, apply, advance } = fixture(t);
  const source = 'Client;Adresse;Ville\nTest;Adresse;Ville';
  for (const key of ['inspect', 'preview', 'apply'])
    await assert.rejects(call(key, { source }, 'u1'), { status: 403 });
  const a = await preview(source);
  await assert.rejects(call('apply', { token: a.token, confirm: true }, 'u2'), { status: 409 });
  advance();
  await assert.rejects(apply(a.token), { status: 409 });
  const b = await preview(source);
  s.insert('customers', { name: 'Autre' });
  await assert.rejects(apply(b.token), { status: 409 });
  assert.equal(s.list('clients').length, 0);
});
test('Une erreur SQL annule clients et sites du lot', async (t) => {
  const { s, preview, apply } = fixture(t);
  const p = await preview('Client;Adresse;Ville\nTest;Adresse;Ville\nAutre;Adresse 2;Ville');
  s.db.exec(
    "CREATE TRIGGER refus BEFORE INSERT ON clients WHEN (SELECT count(*) FROM clients)>0 BEGIN SELECT RAISE(ABORT,'Arrêt test'); END",
  );
  await assert.rejects(apply(p.token), /Arrêt test/);
  assert.equal(s.list('customers').length, 0);
  assert.equal(s.list('clients').length, 0);
});
