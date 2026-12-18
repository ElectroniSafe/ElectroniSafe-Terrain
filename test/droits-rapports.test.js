// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { store } = require('../lib/store');
const { mutate } = require('../lib/business');
const { assign, config } = require('../lib/droits');
const { service } = require('../lib/rapports');
const { readPhoto } = require('../lib/photos');

const admin = { id: 'a', role: 'admin', name: 'Responsable', active: true };
const tech = { id: 't', role: 'tech', name: 'Technicien', active: true };
const other = { ...tech, id: 'o', name: 'Collègue' };
const recipient = 'contact@example.org';
const signature = {
  name: 'Essai',
  strokes: [
    [
      [10, 1],
      [20, 12],
      [30, 6],
      [42, 10],
    ],
  ],
};
const site = { id: 's', name: 'Site', address: 'Rue', city: 'Ville', email: recipient, autoReport: true };
const job = {
  id: 'j',
  userId: tech.id,
  clientId: site.id,
  contractId: '',
  type: 'Maintenance',
  date: '2025-01-03',
  time: '10:00',
  duration: 30,
  status: 'active',
  notes: '',
  next: '',
  summary: 'Contrôle terminé',
  lines: [{ equipmentId: 'e', action: 'Essai', photos: [] }],
};
const forbidden = { status: 403 };
function fixture(t) {
  const database = store(':memory:', () => ({
    company: 'Essai',
    users: [admin, tech, other],
    clients: [site],
    equipment: [{ id: 'e', clientId: site.id, name: 'Centrale' }],
    jobs: [job],
  }));
  t.after(() => database.db.close());
  database.allowAutomatic = () => true;
  const sent = [];
  const security = { log() {} };
  const app = service({
    database,
    security,
    signedIn: () => database.get('users', tech.id),
    mailTransport: {
      from: 'essai@example.org',
      simulated: true,
      transport: {
        async sendMail(item) {
          sent.push(item);
          return { accepted: item.to };
        },
      },
    },
  });
  function grant(overrides) {
    database.atomic(() =>
      assign(database, security, admin, tech.id, {
        profile: 'technicien',
        overrides,
        version: config(database).version,
      }),
    );
  }
  function close(body = {}, id = 'j', actor = tech) {
    const active = database.get('jobs', id);
    database.atomic(() => mutate(database, actor, 'jobs', 'PUT', id, { ...active, status: 'done', ...body }));
    return database.get('jobs', id);
  }
  async function route(kind, body, id = 'j') {
    const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
    req.method = kind === 'send' ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    let response;
    await app.route(
      req,
      {
        writeHead() {},
        setHeader() {},
        end(data) {
          response = kind === 'pdf' ? data : JSON.parse(data);
        },
      },
      '/api/reports/' + id + '/' + kind,
    );
    return response;
  }
  const receipt = () => database.db.prepare("SELECT * FROM receipts WHERE id='j'").get();
  function sendNext() {
    database.db.prepare("UPDATE receipts SET delivery='sending' WHERE id='j' AND delivery='queued'").run();
    return app.deliver('j');
  }
  return { database, grant, close, route, sent, receipt, sendNext };
}

test('clôture sans signature autorisée par défaut, interdite dès le retrait, tracé client obligatoire', async (t) => {
  const { database, grant, close, route, receipt } = fixture(t);
  database.insert('jobs', { ...job, time: '11:00' }, 'libre');
  assert.equal(close({}, 'libre').signed, false);
  grant({ cloturer_sans_signature: false });
  for (const body of [{}, { signature: null, signed: true }, { signature: false }])
    assert.throws(() => close(body), forbidden);
  assert.throws(() => close({ signature: { name: 'Vide', strokes: [Array(4).fill([12, 12])] } }), {
    status: 400,
  });
  assert.equal(receipt(), undefined);
  assert.equal(database.get('jobs', 'j').status, 'active');
  assert.equal(close({ signature }).signed, true);
  assert.deepEqual((await route('info')).ink.strokes, signature.strokes);
});

test('envoi interdit à la clôture et par requête directe, téléchargement indépendant', async (t) => {
  const { grant, close, route, receipt, sent } = fixture(t);
  grant({ envoyer_rapport_client: false });
  for (const autoRecipient of [recipient, true])
    assert.throws(() => close({ autoRecipient, signature }), forbidden);
  assert.equal(receipt(), undefined);
  close({ signature });
  assert.equal(receipt().delivery, 'manual');
  assert.equal((await route('info')).enabled, false);
  await assert.rejects(route('send', { confirm: true, recipient }), forbidden);
  assert.equal((await route('pdf')).subarray(0, 5).toString(), '%PDF-');
  assert.equal(sent.length, 0);
});

