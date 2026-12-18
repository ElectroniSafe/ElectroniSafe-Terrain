// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { store } = require('../lib/store');
const reports = require('../lib/rapports');
const { service } = require('../lib/envoi-auto');

// Le transport est injecté en mémoire. Aucun accès réseau, même si le poste
// qui lance les tests a déjà un relais configuré.
function fixture(t) {
  const site = {
    id: 's',
    name: 'Site',
    city: 'Ville',
    address: 'Rue',
    email: 'site@example.org',
    autoReport: true,
  };
  const user = { id: 'a', name: 'Test', role: 'admin' };
  const database = store(':memory:', () => ({ company: 'Essai', users: [user], clients: [site] }));
  database.allowAutomatic = () => true;
  const log = [];
  const sent = [];
  const security = { log: (actor, action, resource, id) => log.push([actor.id, action, resource, id]) };
  const transport = {
    async sendMail(item) {
      sent.push(item);
      return { accepted: item.to };
    },
  };
  const sender = reports.service({
    database,
    security,
    mailTransport: { from: 'test@example.org', simulated: true, transport },
  });
  let queue;
  function start() {
    queue = service({ database, reports: sender, security });
    return queue;
  }
  t.after(async () => {
    await queue?.stop();
    database.db.close();
  });
  function add(id, automatic = true) {
    const job = {
      id,
      clientId: site.id,
      userId: user.id,
      type: 'Maintenance',
      date: '2026-03-19',
      time: '10:00',
      duration: 30,
      status: 'done',
      summary: 'Vérifications effectuées',
      snapshot: { client: site, user, company: 'Essai', equipment: [] },
      lines: [],
    };
    const body = automatic ? { autoRecipient: site.email } : {};
    database.atomic(() => {
      reports.close(database, id, body, job, site);
      database.insert('jobs', job, id);
    });
  }
  const receipt = (id) => database.db.prepare('SELECT * FROM receipts WHERE id=?').get(id);
  return { database, add, start, sent, log, receipt, transport, site, user, security };
}

test('envoi automatique en série, une seule transmission par rapport confirmé', async (t) => {
  const { add, start, sent, receipt } = fixture(t);
  add('manuel', false);
  add('premier');
  add('second');
  const q = start();
  await Promise.all([q.pump(), q.pump(), q.pump()]);
  assert.equal(receipt('manuel').delivery, 'manual');
  assert.equal(receipt('premier').delivery, 'sent');
  assert.ok(receipt('premier').sentAt);
  assert.equal(receipt('second').delivery, 'queued');
  await q.pump();
  await q.pump();
  assert.equal(receipt('second').delivery, 'sent');
  assert.equal(sent.length, 2);
  assert.equal(sent[0].attachments[0].content.toString('ascii', 0, 4), '%PDF');
});

test('reprise après coupure sans répéter une tentative ni un envoi accepté', async (t) => {
  const { add, database, start, sent, log, receipt } = fixture(t);
  add('interrompu');
  add('accepte');
  add('attente');
  database.db.prepare("UPDATE receipts SET delivery='sending' WHERE id=?").run('interrompu');
  database.db.prepare('UPDATE receipts SET sentAt=? WHERE id=?').run(new Date().toISOString(), 'accepte');
  const q = start();
  assert.equal(receipt('interrompu').delivery, 'uncertain');
  assert.equal(receipt('accepte').delivery, 'sent');
  assert.deepEqual(log, [['service-rapports', 'auto-uncertain', 'jobs', 'interrompu']]);
  await q.pump();
  await q.pump();
  assert.equal(sent.length, 1);
  assert.equal(receipt('attente').delivery, 'sent');
});

