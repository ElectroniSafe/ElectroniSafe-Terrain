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
    minuteRate: 1.75,
    automatic: true,
    firstVisit: '2099-01-10',
    visitTime: '09:00',
    visitDuration: 45,
    visitUserId: technician.id,
  };
  const visit = {
    clientId: 'c0',
    userId: technician.id,
    status: 'planned',
    date: now,
    time: '00:05',
    duration: 10,
    type: 'Maintenance',
    minuteRate: 1.75,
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

test('le contrat remplit le planning sans doublon et préserve les reports manuels', (t) => {
  const { s, write, contract } = fixture(t);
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
    all().every(
      (j) =>
        j.minuteRate === 1.75 && j.userId === contract.visitUserId && j.duration === 45 && j.time === '09:00',
    ),
  );
  write('jobs', { ...all()[0], date: '2099-01-15', notes: 'Report accepté.' });
  write('contracts', { ...s.get('contracts', id), paid: false });
  assert.equal(all().length, 2);
  write('contracts', { ...s.get('contracts', id), visits: 4 });
  assert.deepEqual(
    all().map((j) => j.date),
    ['2099-01-15', '2099-04-10', '2099-07-10', '2099-10-10'],
  );
  assert.equal(all()[0].notes, 'Report accepté.');
  write('contracts', { ...s.get('contracts', id), automatic: false });
  assert.equal(all().length, 4);
});

test('un conflit sur la deuxième visite annule toute la transaction', (t) => {
  const { s, write, contract, visit } = fixture(t);
  write('jobs', { ...visit, date: '2099-07-10', time: '09:05' });
  const previous = s.list('jobs').length;
  assert.throws(() => write('contracts', contract), /Conflit le 10\/07\/2099/);
  assert.equal(s.list('jobs').length, previous);
  assert.equal(
    s.list('contracts').some((c) => c.number === contract.number),
    false,
  );
  assert.throws(() => write('contracts', { ...contract, visits: 0 }), /au moins une visite/);
  assert.throws(() => write('contracts', { ...contract, minuteRate: 0.555 }), /centime/);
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
  assert.throws(() => tech({ minuteRate: 1 }), /tarif/);
  assert.throws(
    () => write('jobs', { ...jobForTech(second), status: 'active' }, technician),
    /autre chronomètre/,
  );
  assert.throws(() => write('jobs', { ...s.get('jobs', id), minuteRate: 2 }), /figés/);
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
  assert.equal(jobForTech(id).minuteRate, undefined);
  assert.equal(jobForTech(id).timer.amountCents, undefined);
});

test('la clôture arrête le décompte, une minute exacte coûte une minute', (t) => {
  const { s, write, visit } = fixture(t);
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const { id } = write('jobs', { ...visit, status: 'active', minuteRate: 1.05 });
  clock += 60000;
  write('jobs', { ...s.get('jobs', id), status: 'done', summary: 'Terminé.' });
  const timer = s.get('jobs', id).timer;
  assert.equal(timer.elapsedMs, 60000);
  assert.equal(timer.billedMinutes, 1);
  assert.equal(timer.amountCents, 105);
  assert.equal(timer.runningSince, null);
});
