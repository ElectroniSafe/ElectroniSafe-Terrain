// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { store } = require('../lib/store');
const { records } = require('../lib/dossiers');
const { today } = require('../lib/business');
const { plus } = require('../lib/conservation');
const api = require('../lib/portail');
function setup(t) {
  const s = store(':memory:', () => ({
    company: 'FICTIF',
    users: ['u0', 'u1'].map((id, i) => ({ id, name: id, active: true, role: i ? 'tech' : 'admin' })),
  }));
  t.after(() => s.db.close());
  s.extensions = s.suite = s.simplicite = true;
  require('../lib/simplicite').setCompany(s, { portail: true });
  const customerId = s.insert('customers', { name: 'Compte fictif' });
  const site = (name, id = customerId) =>
    s.insert('clients', { customerId: id, name, city: 'Ville fictive' });
  const a = site('A'),
    b = site('B'),
    c = site('C', s.insert('customers', { name: 'Autre' }));
  const r = records(s, 'portail'),
    log = [];
  require('../lib/gestion').init(s);
  let now = Date.now();
  const opt = {
    database: s,
    clock: () => now,
    auth: require('../lib/auth').sessions(s.db, false, false),
    security: { log: (...x) => log.push(x) },
    signedIn: (req) => s.get('users', req.user),
  };
  const portail = api.service(opt),
    espace = require('../lib/espace').service({ ...opt, portail });
  async function send(path, body = {}, token = '', clientId = '', user = 'u0') {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method: 'POST',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { 'content-type': 'application/json' },
      user,
    });
    if (token) req.headers.authorization = 'Client ' + token;
    if (clientId) req.headers['x-terrain-site'] = clientId;
    let response;
    await (path.startsWith('espace/') ? espace : portail.route)(
      req,
      {
        writeHead() {},
        end: (b) => {
          response = JSON.parse(b);
        },
      },
      '/api/' + path,
    );
    return response;
  }
  const info = {
    email: 'client@example.invalid',
    name: 'Compte de test',
    rights: ['visits', 'support', 'reports'],
    clientId: a,
    until: plus(today(), 0, 1),
  };
  async function open() {
    const { id, invitation } = await send('portail/grant', info);
    const login = { email: info.email, password: randomUUID(), invitation };
    const { value } = await send('portail/ouvrir', login);
    const customer = (path, body = {}, id = a) => send('espace/client/' + path, body, value, id);
    return { id, login, customer, value };
  }
  const job = (fields = {}) =>
    s.insert('jobs', {
      userId: 'u1',
      clientId: a,
      type: 'Maintenance',
      date: plus(today(), 0, 2),
      time: '15:00',
      duration: 30,
      status: 'planned',
      lines: [],
      ...fields,
    });
  async function label(clientId = a, previous = '', revoke = false) {
    const result = await send('portail/etiquette', { clientId, previous, revoke });
    return result.labels.find((l) => l.clientId === clientId);
  }
  // Étiquette refusée après de bons identifiants : session normale, refus tracé, aucun 403 distinct.
  async function refused(login, assistance) {
    const result = await send('portail/connexion', { ...login, assistance });
    assert.equal(result.etiquette, 'fermee');
    assert.equal(result.assistance, undefined);
    assert.ok(log.some(([, event]) => event === 'client-connexion-etiquette-refusee'));
    return result;
  }
  return { s, a, b, c, send, job, open, info, label, log, refused, advance: (n) => (now += n) };
}
test('Relation · aucun nouvel accès par défaut, désactivation du module à la requête suivante', async (t) => {
  const { s, a, open, label, send } = setup(t);
  s.simplicite = false;
  const { customer, login } = await open();
  assert.equal((await customer('view')).relation, undefined);
  assert.equal((await send('portail/state')).labels, undefined);
  await assert.rejects(label(), { status: 404 });
  await assert.rejects(customer('devis'), { status: 404 });
  s.simplicite = true;
  const { id } = await label();
  const { value } = await send('portail/connexion', { ...login, assistance: id });
  require('../lib/simplicite').setCompany(s, { portail: false });
  await assert.rejects(send('espace/client/view', {}, value, a), { status: 403 });
  // Interrupteur éteint : le champ assistance est ignoré, comme en 0.7 (pas d'oracle de mot de passe).
  const ignored = await send('portail/connexion', { ...login, assistance: id });
  assert.equal(ignored.assistance, undefined);
  assert.equal(ignored.etiquette, undefined);
  await assert.rejects(
    send('portail/connexion', { ...login, password: 'mauvais-mot-de-passe', assistance: id }),
    {
      status: 401,
    },
  );
  const normal = await send('portail/connexion', login);
  assert.equal((await send('espace/client/view', {}, normal.value, a)).relation, undefined);
  await assert.rejects(send('espace/client/devis', {}, normal.value, a), { status: 404 });
});

