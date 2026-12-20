// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const gestion = require('../lib/gestion');
const sites = require('../lib/sites');
const espace = require('../lib/espace');
const rapports = require('../lib/rapports');

function setup(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  s.set('company', 'Entreprise fictive');
  const admin = { id: 'admin', role: 'admin', name: 'Direction', active: true };
  const tech = { id: 'tech', role: 'tech', name: 'Équipe', active: true };
  for (const actor of [admin, tech]) s.insert('users', actor, actor.id);
  const a = s.insert('customers', { name: 'Compte initial' });
  const b = s.insert('customers', { name: 'Nouveau compte', email: 'nouveau@example.invalid' });
  const clientId = s.insert('clients', {
    customerId: a,
    name: 'Site test',
    address: 'Rue de test',
    city: 'Ville',
    email: 'ancien@example.invalid',
    phone: '0000',
    contact: 'Contact précédent',
    notes: 'Accès précédent',
    autoReport: true,
  });
  const site = () => s.get('clients', clientId);
  const transfer = (customerId, fields = {}) =>
    s.atomic(() => mutate(s, admin, 'clients', 'PUT', clientId, { ...site(), customerId, ...fields }));
  const create = (table, fields) =>
    s.atomic(() => mutate(s, admin, table, 'POST', null, { clientId, ...fields })).id;
  const job = (fields = {}) =>
    create('jobs', {
      userId: tech.id,
      date: '2021-01-02',
      time: '09:00',
      type: 'Installation',
      status: 'done',
      summary: 'Visite initiale',
      ...fields,
    });
  const contract = (fields = {}) =>
    create('contracts', {
      number: 'CONTRAT',
      start: '2020-01-01',
      end: '2021-12-31',
      amount: 120,
      paid: true,
      visits: 1,
      ...fields,
    });
  gestion.init(s);
  const quote = (number) =>
    gestion.action(s, admin, 'document', {
      clientId,
      kind: 'devis',
      description: 'Offre test',
      number,
      shared: true,
      amount: 20,
    }).id;
  const options = { database: s, signedIn: (req) => req.actor, security: { log() {} }, demo: true };
  const portal = espace.service(options);
  const reports = rapports.service(options);
  const call = async (path, body, token, actor = admin) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.actor = actor;
    req.method = body ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    if (token) req.headers.authorization = 'Bearer ' + token;
    let data;
    const route = path.startsWith('reports/') ? reports.route : portal;
    await route(
      req,
      {
        setHeader() {},
        writeHead(s) {
          assert.equal(s, 200);
        },
        end(v) {
          data = Buffer.isBuffer(v) ? v : JSON.parse(v);
        },
      },
      '/api/' + path,
    );
    return data;
  };
  const issue = async () => {
    const { token } = await call('espace/issue', { clientId, previous: null, days: 2 });
    return (path = 'view', body = {}) => call('espace/client/' + path, body, token);
  };
  return { s, admin, tech, a, b, clientId, site, transfer, create, job, contract, quote, call, issue };
}

