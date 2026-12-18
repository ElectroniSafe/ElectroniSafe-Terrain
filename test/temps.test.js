// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calendar } = require('../public/temps');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const seed = require('../seed');

function fixture(t) {
  const s = store(':memory:', seed);
  t.after(() => s.db.close());
  const admin = s.get('users', 'u0'),
    technician = s.get('users', 'u1');
  const write = (entity, body, who = admin) =>
    s.atomic(() => mutate(s, who, entity, body.id ? 'PUT' : 'POST', body.id, body));
  const jobForTech = (id) => state(s, technician, false).jobs.find((j) => j.id === id);
  const now = s.list('jobs').find((j) => j.status === 'active').date;
  const contract = {
    clientId: 'c0',
    number: 'TEST-SERIE',
    start: '2099-01-01',
    end: '2099-12-31',
    visits: 2,
    paid: true,
    amount: 45,
    hourlyRate: 105,
    automatic: true,
    firstVisit: '2099-01-10',
    visitTime: '09:00',
    visitDuration: 45,
  };
  const visit = {
    clientId: 'c0',
    userId: technician.id,
    status: 'planned',
    date: now,
    time: '00:05',
    duration: 10,
    type: 'Maintenance',
    hourlyRate: 105,
  };
  return { s, write, jobForTech, technician, contract, visit };
}

test('la cadence respecte les fins de mois, les années bissextiles et les rendez-vous déjà pris', () => {
  const rule = { start: '2028-01-01', end: '2028-05-01', firstVisit: '2028-01-31', visits: 12 };
  const get = (linked, today = rule.start) => calendar(rule, linked, today).dates;
  assert.deepEqual(get([]), ['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30']);
  assert.deepEqual(
    get([
      { type: 'Maintenance', date: '2028-03-28' },
      { type: 'Maintenance', date: '2028-04-30' },
    ]),
    ['2028-01-31', '2028-02-29'],
  );
  assert.deepEqual(get([{ type: 'Installation', date: '2028-04-30' }], '2028-04-01'), ['2028-04-30']);
  assert.equal(calendar({ ...rule, visits: 2, end: '2029-01-31' }, [], rule.start).dates.length, 2);
  assert.equal(calendar({ ...rule, visits: 5, end: '2030-01-31' }, [], rule.start).dates.length, 10);
  assert.match(calendar({ ...rule, visits: 365, end: '2040-01-01' }, [], rule.start).error, /732 visites/);
});

test('le contrat crée des échéances sans affectation et préserve les rendez-vous déjà attribués', (t) => {
  const { s, write, contract, technician, jobForTech } = fixture(t);
  const { id } = write('contracts', contract);
  const all = () =>
    s
      .list('jobs')
      .filter((j) => j.contractId === id)
      .sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(
    all().map((j) => j.date),
    ['2099-01-10', '2099-07-10'],
  );
  assert.ok(
    all().every((j) => j.hourlyRate === 105 && j.userId === null && j.duration === 45 && j.time === '09:00'),
  );
  assert.equal(jobForTech(all()[0].id), undefined);
  write('jobs', { ...all()[0], userId: technician.id, date: '2099-01-15', notes: 'Report accepté.' });
  write('contracts', { ...s.get('contracts', id), paid: false });
  assert.equal(all().length, 2);
  write('contracts', { ...s.get('contracts', id), visits: 4 });
  assert.deepEqual(
    all().map((j) => j.date),
    ['2099-01-15', '2099-04-10', '2099-07-10', '2099-10-10'],
  );
  assert.equal(all()[0].notes, 'Report accepté.');
  assert.equal(all()[0].userId, technician.id);
  assert.ok(
    all()
      .slice(1)
      .every((j) => j.userId === null),
  );
  write('contracts', { ...s.get('contracts', id), automatic: false });
  assert.equal(all().length, 4);
});

test('le contrôle de disponibilité intervient à l’affectation, même avec un ancien formulaire', (t) => {
  const { s, write, contract, visit, technician } = fixture(t);
  write('jobs', { ...visit, date: '2099-07-10', time: '09:05' });
  assert.throws(() => write('contracts', { ...contract, visits: 0 }), /au moins une visite/);
  assert.throws(() => write('contracts', { ...contract, hourlyRate: 0.555 }), /centime/);
  const { id, scheduled } = write('contracts', { ...contract, visitUserId: technician.id });
  assert.equal(s.get('contracts', id).visitUserId, undefined);
  assert.equal(scheduled.length, 2);
  const j = s.get('jobs', scheduled[1]);
  assert.equal(j.userId, null);
  assert.throws(() => write('jobs', { ...j, userId: technician.id }), /déjà une intervention/);
  assert.deepEqual(s.get('jobs', j.id), j);
  write('jobs', { ...j, time: '10:00', userId: technician.id });
  assert.equal(s.get('jobs', j.id).userId, technician.id);
});