test('Relation · QR sans session, restriction à l’assistance du site, rotation et retrait immédiat', async (t) => {
  const { a, b, c, info, open, label, send, job, log, refused } = setup(t);
  await assert.rejects(label(), { status: 409 });
  const { id, login } = await open();
  await send('portail/grant', { ...info, accountId: id, clientId: b });
  await send('portail/grant', { ...info, clientId: c, email: 'ailleurs@example.invalid' });
  await assert.rejects(send('portail/etiquette', { clientId: a, previous: '' }, '', '', 'u1'), {
    status: 403,
  });
  const code = await label(b);
  await assert.rejects(label(b), { status: 409 });
  assert.equal(code.expires, plus(today(), 0, 365));
  assert.deepEqual(Object.keys(code).sort(), ['clientId', 'expires', 'id', 'version']);
  assert.ok(log.some(([user, event]) => user.id === 'u0' && event === 'etiquette-assistance-creation'));
  const other = await label(c);
  await refused(login, other.id);
  await assert.rejects(send('espace/client/view', {}, code.id, b), { status: 403 });
  const access = () => send('portail/connexion', { ...login, assistance: code.id });
  const { value } = await access();
  job({ clientId: b });
  const get = (path) => send('espace/client/' + path, {}, value, b);
  const data = await get('view');
  assert.deepEqual(data.allowed, ['support']);
  assert.deepEqual(
    data.scopes.map((item) => item.id),
    [b],
  );
  assert.deepEqual(data.relation, { assistance: true });
  assert.deepEqual(data.visits, []);
  for (const path of ['pdf', 'confirm', 'preferences', 'invoice', 'accept'])
    await assert.rejects(get(path), { status: 403 });
  await assert.rejects(send('espace/client/view', {}, value, a), { status: 403 });
  const item = await send('espace/client/sav', { subject: 'Test', detail: 'Aide fictive' }, value, b);
  assert.equal((await get('view')).tickets[0].id, item.id);
  const changed = await label(b, code.id);
  assert.notEqual(changed.id, code.id);
  await assert.rejects(get('view'), { status: 403 });
  await refused(login, code.id);
  assert.equal(await label(b, changed.id, true), undefined);
  const fallback = await refused(login, changed.id);
  // La session de repli ne donne que les accès ordinaires du compte.
  assert.equal((await send('espace/client/view', {}, fallback.value, b)).relation.assistance, false);
});

test('Relation · aucun QR, devis ou échange après retrait du droit Assistance', async (t) => {
  const { a, open, label, send, info, refused } = setup(t);
  const { id, login, customer } = await open();
  const code = await label();
  const grant = (await send('portail/state')).grants[0];
  await send('portail/grant', {
    ...info,
    clientId: a,
    version: grant.version,
    accountId: id,
    rights: ['reports'],
  });
  await refused(login, code.id);
  await assert.rejects(customer('devis'), { status: 403 });
  await assert.rejects(customer('sav'), { status: 403 });
});

test('Relation · demande de devis sans engagement, suivi et quota partagés avec le SAV', async (t) => {
  const { a, open, send, advance } = setup(t);
  const { customer } = await open();
  const ask = { subject: 'Extension', detail: 'Ajouter un élément', consent: true };
  await assert.rejects(customer('devis', { ...ask, subject: ' ' }), { status: 400 });
  const { id } = await customer('devis', ask);
  const ticket = (await send('espace/status', { clientId: a })).tickets[0];
  assert.equal(ticket.id, id);
  assert.equal(ticket.subject, 'Demande de devis · Extension');
  assert.equal(ticket.status, 'new');
  await send('espace/respond', {
    clientId: a,
    id,
    status: 'working',
    updated: ticket.updated,
    response: 'Bien reçu',
  });
  const data = await customer('view');
  assert.equal(data.tickets[0].response, 'Bien reçu');
  assert.deepEqual(data.documents, []);
  for (let i = 0; i < 4; i++) await customer('sav', ask);
  await assert.rejects(customer('devis', ask), { status: 429 });
  advance(181 * 86400000);
  assert.deepEqual((await send('espace/status', { clientId: a })).tickets, []);
});
test('Relation · confirmation en un clic, doublon ignoré et protection d’une demande plus récente', async (t) => {
  const { s, a, job, open, log } = setup(t);
  const { customer } = await open();
  const id = job();
  const first = (await customer('view')).visits[0];
  const body = { id, version: first.version };
  const proposed = (await customer('slots', body)).slots[0];
  await customer('change', { ...body, ...proposed });
  await assert.rejects(customer('confirm', body), { status: 409 });
  const pending = (await customer('view')).visits[0].answer;
  assert.equal(pending.status, 'pending');
  await customer('confirm', { ...body, pendingAt: pending.at });
  const count = log.length;
  await customer('confirm', body);
  assert.equal(log.length, count);
  assert.equal((await customer('view')).relation.maintenance.status, 'confirmed');
  assert.equal(records(s, 'portail').list('option', a).length, 0);
  s.update('jobs', id, { ...s.get('jobs', id), time: '14:05' });
  await assert.rejects(customer('confirm', body), { status: 409 });
});