test('envoi autorisé sans accès aux coordonnées ni au téléchargement, sans choix du destinataire', async (t) => {
  const { grant, close, route, sent } = fixture(t);
  close({ signature });
  assert.equal((await route('info')).recipient, recipient);
  grant({ voir_coordonnees_client: false, telecharger_pdf: false });
  const info = await route('info');
  assert.equal(info.recipient, '');
  assert.equal(info.hasRecipient, true);
  assert.equal(info.enabled, true);
  assert.ok(!JSON.stringify(info).includes(recipient));
  await assert.rejects(route('pdf'), forbidden);
  for (const address of [recipient, 'autre@example.org'])
    await assert.rejects(route('send', { confirm: true, recipient: address }), forbidden);
  await assert.rejects(route('send', { confirm: false }), { status: 400 });
  assert.equal(sent.length, 0);
  await route('send', { confirm: true });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, [{ address: recipient }]);
  assert.equal(sent[0].attachments[0].content.subarray(0, 5).toString(), '%PDF-');
});

test('file automatique, demandeur réel et contrôle de ses droits avant et après préparation du PDF', async (t) => {
  const { grant, close, receipt, sent, sendNext, database } = fixture(t);
  const masked = { voir_coordonnees_client: false, telecharger_pdf: false };
  grant(masked);
  assert.throws(() => close({ autoRecipient: recipient }), forbidden);
  const saved = close({ autoRecipient: true, autoRequestedBy: admin.id });
  assert.equal(saved.autoRequestedBy, tech.id);
  assert.equal(receipt().delivery, 'queued');
  grant({ envoyer_rapport_client: false });
  await assert.rejects(sendNext(), forbidden);
  grant(masked);
  database.update('users', tech.id, { ...tech, active: false });
  await assert.rejects(sendNext(), forbidden);
  database.update('users', tech.id, tech);
  const sending = sendNext();
  grant({ envoyer_rapport_client: false });
  await assert.rejects(sending, forbidden);
  assert.equal(sent.length, 0);
  assert.equal(receipt().sentAt, null);
});

test('envoi automatique au destinataire enregistré sans le droit de télécharger ou de lire le courriel', async (t) => {
  const { grant, close, sent, sendNext } = fixture(t);
  grant({ voir_coordonnees_client: false, telecharger_pdf: false });
  close({ autoRecipient: true });
  await sendNext();
  assert.deepEqual(sent[0].to, [{ address: recipient }]);
});

test('les droits du responsable qui clôture s’appliquent même sur une visite affectée à un technicien', async (t) => {
  const { grant, close, sent, sendNext } = fixture(t);
  grant({ envoyer_rapport_client: false, cloturer_sans_signature: false });
  assert.equal(close({ autoRecipient: recipient }, 'j', admin).autoRequestedBy, admin.id);
  await sendNext();
  assert.equal(sent.length, 1);
});

test('PDF et courriel, retrait immédiat pendant la préparation de la pièce jointe', async (t) => {
  const { grant, close, route, sent } = fixture(t);
  close();
  const downloading = route('pdf');
  grant({ telecharger_pdf: false });
  await assert.rejects(downloading, forbidden);
  const pdf = require('pdfkit').prototype;
  const end = pdf.end;
  t.mock.method(pdf, 'end', function (...args) {
    grant({ envoyer_rapport_client: false });
    return end.apply(this, args);
  });
  await assert.rejects(route('send', { confirm: true, recipient }), forbidden);
  assert.equal(sent.length, 0);
});

test('projection des mentions SIM et exclusion systématique des tarifs du PDF client', async (t) => {
  const { database, grant, close, route } = fixture(t);
  const closed = close();
  closed.lines[0].action += '\nSIM 1 enregistrée (fin 8123).';
  closed.hourlyRate = 5925900;
  closed.timer = { elapsedMs: 120000, billedMinutes: 2, amountCents: 19753000 };
  database.update('jobs', 'j', closed);
  const calls = t.mock.method(require('pdfkit').prototype, 'text').mock;
  const output = () => calls.calls.map((c) => c.arguments[0]).join('\n');
  grant({ voir_tarifs_montants: true });
  await route('pdf');
  assert.match(output(), /8123/);
  assert.doesNotMatch(output(), /5925900|197530|€|@/);
  calls.resetCalls();
  grant({ voir_tarifs_montants: true, modifier_cartes_sim: false });
  await route('pdf');
  await route('send', { confirm: true, recipient });
  assert.match(output(), /2 min facturables/);
  assert.doesNotMatch(output(), /8123|5925900|197530|€|@/);
});

