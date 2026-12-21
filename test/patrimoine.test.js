// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { today } = require('../lib/business');
const { plus } = require('../lib/conservation');
const { records } = require('../lib/dossiers');
const { service, offline, stamp } = require('../lib/patrimoine');
const stocks = require('../lib/stocks');
const now = today(),
  past = plus(now, 0, -12),
  next = plus(now, 0, 20);
const clientId = 'site',
  equipmentId = 'appareil',
  catalogId = 'modele',
  jobId = 'visite';
const job = {
  clientId,
  userId: 'interne',
  status: 'planned',
  date: now,
  time: '09:00',
  type: 'Maintenance',
  duration: 30,
  lines: [],
};
const review = { catalogId, known: now, parts: 'Disponibles', source: 'Fiche fictive' };
const article = {
  catalogId,
  title: 'Vérification fictive',
  body: 'Procédure autorisée',
  offline: true,
  validUntil: next,
};
const doc = {
  title: 'Fiche fictive',
  category: 'Notice',
  building: 'Bâtiment fictif',
  body: 'Texte de démonstration',
};
function setup(t, opts = {}) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  s.extensions = true;
  s.suite = opts.suite !== false;
  for (const id of ['responsable', 'interne', 'autre'])
    s.insert('users', { name: id, active: true, role: id === 'responsable' ? 'admin' : 'tech' }, id);
  s.insert('customers', { name: 'Compte fictif' }, 'compte');
  s.insert('clients', { customerId: 'compte', name: 'Site fictif', maintenanceMinutes: 30 }, clientId);
  s.insert('clients', { customerId: 'compte', name: 'Autre site fictif' }, 'autre-site');
  const model = { name: 'Élément fictif', brand: 'Fictif', model: 'D1' };
  s.insert('catalog', model, catalogId);
  s.insert('catalog', { ...model, model: 'D2' }, 'autre-modele');
  s.insert(
    'equipment',
    {
      ...model,
      clientId,
      catalogId,
      installed: plus(now, -16),
      serial: 'FICTIF-1',
      location: 'Pièce fictive',
      power: [{ kind: 'pile', ref: 'P1', qty: 3, replacementMonths: 12, source: 'Exemple fictif' }],
    },
    equipmentId,
  );
  s.insert('jobs', job, jobId);
  let actor = 'responsable';
  const log = [];
  const ctx = {
    database: s,
    signedIn: () => s.get('users', actor),
    security: { log: (...args) => log.push(args) },
    suspended: opts.suspended,
  };
  stocks.service(ctx);
  const route = service(ctx);
  s.db
    .exec(`INSERT INTO stock_items VALUES('pile','pile','P1','pile:P1','Fournisseur fictif','P',NULL,NULL,0,0,0);
 INSERT INTO stock_items VALUES('piece','piece','D1','piece:D1','Fournisseur fictif','D',NULL,NULL,0,0,0);
 INSERT INTO stock_balances VALUES('principal','pile',NULL,4);
 INSERT INTO stock_balances VALUES('pieces','piece',NULL,1);
 INSERT INTO stock_balances VALUES('mobile','pile','interne',1);`);
  async function request(path, b) {
    const req = Readable.from(b ? [Buffer.from(JSON.stringify(b))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = b ? 'POST' : 'GET';
    let data;
    await route(
      req,
      {
        writeHead(n) {
          assert.equal(n, 200);
        },
        end(v) {
          data = path.startsWith('loanpdf/') ? v : JSON.parse(v);
        },
      },
      '/api/patrimoine/' + path,
    );
    return data;
  }
  const state = () => request('state');
  const site = () => request('site/' + clientId);
  const post = async (path, b) => request(path, { version: (await state()).version, ...b });
  const local = async (path, b) => request(path, { version: (await site()).version, clientId, ...b });
  const r = records(s, 'patrimoine'),
    l = records(s, 'logistique');
  const lot = () =>
    l.insert('lot', {
      kind: 'pile',
      ref: 'P1',
      itemId: 'pile',
      qty: 3,
      code: 'LOT-FICTIF',
      used: 0,
      date: past,
    });
  return {
    s,
    r,
    l,
    log,
    lot,
    request,
    state,
    site,
    post,
    local,
    as: (id) => {
      actor = id;
    },
  };
}
test('F057 · seul un remplacement confirmé sur la ligne exécutée réinitialise son cycle à la clôture', async (t) => {
  const { s, local, as, r } = setup(t);
  const parc = records(s, 'parc');
  const cycle = (component) =>
    parc.insert(
      'cycle',
      { equipmentId, operation: 'Remplacer', component, base: past, months: 6 },
      { clientId },
    );
  const id = cycle('Batterie de secours'),
    other = cycle('Autre composant');
  as('interne');
  await local('cycle', { jobId, id, confirm: true });
  assert.equal(parc.get('cycle', id).base, past);
  stocks.close(
    s,
    { ...job, status: 'done', lines: [{ equipmentId, action: 'Remplacement confirmé' }] },
    jobId,
  );
  assert.equal(parc.get('cycle', id).base, now);
  assert.equal(parc.get('cycle', other).base, past);
  assert.equal(r.list('performed').length, 1);
});
test('F058 · aucune date de fin de support supposée sans source confirmée', async (t) => {
  const { state, post } = setup(t);
  await assert.rejects(post('model', { ...review, source: '', support: past }), { status: 400 });
  await post('model', review);
  assert.deepEqual((await state()).devices[0].alerts, []);
  await post('model', { ...review, sale: past, support: past, parts: 'Indisponibles' });
  assert.equal((await state()).devices[0].alerts.length, 3);
});
test('F059 · divergence entre version locale et référence datée à vérifier', async (t) => {
  const { post, local, state } = setup(t);
  await post('model', { ...review, firmware: 'FICTIF-2' });
  await local('device', { equipmentId, firmware: 'FICTIF-1', environment: 'Intérieur' });
  assert.deepEqual((await state()).devices[0].alerts, ['Version à vérifier']);
});
test('F060 · compatibilité non vérifiée explicite et contraintes requises', async (t) => {
  const { post, state } = setup(t);
  const target = { ...review, target: 'autre-modele' };
  await assert.rejects(post('model', target), { status: 400 });
  await post('model', { ...target, conditions: 'Vérifier la liaison' });
  const d = (await state()).devices[0];
  assert.match(d.candidate, /D2/);
  assert.equal(d.verified, false);
});
test('F061 · campagne individualisée sans doublon et exclusion des anciens titulaires', async (t) => {
  const { post, state, s } = setup(t);
  await post('model', { ...review, support: past });
  const choice = { catalogId, description: 'Étude de remplacement', confirm: true };
  await post('campaign', choice);
  assert.deepEqual((await state()).proposals[0].equipment, [equipmentId]);
  await assert.rejects(post('campaign', choice), { status: 409 });
  s.update('equipment', equipmentId, { ...s.get('equipment', equipmentId), formerOwner: true });
  await assert.rejects(post('campaign', { ...choice, description: 'Autre action' }), { status: 409 });
});
test('F062 · périodes et échantillons de fiabilité par génération et environnement', async (t) => {
  const { state, s, local } = setup(t);
  await local('device', { equipmentId, generation: 'Essai', environment: 'Extérieur' });
  s.insert('jobs', {
    ...job,
    status: 'done',
    date: past,
    lines: [{ equipmentId, checks: [{ state: 'defaut' }], replacement: {} }],
  });
  const h = (await state()).history[0];
  assert.match(h.label, /Essai · Extérieur/);
  assert.equal(h.defects, 1);
  assert.equal(h.replaced, 1);
  assert.equal(h.lives, 0);
  assert.equal(h.first, past);
  assert.equal(h.last, past);
});
test('F063 · projection par référence avec stock libre après réservation et commande attendue', async (t) => {
  const { state, s, l } = setup(t);
  s.db.exec("INSERT INTO stock_reservations VALUES('r','visite','pile',3)");
  l.insert('order', { expected: next, lines: [{ itemId: 'pile', qty: 2, received: 1 }] });
  const d = (await state()).demand[0];
  assert.deepEqual([d.scheduled, d.free, d.incoming, d.reserved, d.net], [3, 1, 1, 3, 1]);
  assert.equal(d.estimated, 0);
});
test('F064 · classement, version, cloisonnement des accès et révocation immédiate', async (t) => {
  const { site, local, as, request, log } = setup(t);
  await local('folder', doc);
  await local('folder', { ...doc, body: 'Seconde version' });
  assert.deepEqual(
    (await site()).docs.map((x) => x.revision),
    [1, 2],
  );
  as('interne');
  assert.deepEqual((await site()).docs, []);
  await assert.rejects(request('site/autre-site'), { status: 403 });
  await assert.rejects(local('grant', { userId: 'interne' }), { status: 403 });
  as('responsable');
  await local('grant', { userId: 'interne' });
  as('interne');
  assert.equal((await site()).docs.length, 2);
  as('responsable');
  await local('grant', { userId: 'interne' });
  as('interne');
  assert.equal((await site()).docs.length, 0);
  assert.ok(log.some((x) => x[1] === 'pat-grant'));
});
test('F065 · conservation du câblage et de sa précédente affectation après remplacement confirmé', async (t) => {
  const { site, local, s } = setup(t);
  const e = s.get('equipment', equipmentId);
  const wire = { equipmentId, cabinet: 'Coffret fictif', port: 'P1', cable: 'C1' };
  const { id } = await local('network', wire);
  s.update('equipment', equipmentId, { ...e, retiredOn: now });
  const next = s.insert('equipment', { ...e, id: undefined, model: 'D2', serial: 'FICTIF-2' });
  const updated = { ...wire, id, equipmentId: next };
  await assert.rejects(local('network', updated), { status: 400 });
  await local('network', { ...updated, confirm: true });
  const state = await site();
  assert.equal(state.history[0].cable, 'C1');
  assert.equal(state.links[0].equipmentId, next);
});
test('F066 · refus des adresses et ports en double par réseau ou coffret déclaré', async (t) => {
  const { local } = setup(t);
  const wire = { equipmentId, net: 'Réseau fictif', ip: '192.0.2.1', port: '1', cabinet: 'Essai' };
  await local('network', wire);
  await assert.rejects(local('network', { ...wire, port: '2' }), { status: 409 });
  await assert.rejects(local('network', { ...wire, net: 'Autre' }), { status: 409 });
  await local('network', { ...wire, net: 'Autre', cabinet: 'Autre' });
});
test('F067 · zone à vérifier après déplacement et masquée sans habilitation', async (t) => {
  const { site, local, s, as } = setup(t);
  await local('network', { equipmentId, zone: 'Test', area: 'A' });
  s.update('equipment', equipmentId, { ...s.get('equipment', equipmentId), location: 'B' });
  assert.equal((await site()).links[0].alert, true);
  as('interne');
  assert.deepEqual((await site()).links, []);
});
test('F068 · remise limitée aux versions autorisées sans plans internes ni adressage', async (t) => {
  const { local } = setup(t);
  const valid = { ...doc, shared: true, confirm: true };
  const { id } = await local('folder', valid);
  const internal = await local('folder', { ...doc, category: 'Plan' });
  await assert.rejects(local('folder', { ...valid, category: 'Schéma' }), { status: 400 });
  await assert.rejects(local('folder', { ...valid, body: '192.0.2.1' }), { status: 400 });
  await assert.rejects(local('export', { documents: [internal.id] }), { status: 409 });
  assert.match((await local('export', { documents: [id] })).content, /Texte de démonstration/);
  await local('folder', doc);
  await assert.rejects(local('export', { documents: [id] }), { status: 409 });
});
test('F069 · correction proposée par un technicien, publication réservée au responsable', async (t) => {
  const { as, local, site, post, state } = setup(t);
  const { id } = await post('article', article);
  as('interne');
  const { id: suggestionId } = await local('suggestion', { id, body: 'Correction' });
  await assert.rejects(post('article', article), { status: 403 });
  assert.equal((await site()).articles[0].revision, 1);
  as('responsable');
  await post('article', { ...article, suggestionId, body: 'Correction validée' });
  assert.equal((await site()).articles[0].revision, 2);
  assert.deepEqual((await state()).suggestions, []);
});
test('F070 · copie hors ligne limitée aux procédures habilitées, empreinte renouvelée au retrait', async (t) => {
  const { s, post, local } = setup(t);
  await post('article', article);
  await post('article', { ...article, title: 'En ligne', offline: false });
  await local('network', { equipmentId, net: 'Fictif', ip: '192.0.2.1' });
  const actor = s.get('users', 'interne');
  const tour = { items: [{ job: { id: jobId }, site: { id: clientId }, equipment: [{ id: equipmentId }] }] };
  const data = offline(s, actor, tour);
  assert.equal(data.docs.length, 1);
  assert.equal(data.stamp, stamp(s, actor));
  assert.doesNotMatch(JSON.stringify(data), /192\.0\.2|En ligne/);
  await post('article', { ...article, offline: false });
  assert.notEqual(stamp(s, actor), data.stamp);
  assert.equal(offline(s, actor, tour).docs.length, 0);
});
test('F071 · achats depuis les devis acceptés, réservations et livraisons sans doublons', async (t) => {
  const { s, l, state, post, as } = setup(t);
  require('../lib/gestion').init(s);
  s.db.prepare('INSERT INTO gestion_docs(id,clientId,number,data) VALUES(?,?,?,?)').run(
    'devis',
    clientId,
    'DEVIS-FICTIF',
    JSON.stringify({
      kind: 'devis',
      accepted: now,
      visitId: jobId,
      materials: [{ label: 'Fictif', qty: 5, ref: 'D1' }],
    }),
  );
  s.db.exec("INSERT INTO stock_reservations VALUES('r','visite','piece',1)");
  l.insert('order', { expected: next, lines: [{ itemId: 'piece', qty: 3, received: 1 }] });
  const d = await state();
  assert.equal(d.quotes[0].lines[0].buy, 2);
  const req = { id: 'devis', itemId: 'piece', expected: next, confirm: true };
  await post('order', req);
  assert.equal((await state()).quotes[0].lines[0].buy, 0);
  await assert.rejects(post('order', req), { status: 409 });
  as('interne');
  await assert.rejects(post('order', req), { status: 403 });
});
test('F072 · transfert et réservation au dépôt secondaire sans disponibilité anticipée', async (t) => {
  const { state, post } = setup(t);
  const { id: to } = await post('depot', { label: 'Réserve fictive' });
  const move = { from: 'principal', to, itemId: 'pile', qty: 3 };
  const { id } = await post('transfer', move);
  const level = async (place) =>
    (await state()).places.find((x) => x.id === place).levels.find((i) => i.id === 'pile');
  assert.equal((await level('principal')).free, 1);
  assert.equal((await level(to)).free, 0);
  assert.equal((await state()).transit[0].qty, 3);
  await post('receive', { id });
  await assert.rejects(post('receive', { id }), { status: 409 });
  await post('reserve', { itemId: 'pile', place: to, jobId, qty: 2 });
  assert.equal((await level(to)).held, 2);
  assert.equal((await level(to)).free, 1);
  await assert.rejects(post('transfer', { ...move, from: to, to: 'principal' }), { status: 409 });
});
test('F073 · passation et chargement transmis après deux confirmations personnelles', async (t) => {
  const { l, s, post, state, as } = setup(t);
  const place = l.insert('vehicle', { label: 'Véhicule fictif' });
  l.insert('driver', { vehicleId: place, userId: 'interne' });
  const { id } = await post('handover', { place, userId: 'autre', remarks: 'Écart fictif' });
  const accept = { id, confirm: true };
  await assert.rejects(post('accept', accept), { status: 403 });
  as('interne');
  assert.deepEqual((await state()).handovers[0].snapshot, [{ kind: 'pile', ref: 'P1', qty: 1 }]);
  await post('accept', accept);
  await assert.rejects(post('accept', accept), { status: 403 });
  as('autre');
  await post('accept', accept);
  assert.equal(l.list('driver')[0].userId, 'autre');
  assert.equal(stocks.availability(s, 'autre')[0].qty, 1);
  assert.equal(stocks.availability(s, 'interne').length, 0);
  assert.deepEqual((await state()).handovers, []);
});
test('F074 · inventaire bloqué après mouvement, même lorsque le stock retrouve sa quantité initiale', async (t) => {
  const { s, state, post } = setup(t);
  const count = { place: 'principal', itemId: 'pile', qty: 5 };
  const { id } = await post('inventory', count);
  const correction = { id, motif: 'Recomptage fictif', confirm: true };
  stocks.movement(s, 'entree', 'pile', 1);
  stocks.movement(s, 'sortie', 'pile', 1);
  await assert.rejects(post('adjust', correction), { status: 409 });
  await post('adjust', { ...correction, cancel: true });
  const second = await post('inventory', count);
  await post('adjust', { ...correction, id: second.id });
  assert.equal((await state()).items.find((i) => i.id === 'pile').free, 5);
});
test('F075 · code lot compatible et unique, aucun second débit lors du scan', async (t) => {
  const { s, l, lot, local, as } = setup(t);
  const id = lot();
  as('interne');
  const trace = { equipmentId, serial: 'LOT-FICTIF', qty: 1 };
  await assert.rejects(local('trace', { ...trace, serial: 'INCONNU' }), { status: 409 });
  await local('trace', trace);
  await assert.rejects(local('trace', trace), { status: 409 });
  assert.equal(l.get('lot', id).used, 1);
  assert.equal(stocks.availability(s, 'interne')[0].qty, 1);
  stocks.close(
    s,
    { ...job, status: 'done', lines: [{ equipmentId, changes: [{ kind: 'pile', ref: 'P1', qty: 1 }] }] },
    jobId,
  );
  assert.equal(stocks.availability(s, 'interne').length, 0);
});
test('F076 · rappel, quarantaine des dépôts et du véhicule, proposition de visite et retrait physique', async (t) => {
  const { state, lot, s, post, local } = setup(t);
  const id = lot();
  await local('trace', { equipmentId, serial: 'LOT-FICTIF', qty: 1 });
  const { id: place } = await post('depot', { label: 'Réserve fictive' });
  const move = await post('transfer', { from: 'principal', to: place, itemId: 'pile', qty: 2 });
  await post('receive', { id: move.id });
  await post('reserve', { jobId, place, itemId: 'pile', qty: 1 });
  await post('recall', { id, reason: 'Essai de rappel fictif' });
  const nowState = await state();
  assert.deepEqual(nowState.reservations, []);
  assert.equal(stocks.availability(s, 'interne').length, 0);
  await assert.rejects(post('reserve', { jobId, place, itemId: 'pile', qty: 1 }), { status: 409 });
  await assert.rejects(post('transfer', { from: place, to: 'principal', itemId: 'pile', qty: 1 }), {
    status: 409,
  });
  await assert.rejects(local('trace', { equipmentId, serial: 'LOT-FICTIF', qty: 1 }), { status: 409 });
  await post('reply', {
    id: nowState.traces[0].id,
    action: 'Visite proposée',
    date: next,
    note: 'À planifier',
  });
  const visit = s.get('jobs', (await state()).replies[0].jobId);
  assert.equal(visit.date, next);
  assert.ok(!visit.userId);
  await post('release', { id, place, qty: 2, confirm: true, proof: 'Retrait fictif' });
  assert.equal(stocks.availability(s, 'interne')[0].qty, 1);
});
test('F076 · le rappel d’un lot refuse sa pose sans bloquer la clôture d’une visite sur un autre lot', async (t) => {
  const { state, lot, s, l, post, local } = setup(t);
  const second = 'appareil-2';
  s.insert('equipment', { ...s.get('equipment', equipmentId), serial: 'FICTIF-2' }, second);
  const recalled = lot();
  const other = l.insert('lot', {
    kind: 'pile',
    ref: 'P1',
    itemId: 'pile',
    qty: 3,
    code: 'LOT-AUTRE',
    used: 0,
    date: past,
  });
  await local('trace', { equipmentId, serial: 'LOT-FICTIF', qty: 1 });
  await post('recall', { id: recalled, reason: 'Essai de rappel fictif' });
  await assert.rejects(local('trace', { equipmentId: second, serial: 'LOT-FICTIF', qty: 1 }), {
    status: 409,
  });
  await local('trace', { equipmentId: second, serial: 'LOT-AUTRE', qty: 1 });
  assert.equal(l.get('lot', other).used, 1);
  assert.equal(l.get('lot', recalled).used, 1);
  const touched = (await state()).traces;
  assert.deepEqual(
    touched.map((x) => [x.lotId, x.equipmentId, x.site]),
    [[recalled, equipmentId, 'Site fictif']],
  );
  stocks.close(
    s,
    {
      ...job,
      status: 'done',
      lines: [{ equipmentId: second, changes: [{ kind: 'pile', ref: 'P1', qty: 1 }] }],
    },
    jobId,
  );
  assert.equal(stocks.availability(s, 'interne').length, 0);
  const moved = s.db.prepare('SELECT action,qty FROM stock_movements WHERE jobId=?').all(jobId);
  assert.deepEqual(
    moved.map((x) => [x.action, x.qty]),
    [['consommation-rappel', 1]],
  );
});
const asset = { model: 'Fictif', serial: 'SERIE-FICTIVE' };
const loan = {
  clientId,
  due: next,
  condition: 'Test',
  confirm: true,
  signature: {
    name: 'Signataire fictif',
    strokes: [
      [
        [0, 0],
        [1, 1],
        [3, 6],
        [5, 18],
      ],
    ],
  },
};
test('F077 · prêt signé, bon PDF privé, série indisponible et archivage du retour', async (t) => {
  const { state, post, request, as } = setup(t);
  const { id } = await post('asset', asset);
  await assert.rejects(post('lend', { ...loan, id, signature: null }), { status: 400 });
  const lend = await post('lend', { id, ...loan });
  await assert.rejects(post('lend', { id, ...loan }), { status: 409 });
  const path = 'loanpdf/' + lend.id;
  assert.equal((await request(path)).toString('ascii', 0, 4), '%PDF');
  assert.ok(!(await state()).loans[0].ink);
  as('interne');
  await assert.rejects(request(path), { status: 403 });
  as('responsable');
  await post('repair', { id, action: 'retour', note: 'Retour physique' });
  assert.equal((await state()).loans[0].returned, now);
  assert.equal((await state()).assets[0].state, 'à contrôler');
});
test('F078 · diagnostic, devis et échange de série sans remise en circulation avant contrôle', async (t) => {
  const { post, state } = setup(t);
  const { id } = await post('asset', asset);
  const step = (action, b = {}) => post('repair', { id, action, note: 'Test', ...b });
  await assert.rejects(step('diagnostic'), { status: 409 });
  await step('envoi');
  await step('diagnostic');
  await step('devis', { cents: 0 });
  await step('réception', { serial: 'SERIE-FICTIVE-2' });
  assert.equal((await state()).assets[0].serial, 'SERIE-FICTIVE-2');
  await assert.rejects(post('lend', { ...loan, id }), { status: 409 });
  await assert.rejects(step('validation'), { status: 409 });
  await step('validation', { confirm: true });
  assert.equal((await state()).assets[0].state, 'disponible');
  assert.equal((await state()).repairs[3].serial, asset.serial);
});
test('Patrimoine · désactivation, suspension, changement de session et version dépassée', async (t) => {
  await assert.rejects(setup(t, { suite: false }).state(), { status: 403 });
  await assert.rejects(setup(t, { suspended: true }).state(), { status: 403 });
  const { state, post, as, request } = setup(t);
  const version = (await state()).version;
  await post('depot', { label: 'Réserve fictive' });
  await assert.rejects(post('depot', { label: 'Autre', version }), { status: 409 });
  const pending = request('article', { version: (await state()).version, ...article });
  as('interne');
  await assert.rejects(pending, { status: 403 });
});
test('Patrimoine · expiration des documents et effacement sur archivage du site', async (t) => {
  const { site, s, local } = setup(t);
  await local('folder', doc);
  s.db.prepare("UPDATE extension_records SET expires=? WHERE domain='patrimoine'").run(now);
  assert.equal((await site()).docs.length, 0);
  await local('network', { equipmentId, zone: 'Z' });
  s.update('clients', clientId, { ...s.get('clients', clientId), archivedOn: now });
  assert.equal(
    s.db.prepare("SELECT count(*) AS n FROM extension_records WHERE domain='patrimoine'").get().n,
    0,
  );
});
test('F074 · comptage d’une famille, contrôle du périmètre et validation indépendante', async (t) => {
  const { post, state } = setup(t);
  const data = { place: 'principal', kind: 'pile', counts: [{ itemId: 'piece', qty: 1 }] };
  await assert.rejects(post('inventorygroup', data), { status: 409 });
  await post('inventorygroup', { ...data, counts: [{ itemId: 'pile', qty: 7 }] });
  const d = await state();
  assert.equal(d.counts[0].measured, 7);
  assert.equal(d.items.find((i) => i.kind === 'pile').free, 4);
});
