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
        j.hourlyRate === 105 && j.userId === contract.visitUserId && j.duration === 45 && j.time === '09:00',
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
  assert.throws(() => write('contracts', { ...contract, hourlyRate: 0.555 }), /centime/);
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