test('planning, historique et photos des collègues respectent le périmètre des sites', async (t) => {
  const { database, grant, close, route } = fixture(t);
  database.insert('jobs', { ...job, userId: other.id }, 'autre');
  const photo = (id = 'p', actor = tech) => readPhoto(database, actor, id);
  const add = database.db.prepare("INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,?,'e',?)");
  add.run('p', 'autre', Buffer.from('photo'));
  add.run('mienne', 'j', Buffer.from('privée'));
  assert.equal(photo('mienne').toString(), 'privée');
  grant({ voir_planning_equipe: true, voir_historique_site: 'tous' });
  assert.throws(() => photo(), forbidden);
  assert.equal(photo('p', admin).toString(), 'photo');
  assert.equal(photo('p', other).toString(), 'photo');
  assert.throws(() => photo('inconnue'), { status: 404 });
  await assert.rejects(route('info', null, 'inconnu'), { status: 404 });
  const closed = close({ signature }, 'autre', other);
  add.run('p', 'autre', Buffer.from('photo'));
  assert.equal(photo().toString(), 'photo');
  assert.equal((await route('info', null, 'autre')).ink.name, signature.name);
  assert.equal((await route('pdf', null, 'autre')).subarray(0, 5).toString(), '%PDF-');
  grant({ voir_planning_equipe: true, voir_sites: 'tous' });
  assert.throws(() => photo(), forbidden);
  for (const kind of ['pdf', 'info', 'send'])
    await assert.rejects(route(kind, { recipient, confirm: true }, 'autre'), forbidden);
  close();
  grant({ voir_historique_site: 'tous' });
  assert.throws(() => photo(), forbidden);
  grant({ voir_historique_site: 'tous', voir_sites: 'tous' });
  assert.equal(photo().toString(), 'photo');
  database.update('jobs', 'autre', { ...closed, archivedOn: '2026-01-02' });
  assert.throws(() => photo(), forbidden);
  assert.equal(photo('p', admin).toString(), 'photo');
});

test('une référence photo erronée ne peut pas importer un cliché d’une autre visite dans un PDF', async (t) => {
  const { database, close, route, sent } = fixture(t);
  database.insert('jobs', { ...job, userId: other.id }, 'autre');
  database.db
    .prepare("INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES('p','autre','e',?)")
    .run(Buffer.from('privée'));
  const saved = close();
  saved.lines[0].photos = ['/api/photos/p'];
  database.update('jobs', 'j', saved);
  await assert.rejects(route('pdf'), forbidden);
  await assert.rejects(route('send', { recipient, confirm: true }), forbidden);
  assert.equal(sent.length, 0);
});

test('interface de remise avec adresse masquée et retrait du droit d’envoi sans rechargement', async (t) => {
  const { close, grant, route, sent } = fixture(t);
  const saved = close({ signature });
  const box = { isConnected: true };
  const ink = {};
  const rights = { voir_coordonnees_client: false, telecharger_pdf: false, envoyer_rapport_client: true };
  grant(rights);
  const confirmations = [];
  const ui = vm.runInNewContext(
    readFileSync(join(__dirname, '../public/rapports.js'), 'utf8') + '\nRapports',
    {
      can: (name) => rights[name],
      esc: String,
      btn: (action) => action,
      $: (key) => (key === '#dispatch' ? box : ink),
      byId: () => saved,
      request: (path, body) => route(path.split('/').pop(), body),
      confirm: (text) => {
        confirmations.push(text);
        return true;
      },
    },
  );
  await ui.loadReceipt(saved);
  assert.match(ink.innerHTML, /Signature du client/);
  assert.match(box.innerHTML, /send-report:j/);
  assert.doesNotMatch(box.innerHTML, /@|PDF/);
  await ui.send('j');
  assert.equal(sent.length, 1);
  assert.match(confirmations[0], /destinataire enregistré/);
  assert.doesNotMatch(confirmations[0], /@/);
  rights.envoyer_rapport_client = false;
  grant(rights);
  await ui.loadReceipt(saved);
  assert.doesNotMatch(box.innerHTML, /@|PDF|send-report/);
  await ui.send('j');
  assert.equal(confirmations.length, 1);
  assert.equal(sent.length, 1);
});
