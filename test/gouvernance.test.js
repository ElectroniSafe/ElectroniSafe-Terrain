// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const { store } = require('../lib/store');
const { records } = require('../lib/dossiers');
const { today } = require('../lib/business');
const { plus } = require('../lib/conservation');
const api = require('../lib/gouvernance');
function setup(t) {
  const s = store(':memory:', () => ({
    company: 'FICTIF',
    users: ['u0', 'u1', 'u2'].map((id, i) => ({ id, name: id, active: true, role: i ? 'tech' : 'admin' })),
  }));
  t.after(() => s.db.close());
  s.extensions = s.suite = true;
  const customerId = s.insert('customers', { name: 'Compte fictif' });
  const site = (name, id = customerId) =>
    s.insert('clients', { customerId: id, name, city: 'Chambéry', lat: 45.56, lng: 5.92 });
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
  const service = api.service(opt),
    imports = require('../lib/importation').service(opt);
  async function send(path, body = {}, user = 'u0') {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method: path === 'state' ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      user,
    });
    let response;
    const isImport = path.startsWith('importation/');
    await (isImport ? imports : service)(
      req,
      { writeHead() {}, end: (b) => (response = JSON.parse(b)) },
      '/api/' + (isImport ? '' : 'gouvernance/') + path,
    );
    return response;
  }
  return { s, a, b, c, r, log, send, customerId, opt };
}
test('F098 · passation de visite versionnée, accès du remplaçant seulement', async (t) => {
  const { s, a, send } = setup(t);
  const id = s.insert('jobs', {
    clientId: a,
    userId: 'u1',
    date: today(),
    time: '09:00',
    duration: 30,
    status: 'planned',
    type: 'Maintenance',
    summary: '',
    lines: [],
  });
  const b = { id, userId: 'u2', version: 1, tasks: 'À contrôler', parts: 'Piles' };
  await assert.rejects(send('passation', b, 'u1'), { status: 403 });
  await send('passation', b);
  assert.equal(s.get('jobs', id).userId, 'u2');
  assert.deepEqual(await send('state', {}, 'u1'), { passes: [] });
  assert.equal((await send('state', {}, 'u2')).passes[0].parts, 'Piles');
  await assert.rejects(send('passation', b), { status: 409 });
  const scope = require('../lib/perimetre');
  assert.equal(scope.canReadJob(s, s.get('users', 'u1'), s.get('jobs', id)), false);
});
test('F099 · revue des comptes inoccupés, expiration et protection du responsable', async (t) => {
  const { s, send } = setup(t);
  s.set('mission.externe.u2', JSON.stringify({ from: '2020-01-01', to: '2020-02-01' }));
  const { access } = await send('state');
  assert.equal(access.users.length, 2);
  assert(access.users.every((u) => u.unused));
  assert.deepEqual(access.users.find((x) => x.id === 'u2').rights, {});
  for (const id of ['u0', 'u2'])
    await assert.rejects(send('droits', { id, version: 0, right: 'telecharger_pdf', confirm: true }), {
      status: 403,
    });
});
test('F100 · simulation et retrait effectif sans emprunter une session', async (t) => {
  const { s, send, log } = setup(t);
  await send('droits', { id: 'u1', version: 0, right: 'telecharger_pdf', confirm: true });
  const { access } = await send('state');
  assert(access.reserved.length);
  assert.equal(access.profiles[0].rights.telecharger_pdf, true);
  const u = access.users.find((x) => x.id === 'u1');
  assert.equal(u.exceptions.telecharger_pdf, false);
  assert.equal(u.rights.telecharger_pdf, false);
  assert.equal(require('../lib/droits').has(s, s.get('users', 'u1'), 'telecharger_pdf'), false);
  assert(log.length);
  await assert.rejects(send('droits', { id: 'u1' }, 'u1'), { status: 403 });
});
test('F101 · identité vérifiée, liste fermée de champs et clôture sans identité', async (t) => {
  const { customerId, send, s } = setup(t);
  const q = { customer: customerId, action: 'ouvrir', kind: 'Accès', name: true, notes: true };
  await assert.rejects(send('demande', q), { status: 400 });
  await send('demande', { ...q, verified: true });
  const [entry] = (await send('state')).requests;
  const d = { id: entry.id, version: 1, action: 'export', verified: true };
  assert.deepEqual((await send('demande', d)).export, { name: 'Compte fictif' });
  s.update('customers', customerId, { name: 'Autre' });
  await assert.rejects(send('demande', d), { status: 409 });
  await send('demande', { ...d, action: 'clore', outcome: 'Droits de tiers' });
  const view = await send('state');
  assert(!view.requests.length);
  assert(!JSON.stringify(view.closed).includes(customerId));
});
test('F102 · échéance simulée, référence liée supprimée et dernier passage visible', async (t) => {
  const { s, a, opt, send } = setup(t);
  records(s, 'gouvernance').insert('passation', { tasks: 'Essai' }, { clientId: a, days: 2 });
  const future = plus(today(), 0, 3);
  const engine = require('../lib/conservation').conservation({
    ...opt,
    schedule: false,
    clock: () => new Date(future + 'T12:00:00'),
  });
  t.after(engine.stop);
  engine.run();
  const { retention } = await send('state');
  assert(!retention.deadlines.some((x) => x.kind === 'passation'));
  assert(retention.history[0].ok);
  assert.equal(retention.history[0].day, future);
});
test('F103 · doublons comparés sans transfert de titulaire ni fusion', async (t) => {
  const { s, send } = setup(t);
  s.insert('customers', { name: 'Compte Fictif' });
  s.insert('customers', { name: 'Compte fictif', archivedOn: today() });
  const { pairs } = await send('state');
  assert.equal(pairs.length, 1);
  const b = { pair: pairs[0].pair, decision: 'Distincts' };
  await send('comparaison', b);
  assert.equal((await send('state')).pairs[0].decision, 'Distincts');
  await assert.rejects(send('comparaison', b), { status: 409 });
  assert.equal(s.list('customers').length, 4);
});
test('F104 · erreurs à confirmer, empreinte du lot conservée sans tableau brut', async (t) => {
  const { s, send } = setup(t);
  const body = {
    source: 'Client;Site;Adresse;Code postal;Ville\nExemple;Local;Rue fictive;73000;Chambéry\nLigne;Invalide',
    mode: 'sites',
  };
  const mapping = (await send('importation/inspect', body)).mapping;
  const preview = () => send('importation/preview', { ...body, mapping });
  const first = await preview();
  assert.equal(first.stats.invalid, 1);
  const b = { confirm: true, token: first.token };
  await assert.rejects(send('importation/apply', b), { status: 400 });
  await send('importation/apply', { ...b, skip: true });
  const replay = await preview();
  assert(replay.already);
  assert(!replay.token);
  assert(!JSON.stringify(records(s, 'gouvernance').list('lot')).includes('Rue fictive'));
});
test('F101 · échéance d’un mois, prolongation motivée, alerte et demande ouverte jamais purgée', async (t) => {
  const { s, customerId, send, opt } = setup(t);
  s.update('customers', customerId, { ...s.get('customers', customerId), contact: 'Personne fictive' });
  await send('demande', {
    customer: customerId,
    action: 'ouvrir',
    kind: 'Accès',
    contact: true,
    verified: true,
  });
  let [entry] = (await send('state')).requests;
  assert.equal(entry.due, plus(today(), 1, 0));
  const d = { id: entry.id, version: entry.version, action: 'export', verified: true };
  assert.deepEqual((await send('demande', d)).export, { contact: 'Personne fictive' });
  assert.deepEqual(api.alerts(s, today()), { late: 0, soon: 0 });
  assert.deepEqual(api.alerts(s, plus(entry.due, 0, -3)), { late: 0, soon: 1 });
  assert.deepEqual(api.alerts(s, plus(entry.due, 0, 1)), { late: 1, soon: 0 });
  await assert.rejects(send('demande', { ...d, action: 'prolonger' }), { status: 400 });
  await send('demande', { ...d, action: 'prolonger', reason: 'Demandes multiples à rapprocher' });
  [entry] = (await send('state')).requests;
  assert.equal(entry.due, plus(today(), 3, 0));
  await assert.rejects(
    send('demande', { ...d, version: entry.version, action: 'prolonger', reason: 'Encore' }),
    {
      status: 409,
    },
  );
  // Un passage de conservation bien après l’échéance ne retire pas une demande ouverte.
  const later = plus(today(), 0, 400);
  const engine = require('../lib/conservation').conservation({
    ...opt,
    schedule: false,
    clock: () => new Date(later + 'T12:00:00'),
  });
  t.after(engine.stop);
  engine.run();
  const row = s.db.prepare("SELECT expires FROM extension_records WHERE kind='demande'").get();
  assert.ok(row && row.expires > later);
  assert.deepEqual(api.alerts(s, later), { late: 1, soon: 0 });
  await send('demande', { ...d, version: entry.version, action: 'clore', outcome: 'Réponse remise' });
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM extension_records WHERE kind='demande'").get().n, 0);
  const [closed] = (await send('state')).closed;
  assert.equal(closed.extended, true);
  assert.ok(!JSON.stringify(closed).includes(customerId));
  assert.deepEqual(api.alerts(s, later), { late: 0, soon: 0 });
});
