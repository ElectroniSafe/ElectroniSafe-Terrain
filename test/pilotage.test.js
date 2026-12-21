// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const { mutate, today } = require('../lib/business');
const { plus } = require('../lib/conservation');
const { state, service } = require('../lib/pilotage');
const { plan, confirm } = require('../lib/interventions');
const { Readable } = require('node:stream');
function fixture(t) {
  const s = store(':memory:', () => ({
    company: 'Fictif',
    users: ['u0', 'u1', 'u2'].map((id) => ({
      id,
      name: id,
      role: id === 'u0' ? 'admin' : 'tech',
      active: true,
    })),
  }));
  t.after(() => s.db.close());
  const actor = s.get('users', 'u0'),
    log = [],
    security = { log: (...args) => log.push(args) };
  s.extensions = true;
  const site = (name, lat) => {
    const id = mutate(s, actor, 'clients', 'POST', null, {
      name,
      city: 'Chambéry',
      address: 'Adresse de test',
      maintenanceMinutes: 40,
    }).id;
    s.update('clients', id, { ...s.get('clients', id), lat, lng: 5.92 });
    return id;
  };
  const a = site('A', 45.56),
    b = site('B', 45.58),
    c = site('C', 45.68);
  const date = plus(today(), 0, 8 - new Date(today() + 'T12:00Z').getUTCDay());
  for (const id of ['u0', 'u1', 'u2'])
    require('../lib/departs').save(s, id, { lat: id === 'u2' ? 45.91 : 45.53, lng: 5.92 });
  const add = (clientId, fields = {}) =>
    s.atomic(() =>
      mutate(s, actor, 'jobs', 'POST', null, {
        clientId,
        userId: null,
        type: 'Maintenance',
        date,
        time: '09:00',
        duration: 30,
        status: 'planned',
        lines: [],
        ...fields,
      }),
    ).id;
  const preview = (b) => plan(s, actor, b);
  const apply = (input, o) =>
    s.atomic(() => confirm(s, actor, security, { input, userId: o.userId, stamp: o.stamp, confirm: true }));
  return { s, actor, security, log, date, a, b, c, add, preview, apply };
}
test('Urgence, calcul depuis le départ déclaré, pauses, habilitation, stock, refus du rejeu', (t) => {
  const { s, date, a, preview, apply } = fixture(t);
  const input = { kind: 'urgence', date, clientId: a, reason: 'Essai', duration: 30, after: '11:50' };
  const worker = {
    start: '08:00',
    end: '16:00',
    weekdays: [1],
    skills: ['video'],
    absence: [],
    breakStart: '12:00',
    breakEnd: '13:00',
  };
  s.set('contraintes.v1.worker.u1', JSON.stringify(worker));
  s.set(
    'contraintes.v1.site.' + a,
    JSON.stringify({ ...worker, parts: [], breakStart: undefined, breakEnd: undefined }),
  );
  const result = preview(input);
  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0].changes[0].time, '13:00');
  assert.equal(s.list('jobs').length, 0);
  assert.equal(preview({ ...input, part: 'indisponible', qty: 1 }).offers.length, 0);
  assert.equal(apply(input, result.offers[0]).count, 1);
  assert.throws(() => apply(input, result.offers[0]), { status: 409 });
  assert.equal(s.list('jobs')[0].type, 'Dépannage');
});
test('Regroupement volontaire, heure des visites fixes inchangée, nouveau calcul obligatoire si le planning change', (t) => {
  const { s, date, a, b, c, add, preview, apply } = fixture(t);
  const fixed = add(c, { userId: 'u1', time: '14:30' });
  const input = { kind: 'regrouper', date, ids: [add(a), add(b)], userId: 'u1', perKm: 0.5 };
  const o = preview(input).offers[0];
  assert.equal(o.changes.length, 2);
  assert.equal(o.after.work, 90);
  assert.equal(o.before.work, 30);
  assert.ok(o.after.cost > 0);
  assert.equal(s.get('jobs', input.ids[0]).userId, null);
  s.update('jobs', fixed, { ...s.get('jobs', fixed), duration: 40 });
  assert.throws(() => apply(input, o), { status: 409 });
  const next = preview(input).offers[0];
  assert.equal(apply(input, next).count, 2);
  assert.equal(s.get('jobs', fixed).time, '14:30');
  assert.equal(s.get('jobs', input.ids[1]).userId, 'u1');
});
test('Pilotage, bilans et simulations interdits aux techniciens, y compris si le compte change en cours de requête', async (t) => {
  const { s, actor, security } = fixture(t);
  let me = s.get('users', 'u1');
  const route = service({ database: s, security, signedIn: () => me });
  await assert.rejects(route({ method: 'GET' }, {}, '/api/pilotage/state'), { status: 403 });
  const req = Readable.from([Buffer.from('{}')]);
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json' };
  const tech = me;
  me = actor;
  const response = route(req, {}, '/api/pilotage/apply');
  me = tech;
  await assert.rejects(response, { status: 403 });
});
test('Tableau de bord, retards et alertes de facturation sans double compte des pièces facturées', (t) => {
  const { s, a, b, add } = fixture(t);
  require('../lib/facturation').init(s);
  const j = add(a, { date: plus(today(), 0, -1), userId: 'u1', status: 'done', summary: 'Exemple fictif' });
  add(b, { date: plus(today(), 0, -2) });
  const summary = state(s);
  assert.equal(summary.cards.late.length, 1);
  assert.equal(summary.candidates.length, 1);
  assert.equal(summary.cards.unbilled.length, 1);
  s.db
    .prepare(
      'INSERT INTO billing_docs (id,clientId,customerId,day,number,reference,data,pdf) VALUES (?,?,?,?,?,?,?,?)',
    )
    .run(
      'facture',
      a,
      s.get('clients', a).customerId,
      today(),
      'FICTIF',
      'visite/' + j,
      JSON.stringify({ number: 'FICTIF', reference: 'visite/' + j, total: 3000, due: plus(today(), 0, -2) }),
      Buffer.from('PDF fictif'),
    );
  assert.equal(state(s).cards.unbilled.length, 0);
  assert.equal(state(s).cards.unpaid[0].balance, 3000);
});
test('Un défaut récent suggère la durée du site et une intervention ouverte interdit la seconde affectation', (t) => {
  const { s, date, a, preview, apply } = fixture(t);
  const equipmentId = s.insert('equipment', {
    clientId: a,
    name: 'Équipement fictif',
    kind: 'Alarme',
    power: [],
  });
  const now = Date.now();
  const { apply: receive } = require('../lib/liaison');
  receive(s, { events: [{ equipmentId, kind: 'liaison', at: now, value: true }] }, now);
  const alerts = state(s).candidates;
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].duration, 40);
  const b = { kind: 'regrouper', date, ids: [alerts[0].id], userId: 'u1' };
  assert.equal(apply(b, preview(b).offers[0]).count, 1);
  assert.equal(s.list('jobs')[0].duration, 40);
  assert.equal(state(s).candidates.length, 0);
  assert.throws(() => preview({ ...b, userId: 'u2' }), { status: 409 });
});
test('Le suivi SAV et son dépannage avancent ensemble, le dossier ne peut pas être replanifié', (t) => {
  const { s, date, a, b, preview, apply, add } = fixture(t);
  require('../lib/controles').service({ database: s });
  const originId = add(a, {
    date: plus(today(), 0, -1),
    userId: 'u1',
    status: 'done',
    summary: 'Exemple fictif',
  });
  const origin = s.get('jobs', originId);
  s.update('jobs', originId, {
    ...origin,
    lines: [{ equipmentId: 'fictif', checks: [{ id: 'essai', label: 'Contrôle', note: 'Fictif' }] }],
  });
  s.db
    .prepare('INSERT INTO service_cases(id,originId,equipmentId,checkId,data) VALUES(?,?,?,?,?)')
    .run(
      'demo',
      originId,
      'fictif',
      'essai',
      JSON.stringify({ stage: 'ouvert', priority: 'urgente', history: [], part: '', quote: '' }),
    );
  const input = {
    kind: 'urgence',
    caseId: 'demo',
    clientId: a,
    date,
    duration: 20,
    reason: 'Essai',
    userId: 'u1',
  };
  assert.equal(state(s).cards.urgent.length, 1);
  s.db.prepare("UPDATE service_cases SET data=json_set(data,'$.part','FICTIF') WHERE id='demo'").run();
  assert.equal(preview(input).offers.length, 0);
  s.db.prepare("UPDATE service_cases SET data=json_set(data,'$.part','') WHERE id='demo'").run();
  assert.throws(() => preview({ ...input, clientId: b }), { status: 409 });
  const offer = preview(input).offers[0];
  assert.equal(apply(input, offer).count, 1);
  const row = s.db.prepare('SELECT * FROM service_cases WHERE id=?').get('demo');
  assert.equal(JSON.parse(row.data).stage, 'planifie');
  assert.equal(s.get('jobs', row.workId).type, 'Dépannage');
  assert.throws(() => preview(input), { status: 409 });
});