test('ancien contrat, conservation des affectations et prochaine échéance sans intervenant', (t) => {
  const { s, write, contract, visit, technician } = fixture(t);
  const id = s.insert('contracts', { ...contract, visitUserId: technician.id });
  const old = s.insert('jobs', { ...visit, date: contract.firstVisit, contractId: id });
  const before = s.get('jobs', old);
  s.atomic(() => require('../lib/temps').migrate(s.db));
  assert.equal(s.get('contracts', id).visitUserId, undefined);
  assert.deepEqual(s.get('jobs', old), before);
  const { scheduled } = write('contracts', { ...s.get('contracts', id), visits: 3 });
  assert.equal(scheduled.length, 2);
  assert.ok(scheduled.every((ref) => s.get('jobs', ref).userId === null));
  assert.deepEqual(s.get('jobs', old), before);
});

test('seul le responsable peut voir, attribuer ou remettre en attente une maintenance', (t) => {
  const { s, write, visit, jobForTech, technician } = fixture(t);
  const { assign, canReadJob } = require('../lib/droits');
  const { read } = require('../lib/perimetre');
  const audit = require('../lib/securite').security({ database: s, env: {} });
  s.atomic(() =>
    assign(s, audit, s.get('users', 'u0'), technician.id, { profile: 'chef', overrides: {}, version: 0 }),
  );
  const request = { ...visit, userId: null };
  assert.throws(() => write('jobs', request, technician), { status: 403 });
  const { id } = write('jobs', request);
  const job = s.get('jobs', id);
  assert.equal(jobForTech(id), undefined);
  assert.equal(canReadJob(s, technician, job), false);
  assert.throws(() => read(s, technician, '/api/planning/' + id), { status: 403 });
  assert.throws(() => write('jobs', { ...job, userId: technician.id }, technician), { status: 403 });
  write('jobs', { ...job, userId: technician.id });
  assert.equal(jobForTech(id).userId, technician.id);
  assert.throws(() => write('jobs', { ...jobForTech(id), userId: null }, technician), { status: 403 });
  write('jobs', { ...s.get('jobs', id), userId: null });
  assert.equal(jobForTech(id), undefined);
  assert.throws(() => write('jobs', { ...job, userId: technician.id }), { status: 409 });
});

test('une échéance en attente ne peut ni recevoir des travaux ni être démarrée ou clôturée', (t) => {
  const { s, write, visit, technician } = fixture(t);
  const { id } = write('jobs', { ...visit, userId: null, hourlyRate: 0 });
  const job = s.get('jobs', id);
  for (const patch of [
    { type: 'Installation' },
    { status: 'active' },
    { status: 'done', summary: 'Terminé' },
    { status: 'active', userId: technician.id },
    { lines: [{ equipmentId: 'essai', action: 'Travaux' }] },
    { timerAction: 'start' },
  ])
    assert.throws(() => write('jobs', { ...job, ...patch }), /Affectez-la/);
  const before = s.list('equipment').length;
  assert.throws(
    () =>
      write('equipment', {
        installJobId: id,
        clientId: visit.clientId,
        name: 'Essai',
        kind: 'Alarme',
      }),
    { status: 409 },
  );
  assert.equal(s.list('equipment').length, before);
  assert.deepEqual(s.get('jobs', id), job);
  const started = write('jobs', { ...visit, status: 'active' });
  assert.throws(
    () =>
      write('jobs', {
        ...s.get('jobs', started.id),
        userId: null,
        status: 'planned',
        timer: undefined,
      }),
    /Affectez-la/,
  );
});

test('le départ d’un intervenant est possible après remise en attente de sa visite', (t) => {
  const { s, write, visit, contract } = fixture(t);
  const who = s.insert('users', { ...s.get('users', 'u1'), email: 'essai@example.org' });
  const disable = () => write('users', { ...s.get('users', who), active: false });
  const { id } = write('jobs', { ...visit, userId: who });
  write('contracts', { ...contract, visitUserId: who });
  assert.throws(disable, /Réattribuez/);
  write('jobs', { ...s.get('jobs', id), userId: null });
  disable();
  assert.equal(s.get('users', who).active, false);
  assert.throws(() => write('jobs', { ...s.get('jobs', id), userId: who }), /actif/);
});

