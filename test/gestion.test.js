// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { mutate } = require('../lib/business');
const { init, action, published, accept, snapshot, service } = require('../lib/gestion');
function setup(t) {
  const s = store(':memory:', require('../seed'));
  t.after(() => s.db.close());
  init(s);
  const actor = s.get('users', 'u0'),
    clientId = s.list('clients')[0].id;
  const other = s.list('clients')[1].id;
  const c = {
    clientId,
    number: 'T-DEMO',
    amount: 975,
    start: '2090-01-01',
    end: '2090-12-31',
    visits: 2,
    paid: false,
    automatic: true,
    hourlyRate: 65,
  };
  const { id } = s.atomic(() => mutate(s, actor, 'contracts', 'POST', null, c));
  const doc = {
    clientId,
    contractId: id,
    version: 1,
    kind: 'renouvellement',
    number: 'T-DEMO-R',
    start: '2091-01-01',
    end: '2091-12-31',
    description: 'Couverture annuelle',
    amount: 989,
    shared: true,
  };
  const send = (verb, b) => s.atomic(() => action(s, actor, verb, b));
  return { s, actor, clientId, other, doc, send };
}
test('Offre acceptée par le bon site puis renouvellement validé sans affectation ni doublon', (t) => {
  const { s, clientId, other, doc, send } = setup(t);
  const { id } = send('document', doc);
  assert.equal(published(s, other).length, 0);
  assert.equal(published(s, clientId)[0].amount, 989);
  assert.throws(() => accept(s, other, id), { status: 403 });
  assert.throws(() => send('renew', { id }), { status: 409 });
  accept(s, clientId, id);
  assert.throws(() => accept(s, clientId, id), { status: 409 });
  const result = send('renew', { id });
  assert.equal(result.scheduled.length, 2);
  for (const j of result.scheduled) {
    assert.equal(s.get('jobs', j).userId, null);
    assert.equal(s.get('jobs', j).hourlyRate, 65);
  }
  assert.throws(() => send('renew', { id }), { status: 409 });
  assert.throws(() => send('document', { ...doc, number: 'Autre' }), { status: 409 });
});
test('Partage explicite, justificatif interne et effacement des devis à l’archivage', (t) => {
  const { s, clientId, doc, send } = setup(t);
  const { id } = send('document', { ...doc, kind: 'devis', shared: false });
  assert.deepEqual(published(s, clientId), []);
  assert.throws(() => accept(s, clientId, id), { status: 403 });
  send('agreement', { id, proof: 'Dossier interne' });
  send('share', { id, shared: true });
  assert.ok(!JSON.stringify(published(s, clientId)).includes('interne'));
  s.update('clients', clientId, { ...s.get('clients', clientId), archivedOn: '2090-01-01' });
  assert.equal(snapshot(s).docs.length, 0);
});
test('Marge incomplète signalée, coût horaire, pièces et distance sans double facturation', (t) => {
  const { s, doc, send } = setup(t);
  const j = s.list('jobs').find((x) => x.contractId === doc.contractId);
  s.update('jobs', j.id, { ...j, status: 'done', timer: { elapsedMs: 1800000, amountCents: 3250 } });
  const view = () => snapshot(s).contracts.find((x) => x.id === doc.contractId);
  assert.equal(view().margin, null);
  const data = { id: j.id, minutes: 30, drive: 30, km: 55, perKm: 0.6, hour: 50, parts: 35 };
  send('cost', data);
  assert.equal(view().margin, 97500 - 11800);
  send('cost', { ...data, extra: true });
  assert.equal(view().margin, 97500 - 11800 + 3250);
  assert.throws(() => send('cost', { ...data, minutes: -1 }), { status: 400 });
});
test('Gestion réservée au responsable et relance limitée sur un relais fictif', async (t) => {
  const { s, actor, clientId, doc } = setup(t);
  let who = s.get('users', 'u1'),
    sent = 0;
  const site = s.get('clients', clientId);
  s.update('clients', clientId, { ...site, email: 'exemple@example.test' });
  const route = service({
    database: s,
    signedIn: () => who,
    security: { log() {} },
    mail: {
      from: 'bureau@example.test',
      transport: {
        async sendMail() {
          sent++;
          return { accepted: ['exemple@example.test'] };
        },
      },
    },
  });
  const post = () =>
    route(
      Object.assign(
        Readable.from([
          Buffer.from(JSON.stringify({ id: doc.contractId, version: 1, confirm: 'exemple@example.test' })),
        ]),
        { method: 'POST', headers: { 'content-type': 'application/json' } },
      ),
      { writeHead() {}, end() {} },
      '/api/gestion/remind',
    );
  await assert.rejects(post(), { status: 403 });
  who = actor;
  await post();
  await assert.rejects(post(), { status: 409 });
  assert.equal(sent, 1);
});
test('Relance de règlement adressée au client qui paie, le courriel du site en repli', async (t) => {
  const { s, actor, clientId, doc } = setup(t);
  const site = s.get('clients', clientId);
  s.update('clients', clientId, { ...site, email: 'occupant@example.test' });
  const account = s.get('customers', site.customerId);
  const recipients = [];
  const route = service({
    database: s,
    signedIn: () => actor,
    security: { log() {} },
    mail: {
      from: 'bureau@example.test',
      transport: {
        async sendMail(message) {
          recipients.push(message.to[0].address);
          return { accepted: [message.to[0].address] };
        },
      },
    },
  });
  const post = (confirm) =>
    route(
      Object.assign(
        Readable.from([Buffer.from(JSON.stringify({ id: doc.contractId, version: 1, confirm }))]),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        },
      ),
      { writeHead() {}, end() {} },
      '/api/gestion/remind',
    );
  const shown = () => snapshot(s).contracts.find((c) => c.id === doc.contractId).recipient;
  assert.equal(shown(), 'occupant@example.test');
  s.update('customers', account.id, { ...account, email: 'payeur@example.test' });
  assert.equal(shown(), 'payeur@example.test');
  await assert.rejects(post('occupant@example.test'), { status: 409 });
  await post('payeur@example.test');
  assert.deepEqual(recipients, ['payeur@example.test']);
});