test('une perte de droit, même au démarrage ou entre deux passages, retire les anciens envois', async (t) => {
  const { add, database, start, sent, log, receipt } = fixture(t);
  add('ancien');
  database.allowAutomatic = () => false;
  const q = start();
  assert.equal(receipt('ancien').delivery, 'cancelled');
  database.allowAutomatic = () => true;
  add('expiration');
  add('expiration2');
  database.allowAutomatic = () => false;
  await q.pump();
  database.allowAutomatic = () => true;
  add('retrait');
  database.atomic(() => assert.equal(q.cancelPending(), 1));
  await q.pump();
  for (const id of ['ancien', 'expiration', 'expiration2', 'retrait']) {
    assert.equal(receipt(id).delivery, 'cancelled');
    assert.equal(receipt(id).sentAt, null);
  }
  assert.equal(log.filter((entry) => entry[1] === 'auto-cancelled').length, 4);
  assert.equal(sent.length, 0);
  add('nouveau');
  await q.pump();
  assert.equal(sent.length, 1);
});

test('expiration pendant le PDF et changement de destinataire bloquent toute transmission', async (t) => {
  const { add, database, start, sent, site } = fixture(t);
  add('expiration');
  const q = start();
  const before = q.pump();
  database.allowAutomatic = () => false;
  await before;
  database.allowAutomatic = () => true;
  add('nouvelle-adresse');
  database.update('clients', site.id, { ...site, email: 'autre@example.org' });
  await q.pump();
  database.update('clients', site.id, site);
  await q.pump();
  assert.equal(sent.length, 0);
});

test('import signé entre deux passages après expiration sans reprise des anciens envois', async (t) => {
  const { database, add, start, user, security, receipt, sent } = fixture(t);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  let date = new Date(2030, 0, 8, 12);
  const q = start();
  const licence = require('../lib/licence').service({
    database,
    security,
    licencePublicKey: publicKey,
    clock: () => date,
    onChange: () => q.cancelPending(),
  });
  t.after(() => licence.stop());
  database.allowAutomatic = () => licence.has('envoi_auto');
  function activate(expires, options) {
    const data = { version: 1, id: randomUUID(), company: 'Essai', technicians: 3, expires, options };
    const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
    const signature = sign(null, Buffer.from(payload, 'ascii'), privateKey).toString('base64url');
    licence.change(user, 'import', { payload, signature });
  }
  activate('2030-01-08', []);
  add('option-absente');
  activate('2030-01-08', ['envoi_auto']);
  add('initial');
  await q.pump();
  add('avant-expiration');
  date = new Date(2030, 0, 9, 12);
  activate('2030-02-10', ['envoi_auto']);
  add('apres-renouvellement');
  await q.pump();
  assert.equal(receipt('option-absente').delivery, 'manual');
  assert.equal(receipt('initial').delivery, 'sent');
  assert.equal(receipt('avant-expiration').delivery, 'cancelled');
  assert.equal(receipt('apres-renouvellement').delivery, 'sent');
  assert.equal(sent.length, 2);
});

test('un échec SMTP reste à vérifier sans relance ni données du relais dans le journal', async (t) => {
  const { add, transport, start, receipt, log, site } = fixture(t);
  let attempts = 0;
  transport.sendMail = async () => {
    attempts++;
    throw Error('Incident simulé sur ' + site.email);
  };
  add('incident');
  const q = start();
  await q.pump();
  await q.pump();
  await q.stop();
  await start().pump();
  assert.equal(attempts, 1);
  assert.equal(receipt('incident').delivery, 'uncertain');
  assert.equal(receipt('incident').sentAt, null);
  assert.deepEqual(log, [
    ['service-rapports', 'send-failed', 'jobs', 'incident'],
    ['service-rapports', 'auto-uncertain', 'jobs', 'incident'],
  ]);
});

test('arrêt en cours d’envoi, attente de l’accusé puis aucune nouvelle prise en charge', async (t) => {
  const { add, transport, start, receipt } = fixture(t);
  const gate = Promise.withResolvers();
  transport.sendMail = async (item) => {
    await gate.promise;
    return { accepted: item.to };
  };
  add('actif');
  add('futur');
  const q = start();
  const current = q.pump();
  const ending = q.stop();
  gate.resolve();
  assert.equal(ending, current);
  await ending;
  await q.pump();
  assert.equal(receipt('actif').delivery, 'sent');
  assert.equal(receipt('futur').delivery, 'queued');
});