test('durées prévisionnelles par site, des visites manuelles aux échéances et aux recommandations', (t) => {
  const { s, write, visit, contract } = fixture(t);
  const site = s.get('clients', visit.clientId);
  s.update('clients', site.id, { ...site, installationMinutes: 155, maintenanceMinutes: 70 });
  const create = (type, time, duration) => {
    const { id } = write('jobs', { ...visit, type, time, duration, date: '2098-01-10' });
    return s.get('jobs', id).duration;
  };
  assert.equal(create('Maintenance', '06:00'), 70);
  assert.equal(create('Installation', '08:00'), 155);
  assert.equal(create('Dépannage', '11:00'), 60);
  assert.equal(create('Maintenance', '13:00', 25), 25);
  const { scheduled } = write('contracts', contract);
  assert.ok(scheduled.every((id) => s.get('jobs', id).duration === 70));
  const { id, followup } = write('jobs', {
    ...visit,
    type: 'Installation',
    hourlyRate: 0,
    status: 'done',
    summary: 'Pose',
    duration: 155,
    next: '2100-01-10',
  });
  const pending = s.get('jobs', followup);
  assert.equal(pending.duration, 70);
  assert.equal(pending.type, 'Maintenance');
  assert.equal(pending.userId, null);
  assert.equal(pending.followupId, id);
  assert.equal(pending.date, '2100-01-10');
  assert.equal(pending.contractId, '');
  write('jobs', { ...pending, date: '2100-01-05', userId: 'u2' });
  assert.equal(s.get('jobs', followup).followupId, id);
  assert.throws(
    () => write('jobs', { ...visit, followupId: id, userId: null, date: '2100-01-10' }),
    /déjà été planifiée/,
  );
});

test('une maintenance existante couvre la recommandation sans doubler une échéance du contrat', (t) => {
  const { s, write, visit, contract } = fixture(t);
  const { scheduled } = write('contracts', contract);
  const done = { ...visit, hourlyRate: 0, status: 'done', summary: 'Contrôle', next: contract.firstVisit };
  assert.equal(write('jobs', done).followup, undefined);
  assert.equal(
    s.list('jobs').filter((j) => j.clientId === visit.clientId && j.date >= done.next).length,
    scheduled.length,
  );
  const report = s.insert('jobs', { ...done, next: '2100-01-10' });
  const { id } = write('jobs', { ...visit, userId: null, date: '2100-01-03', followupId: report });
  assert.equal(s.get('jobs', id).followupId, report);
  assert.throws(
    () => write('jobs', { ...visit, userId: null, clientId: 'c1', followupId: report }),
    /invalide/,
  );
});

test('temps facturable réel, pauses hors décompte, arrondi total et confidentialité', (t) => {
  const { s, write, jobForTech, technician, visit } = fixture(t);
  const { id } = write('jobs', visit);
  const { id: second } = write('jobs', { ...visit, time: '01:00' });
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const tech = (patch) => write('jobs', { ...jobForTech(id), ...patch }, technician);
  assert.throws(() => tech({ status: 'done', summary: 'Test' }), /Démarrez le chronomètre/);
  tech({ status: 'active' });
  assert.throws(() => tech({ hourlyRate: 1 }), /tarif/);
  assert.throws(
    () => write('jobs', { ...jobForTech(second), status: 'active' }, technician),
    /autre chronomètre/,
  );
  assert.throws(() => write('jobs', { ...s.get('jobs', id), hourlyRate: 2 }), /figés/);
  clock += 33000;
  tech({ timerAction: 'pause', timer: { elapsedMs: 9999999999 } });
  clock += 300000;
  assert.equal(jobForTech(id).timer.elapsedMs, 33000);
  tech({ timerAction: 'resume' });
  clock += 27001;
  tech({ timerAction: 'stop' });
  assert.throws(() => tech({ timerAction: 'resume' }), /pas en pause/);
  clock += 180000;
  tech({ status: 'done', summary: 'Terminé.' });
  const result = s.get('jobs', id);
  assert.equal(result.timer.elapsedMs, 60001);
  assert.equal(result.timer.billedMinutes, 2);
  assert.equal(result.timer.amountCents, 350);
  assert.equal(result.timer.state, 'stopped');
  assert.equal(jobForTech(id).hourlyRate, undefined);
  assert.equal(jobForTech(id).timer.amountCents, undefined);
});

test('la clôture arrête le décompte, une minute à 63 € de l’heure coûte 1,05 €', (t) => {
  const { s, write, visit } = fixture(t);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const { id } = write('jobs', { ...visit, status: 'active', hourlyRate: 63 });
  clock += 60000;
  write('jobs', { ...s.get('jobs', id), status: 'done', summary: 'Terminé.' });
  const timer = s.get('jobs', id).timer;
  assert.equal(timer.elapsedMs, 60000);
  assert.equal(timer.billedMinutes, 1);
  assert.equal(timer.amountCents, 105);
  assert.equal(timer.runningSince, null);
});