test('Transfert avec historique existant, isolation du portail et des anciennes pièces commerciales', async (t) => {
  const { s, admin, clientId, site, transfer, job, contract, quote, issue, call, a, b } = setup(t);
  // Simuler une base avec données antérieures à la protection des transferts.
  s.db.exec('DROP TRIGGER site_owner_history; DROP TRIGGER gestion_owner_history;');
  const contractId = contract();
  const id = job({ contractId });
  const offer = quote('OFFRE-1');
  const accepted = quote('OFFRE-2');
  gestion.accept(s, clientId, accepted);
  const snapshot = s.get('jobs', id).snapshot;
  for (let i = 0; i < 2; i++) {
    sites.migrate(s.db);
    gestion.init(s);
  }
  const old = await issue();
  await old('sav', { subject: 'Dépannage', detail: 'Ancienne demande' });
  const before = await old();
  assert.equal(before.reports.length, 1);
  assert.equal(before.contracts.length, 1);
  assert.equal(before.tickets.length, 1);
  assert.equal(before.documents.length, 2);
  const stamp = before.documents.find((d) => d.id === offer).stamp;
  transfer(b);
  await assert.rejects(old(), { status: 403 });
  for (const field of ['email', 'phone', 'notes', 'contact']) assert.equal(site()[field], '');
  assert.equal(site().autoReport, false);
  assert.equal((await call('espace/status', { clientId })).recipient, 'nouveau@example.invalid');
  const portal = await issue();
  const after = await portal();
  for (const key of ['reports', 'visits', 'contracts', 'tickets', 'documents'])
    assert.deepEqual(after[key], []);
  await assert.rejects(portal('pdf', { id }), { status: 404 });
  await assert.rejects(portal('accept', { id: offer, stamp, consent: true }), { status: 404 });
  assert.throws(() => gestion.accept(s, clientId, offer), { status: 404 });
  assert.throws(() => gestion.action(s, admin, 'share', { id: offer, shared: true }), { status: 404 });
  const previous = gestion.snapshot(s).docs;
  assert.equal(previous.length, 2);
  assert.ok(previous.every((d) => !d.shared && !sites.currentOwner(d)));
  assert.equal(s.get('contracts', contractId).billingName, 'Compte initial');
  assert.throws(() => job({ contractId }), { status: 400 });
  assert.deepEqual(s.get('jobs', id).snapshot, snapshot);
  assert.ok(!sites.currentOwner(s.get('jobs', id)));
  const next = quote('OFFRE-3');
  const current = job({ summary: 'Nouvelle intervention' });
  assert.deepEqual(
    (await portal()).documents.map((d) => d.id),
    [next],
  );
  assert.deepEqual(
    (await portal()).reports.map((j) => j.id),
    [current],
  );
  transfer(a);
  await assert.rejects(portal(), { status: 403 });
  const reopened = await issue();
  assert.deepEqual((await reopened()).reports, []);
  assert.deepEqual((await reopened()).documents, []);
  assert.equal(s.get('contracts', contractId).billingName, 'Compte initial');
});

test('Le rapport demeure téléchargeable par la direction mais ne peut plus être envoyé ni lu par un technicien', async (t) => {
  const { s, clientId, tech, admin, job, transfer, call, b } = setup(t);
  const id = job();
  const path = 'reports/' + id + '/';
  assert.ok(state(s, tech, false).jobs.some((j) => j.id === id));
  transfer(b, { email: 'nouveau@example.invalid' });
  assert.equal(s.get('clients', clientId).email, 'nouveau@example.invalid');
  assert.ok(state(s, admin, false).jobs.some((j) => j.id === id));
  assert.ok(!state(s, tech, false).jobs.some((j) => j.id === id));
  const info = await call(path + 'info');
  assert.ok(info.archived && !info.enabled && !info.recipient);
  assert.equal((await call(path + 'pdf')).subarray(0, 5).toString(), '%PDF-');
  await assert.rejects(call(path + 'pdf', null, null, tech), { status: 403 });
  for (const recipient of ['ancien@example.invalid', 'nouveau@example.invalid'])
    await assert.rejects(
      call(path + 'send', { recipient, confirm: true }),
      (e) => e.status === 409 && e.message.includes('titulaires'),
    );
});

test('Transfert refusé pendant une visite ou un contrat, sans révoquer un accès encore valable', async (t) => {
  const { s, tech, site, b, job, contract, transfer, issue } = setup(t);
  const old = await issue();
  const id = job({ status: 'planned', summary: '', date: '2099-01-01' });
  assert.throws(() => transfer(b), { status: 409 });
  assert.ok(sites.currentOwner(s.get('jobs', id)));
  assert.equal((await old()).visits.length, 1);
  s.remove('jobs', id);
  const contractId = contract({ end: '2099-01-01' });
  assert.throws(() => transfer(b), { status: 409 });
  assert.ok(sites.currentOwner(s.get('contracts', contractId)));
  assert.throws(() => sites.draft(s, { ...site(), customerId: b }, site(), tech), { status: 403 });
  assert.equal((await old()).contracts.length, 1);
});
