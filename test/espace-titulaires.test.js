// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { mutate } = require('../lib/business');
const sites = require('../lib/sites');
const espace = require('../lib/espace');

// Base telle qu’une version antérieure l’a laissée : un site passé d’un client à
// un autre sans marqueur formerOwner sur l’historique.
function setup(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  s.set('company', 'Entreprise fictive');
  const admin = { id: 'admin', role: 'admin', name: 'Direction', active: true };
  const tech = { id: 'tech', role: 'tech', name: 'Équipe', active: true };
  for (const actor of [admin, tech]) s.insert('users', actor, actor.id);
  const a = s.insert('customers', { name: 'Compte initial' });
  const b = s.insert('customers', { name: 'Nouveau compte' });
  const clientId = s.insert('clients', { customerId: a, name: 'Site test', address: 'Rue', city: 'Ville' });
  const create = (table, fields) =>
    s.atomic(() => mutate(s, admin, table, 'POST', null, { clientId, ...fields })).id;
  const job = (date, fields = {}) =>
    create('jobs', {
      userId: tech.id,
      date,
      time: '09:00',
      type: 'Maintenance',
      status: 'done',
      summary: 'Visite',
      ...fields,
    });
  const contract = (number, start, end) =>
    create('contracts', { number, start, end, amount: 100, paid: true, visits: 1 });
  const events = [];
  const open = () =>
    espace.service({
      database: s,
      signedIn: (req) => req.actor,
      security: { log: (actor, action, resource, id) => events.push({ actor: actor.id, action, id }) },
      demo: true,
    });
  async function call(route, path, body, token) {
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    req.actor = admin;
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json' };
    if (token) req.headers.authorization = 'Bearer ' + token;
    let data;
    await route(
      req,
      {
        setHeader() {},
        writeHead: (code) => assert.equal(code, 200),
        end: (v) => (data = Buffer.isBuffer(v) ? v : JSON.parse(v)),
      },
      '/api/espace/' + path,
    );
    return data;
  }
  async function portal(route) {
    const { token } = await call(route, 'issue', { clientId, previous: null, days: 2 });
    return (path = 'view', body = {}) => call(route, 'client/' + path, body, token);
  }
  return { s, a, b, clientId, job, contract, open, portal, events };
}

test('Anciens transferts : rattrapage unique de formerOwner, rapports et contrats masqués', async (t) => {
  const { s, b, clientId, job, contract, open, portal, events } = setup(t);
  s.db.exec('DROP TRIGGER site_owner_history');
  const ended = contract('ANCIEN-1', '2020-01-01', '2021-12-31');
  const running = contract('ANCIEN-2', '2021-01-01', '2099-12-31');
  const legacy = job('2020-06-01');
  // Rapport d’avant la fiche client : pas de nom figé, mais antérieur au transfert.
  s.db.prepare("UPDATE jobs SET data=json_remove(data,'$.snapshot.customerName') WHERE id=?").run(legacy);
  const first = job('2021-01-02', { contractId: ended });
  const last = job('2021-06-01');
  assert.equal(s.get('jobs', last).snapshot.customerName, 'Compte initial');
  // Changement de client tel que l’ancienne version le permettait.
  s.update('clients', clientId, { ...s.get('clients', clientId), customerId: b });
  const fresh = contract('NOUVEAU-1', '2022-01-01', '2099-12-31');
  const kept = job('2022-02-01', { contractId: fresh });
  s.db.prepare("UPDATE customers SET data=json_set(data,'$.name',' nouveau  COMPTE ') WHERE id=?").run(b);

  const route = open();
  for (const id of [legacy, first, last]) assert.ok(!sites.currentOwner(s.get('jobs', id)), id);
  assert.ok(sites.currentOwner(s.get('jobs', kept)), 'casse et espaces ne font pas un autre client');
  assert.ok(!sites.currentOwner(s.get('contracts', ended)));
  assert.equal(s.get('contracts', ended).billingName, 'Compte initial');
  // Contrat encore en cours : utilisable en interne, masqué dans l’espace client.
  assert.ok(sites.currentOwner(s.get('contracts', running)));
  assert.ok(events.some((e) => e.action === 'espace-rattrapage' && e.id === clientId));

  const view = await portal(route);
  const data = await view();
  assert.deepEqual(
    data.reports.map((r) => r.id),
    [kept],
  );
  assert.deepEqual(
    data.contracts.map((c) => c.number),
    ['NOUVEAU-1'],
  );
  assert.ok(!JSON.stringify(data).includes('Compte initial'));
  for (const id of [legacy, first, last]) await assert.rejects(view('pdf', { id }), { status: 404 });

  // Une seule fois : un renommage ultérieur du client ne masque plus rien.
  s.db.prepare("UPDATE customers SET data=json_set(data,'$.name','Autre raison sociale') WHERE id=?").run(b);
  open();
  assert.ok(sites.currentOwner(s.get('jobs', kept)));
  assert.equal(events.filter((e) => e.action === 'espace-rattrapage').length, 1);
});

test('Sans changement de client, le rattrapage ne marque rien', async (t) => {
  const { s, job, contract, open } = setup(t);
  const c = contract('C-1', '2020-01-01', '2020-12-31');
  const id = job('2020-03-01', { contractId: c });
  open();
  assert.ok(sites.currentOwner(s.get('jobs', id)));
  assert.ok(sites.currentOwner(s.get('contracts', c)));
  assert.equal(s.setting('migration.anciens_titulaires'), '1');
});