test('tarif horaire du contrat, estimation du chrono et confidentialité du rapport à l’écran', () => {
  const source = require('node:fs').readFileSync(require.resolve('../public/temps'), 'utf8');
  const detail = {};
  const panel = {
    classList: { toggle() {} },
    querySelector: (key) => (key === '.time-detail' ? detail : { addEventListener() {} }),
  };
  const context = {
    admin: true,
    document: { querySelector: () => panel },
    setInterval() {},
    byId: () => ({ hourlyRate: 79.99 }),
    field: (...args) => args.join(' '),
    many: String,
    money: (n) => n.toFixed(2) + ' €',
    can: () => true,
  };
  const ui = require('node:vm').runInNewContext(source + '\nTemps;', context);
  const form = ui.fields('jobs', { contractId: 'contrat' });
  assert.match(form, /hourlyRate Tarif horaire HT .*79\.99 number/);
  assert.match(form, /step="0.01"/);
  const job = {
    status: 'active',
    hourlyRate: 79.99,
    timer: { state: 'paused', elapsedMs: 1800000, billedMinutes: 30, amountCents: 4000 },
  };
  ui.bind(job);
  assert.match(detail.textContent, /40\.00 € HT · 79\.99 €\/h HT/);
  assert.match(ui.report(job), /79\.99 €\/h HT · 40\.00 € HT/);
  context.admin = false;
  context.can = () => false;
  ui.bind(job);
  assert.equal(ui.fields('jobs', job), '');
  assert.doesNotMatch(detail.textContent + ui.report(job), /€/);
});

test('tarif horaire au prorata, un seul arrondi monétaire sur toute la visite', (t) => {
  const { s, write, visit } = fixture(t);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  for (const [hourlyRate, minutes, expected] of [
    [90, 15, 2250],
    [80, 3, 400],
    [79.99, 30, 4000],
    [79.99, 60, 7999],
    [79.99, 75, 9999],
    [0.01, 30, 1],
    [0, 60, 0],
  ]) {
    const { id } = write('jobs', { ...visit, status: 'active', hourlyRate });
    clock += minutes * 60000;
    write('jobs', { ...s.get('jobs', id), status: 'done', summary: 'Test horaire' });
    const timer = s.get('jobs', id).timer;
    assert.equal(timer.amountCents, expected, `${hourlyRate} €/h sur ${minutes} minutes`);
    assert.equal(timer.billedMinutes, hourlyRate ? minutes : 0);
  }
});

test('la migration convertit chaque tarif une seule fois sans recalculer les rapports', (t) => {
  const { s, visit, contract } = fixture(t);
  const old = { ...visit };
  delete old.hourlyRate;
  const timer = {
    elapsedMs: 180000,
    runningSince: null,
    state: 'stopped',
    billedMinutes: 3,
    amountCents: 87,
  };
  const cid = s.insert('contracts', { ...contract, hourlyRate: undefined, minuteRate: 1.75 });
  const closed = s.insert('jobs', { ...old, minuteRate: 0.29, timer, status: 'done' });
  const planned = s.insert('jobs', { ...old, minuteRate: 0, contractId: cid });
  const active = s.insert('jobs', {
    ...old,
    minuteRate: 1.05,
    status: 'active',
    timer: { ...timer, state: 'paused', amountCents: 315 },
  });
  const newer = s.insert('jobs', { ...visit, hourlyRate: 79.99, minuteRate: 1 });
  for (let i = 0; i < 2; i++) {
    s.atomic(() => require('../lib/temps').migrate(s.db));
    const updated = s.get('contracts', cid);
    assert.equal(updated.hourlyRate, 105);
    assert.equal(updated.amount, contract.amount);
    assert.equal(updated.minuteRate, undefined);
    for (const [id, rate] of [
      [closed, 17.4],
      [planned, 0],
      [active, 63],
      [newer, 79.99],
    ]) {
      const job = s.get('jobs', id);
      assert.equal(job.hourlyRate, rate);
      assert.equal(job.minuteRate, undefined);
      assert.equal(job.version, 1);
    }
    assert.deepEqual(s.get('jobs', closed).timer, timer);
    assert.equal(s.get('jobs', active).timer.amountCents, 315);
  }
});

test('un ancien formulaire ne peut pas écraser le tarif horaire', (t) => {
  const { s, write, contract, visit } = fixture(t);
  for (const [table, body] of [
    ['contracts', contract],
    ['jobs', visit],
  ]) {
    const { id } = write(table, body);
    const previous = s.get(table, id);
    assert.throws(() => write(table, { ...previous, hourlyRate: undefined, minuteRate: 0 }), { status: 409 });
    assert.deepEqual(s.get(table, id), previous);
  }
});
