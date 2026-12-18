// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const vm = require('node:vm');
const { store } = require('../lib/store');
const { service } = require('../lib/rapports');

const recipient = 'contact@example.org';
const day = '2026-03-19';
const user = { id: 'a', name: 'Responsable', role: 'admin' };
const site = { id: 's', name: 'Site', city: 'Ville', address: 'Rue', email: recipient, autoReport: true };
const ink = {
  name: 'Essai',
  at: '2022-01-03T10:00:00Z',
  strokes: [
    [
      [0, 0],
      [10, 10],
      [20, 10],
      [30, 20],
    ],
  ],
};
function report() {
  return {
    id: 'r',
    clientId: site.id,
    userId: user.id,
    type: 'Maintenance',
    date: '2022-01-03',
    time: '10:00',
    duration: 60,
    status: 'done',
    next: '2023-01-03',
    summary: 'Contrôle terminé',
    snapshot: { client: site, company: 'Essai', user, equipment: [{ id: 'e', name: 'Sirène' }] },
    lines: [{ equipmentId: 'e', action: 'Contrôle', photos: [], removedPhotos: { count: 2, day } }],
  };
}
function fixture(t) {
  const database = store(':memory:', () => ({
    company: 'Essai',
    users: [user],
    clients: [site],
    jobs: [report()],
  }));
  t.after(() => database.db.close());
  database.allowAutomatic = () => true;
  const signedIn = { ...user };
  database.db
    .prepare('INSERT INTO receipts(id,ink,recipient) VALUES(?,?,?)')
    .run('r', JSON.stringify(ink), recipient);
  const sent = [];
  const app = service({
    database,
    signedIn: () => signedIn,
    security: { log() {} },
    mailTransport: {
      simulated: true,
      from: 'test@example.org',
      transport: {
        async sendMail(item) {
          sent.push(item);
          return { accepted: item.to };
        },
      },
    },
  });
  async function route(action) {
    const body = action === 'send' ? { recipient, confirm: true } : null;
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    req.method = body ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    let response;
    await app.route(
      req,
      {
        writeHead() {},
        setHeader() {},
        end(value) {
          response = action === 'pdf' ? value : JSON.parse(value);
        },
      },
      '/api/reports/r/' + action,
    );
    return response;
  }
  return { database, sent, route, signedIn, deliver: app.deliver, busy: app.busy };
}

test('le rapport imprimable remplace chaque photo effacée et ne propose plus de rendez-vous sur le site archivé', async () => {
  const js = readFileSync(join(__dirname, '../public/mission.js'), 'utf8');
  let html, printed;
  const events = new EventTarget();
  let inDialog = true;
  const sheet = {
    replaceWith() {
      inDialog = false;
    },
  };
  const marker = {
    isConnected: true,
    replaceWith() {
      inDialog = true;
    },
  };
  const modal = { open: true, style: { display: '' }, querySelector: () => sheet };
  const view = {
    modal,
    document: { createComment: () => marker, body: { append: (value) => assert.equal(value, sheet) } },
    db: {},
    admin: true,
    can: () => true,
    byId: () => site,
    format: String,
    esc: String,
    dur: String,
    join: (...v) => v.filter(Boolean).join(' '),
    fullAddress: () => '',
    hasFollowup: () => false,
    btn: (_, text) => text,
    Materiel: { rapport: () => '' },
    Remplacements: require('../public/remplacements'),
    Temps: { report: () => '' },
    Rapports: { loadReceipt() {} },
    show: (_, value) => (html = value),
    $$: () => [],
    window: {
      addEventListener: events.addEventListener.bind(events),
      print() {
        events.dispatchEvent(new Event('beforeprint'));
        if (!inDialog && modal.style.display === 'none') printed = html;
        events.dispatchEvent(new Event('afterprint'));
      },
    },
  };
  vm.runInNewContext(js, view);
  view.report({ ...report(), archivedOn: day });
  await view.missionAction('print');
  assert.equal(inDialog, true);
  assert.equal(modal.style.display, '');
  assert.equal(printed.match(/Photo effacée le 2026-03-19/g)?.length, 2);
  assert.doesNotMatch(printed, /<img|Planifier la suite/);
  assert.match(printed, /Télécharger le PDF/);
  view.report(report());
  assert.match(html, /Planifier la suite/);
});

test('les deux mentions datées figurent dans le PDF et l’envoi simulé avec la signature conservée', async (t) => {
  const { route, sent } = fixture(t);
  const pdf = require('pdfkit');
  const output = t.mock.method(pdf.prototype, 'text');
  const notices = () =>
    output.mock.calls.filter((c) => c.arguments[0].includes('Photo effacée le 19/03/2026'));
  const content = await route('pdf');
  assert.equal(content.toString('ascii', 0, 4), '%PDF');
  assert.equal(notices().length, 2);
  assert(output.mock.calls.some((c) => c.arguments[0] === 'Signature du client'));
  await route('send');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text.match(/Photo effacée le 19\/03\/2026/g)?.length, 2);
  assert.equal(sent[0].attachments[0].content.toString('ascii', 0, 4), '%PDF');
  assert.equal(notices().length, 4);
});

test('site archivé, destinataire effacé ou périmé, aucun envoi mais le rapport signé reste accessible', async (t) => {
  const { database, route, sent, deliver, signedIn } = fixture(t);
  database.update('jobs', 'r', { ...report(), archivedOn: day });
  database.update('clients', 's', { ...site, archivedOn: day });
  database.db.prepare("UPDATE receipts SET delivery='sending' WHERE id=?").run('r');
  for (const address of [recipient, '']) {
    database.db.prepare('UPDATE receipts SET recipient=? WHERE id=?').run(address, 'r');
    const info = await route('info');
    assert.equal(info.enabled, false);
    assert.equal(info.recipient, '');
    assert.equal(info.archived, true);
    assert.deepEqual(info.ink, ink);
    await assert.rejects(route('send'), { status: 409 });
    await assert.rejects(deliver('r'), { status: 409 });
  }
  assert.equal(sent.length, 0);
  assert.equal((await route('pdf')).toString('ascii', 0, 4), '%PDF');
  signedIn.role = 'tech';
  for (const action of ['pdf', 'info', 'send']) {
    await assert.rejects(route(action), { status: 403 });
  }
});

test('aucune transmission si le rapport ou le destinataire change pendant la préparation de la pièce jointe', async (t) => {
  const { database, sent, deliver, busy } = fixture(t);
  database.db.prepare("UPDATE receipts SET delivery='sending' WHERE id=?").run('r');
  const first = deliver('r');
  assert.equal(busy('r'), true);
  assert.equal(busy('autre'), false);
  database.update('jobs', 'r', report());
  await assert.rejects(first, { status: 409 });
  assert.equal(busy('r'), false);
  const second = deliver('r');
  database.db.prepare("UPDATE receipts SET recipient='' WHERE id=?").run('r');
  await assert.rejects(second, { status: 409 });
  assert.equal(sent.length, 0);
});