test('Relation · historique, apparence et prochaine maintenance respectent titulaire et délégations', async (t) => {
  const { s, info, open, job, send } = setup(t);
  const { id, customer } = await open();
  const welcome = { title: 'Accueil fictif', message: 'Bienvenue', hours: 'Journée', color: '#ffffff' };
  records(s, 'liaison').insert('accueil', welcome);
  const done = {
    status: 'done',
    date: today(),
    snapshot: { client: { name: 'A' } },
    summary: 'Essai public\nSIM interne',
    next: plus(today(), 0, 50),
  };
  const completed = job(done);
  job({ ...done, date: plus(today(), 0, -1), formerOwner: true, summary: 'Ancien titulaire' });
  job({ type: 'Installation' });
  job({ userId: null });
  const data = await customer('view');
  assert.deepEqual(data.welcome, welcome);
  assert.deepEqual(
    data.reports.map((r) => r.id),
    [completed],
  );
  assert.equal(data.reports[0].summary, 'Essai public');
  assert.deepEqual(data.relation.maintenance, { date: done.next, status: 'suggested' });
  job({ date: plus(today(), 0, 10) });
  const planned = plus(today(), 0, 3);
  job({ date: planned });
  assert.equal((await customer('view')).relation.maintenance.date, planned);
  async function rights(...rights) {
    const grant = (await send('portail/state')).grants[0];
    await send('portail/grant', { ...info, version: grant.version, accountId: id, rights });
    return customer('view');
  }
  assert.equal((await rights('reports')).relation.maintenance.status, 'suggested');
  assert.deepEqual((await rights('visits')).reports, []);
  const limited = await rights('support');
  assert.equal(limited.relation.maintenance, undefined);
  assert.deepEqual(limited.reports, []);
});

test('Relation · export, périmètre de sauvegarde, purge à échéance et effacement au changement de titulaire', async (t) => {
  const { s, open, label, a, c } = setup(t);
  const { customer } = await open();
  const code = await label();
  await customer('devis', { subject: 'Extension', detail: 'Demande de test' });
  const fs = require('node:fs'),
    path = require('node:path');
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'terrain-relation-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const archive = path.join(temp, 'test.terrain'),
    phrase = randomUUID();
  await require('../lib/export').writeArchive({
    database: s,
    phrase,
    output: fs.createWriteStream(archive, { flags: 'wx', mode: 0o600 }),
  });
  const tar = fs.readFileSync(await require('../public/ouvrir-export').decrypt(archive, phrase));
  assert.ok(tar.includes(code.id));
  assert.ok(tar.includes('Demande de devis · Extension'));
  assert.ok(!tar.includes(phrase));
  const names = require('../lib/transfert').tableNames(s.db);
  assert.ok(names.includes('extension_records') && names.includes('espace_requests'));
  s.db.prepare('UPDATE extension_records SET expires=? WHERE id=?').run(today(), code.id);
  const retention = require('../lib/conservation').conservation({
    database: s,
    schedule: false,
    security: { log() {} },
  });
  try {
    retention.run();
  } finally {
    retention.stop();
  }
  assert.equal(s.db.prepare('SELECT id FROM extension_records WHERE id=?').get(code.id), undefined);
  await label();
  s.update('clients', a, { ...s.get('clients', a), customerId: s.get('clients', c).customerId });
  assert.deepEqual(records(s, 'relation').list('etiquette'), []);
  assert.equal(s.db.prepare('SELECT count(*) n FROM espace_requests').get().n, 0);
});

test('Relation · prochaine maintenance tirée du dernier rapport qui porte une date conseillée', async (t) => {
  const { open, job } = setup(t);
  const { customer } = await open();
  const base = { status: 'done', snapshot: { client: { name: 'A' } }, summary: 'Rapport fictif' };
  const advised = plus(today(), 0, 120);
  job({ ...base, date: plus(today(), 0, -20), next: advised });
  job({ ...base, date: plus(today(), 0, -5), type: 'Dépannage', next: plus(today(), 0, 400) });
  job({ ...base, date: today(), next: '' });
  assert.deepEqual((await customer('view')).relation.maintenance, { date: advised, status: 'suggested' });
});
