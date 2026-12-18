'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { store } = require('../lib/store');
const { security } = require('../lib/securite');
const { state, mutate } = require('../lib/business');
const { conservation, defaults, deadline, plus } = require('../lib/conservation');
const vault = require('../lib/coffre');
function setup(t, disk = false) {
  const dir = mkdtempSync(join(tmpdir(), 'terrain-retention-'));
  const filename = disk ? join(dir, 'essai.sqlite') : ':memory:';
  const s = store(filename),
    db = s.db;
  const admin = { id: 'boss', role: 'admin', active: true, name: 'Responsable' },
    worker = { id: 'worker', role: 'tech', active: true, name: 'Technicien' };
  s.insert('users', admin, admin.id);
  s.insert('users', worker, worker.id);
  s.insert('customers', { name: 'Titulaire' }, 'owner');
  s.insert(
    'clients',
    { customerId: 'owner', name: 'Site expiré', contact: 'Contact technique', notes: 'à retirer' },
    'past',
  );
  s.insert('clients', { customerId: 'owner', name: 'Autre site' }, 'current');
  s.insert(
    'contracts',
    { clientId: 'current', start: '2020-01-01', end: '2060-01-01', number: 'encours' },
    'active',
  );
  s.insert(
    'contracts',
    {
      clientId: 'past',
      start: '2019-01-01',
      end: '2020-01-01',
      number: 'historique',
      amount: 157,
      paid: true,
    },
    'bill',
  );
  s.insert('equipment', { clientId: 'past', name: 'Centrale', serial: 'AB' }, 'device');
  const picture = randomUUID();
  const day = '2020-06-30';
  s.insert(
    'jobs',
    {
      date: day,
      userId: worker.id,
      status: 'done',
      clientId: 'past',
      type: 'Installation',
      contractId: 'bill',
      lines: [{ equipmentId: 'device', photos: ['/api/photos/' + picture] }],
      snapshot: {
        client: { id: 'past', name: 'Site expiré' },
        user: worker,
        equipment: [{ id: 'device' }],
        closedAt: '2020-07-02T12:00:00Z',
      },
    },
    'report',
  );
  s.atomic(() =>
    db
      .prepare('INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,?,?,?)')
      .run(picture, 'report', 'device', vault.writePhoto(db, picture, Buffer.from([1, 2, 3]))),
  );
  db.prepare("INSERT INTO receipts(id,ink,recipient) VALUES ('report','{}','exemple')").run();
  const audit = security({ database: s, env: {} });
  let dayNow = '2023-06-01',
    closed = false;
  const service = () =>
    conservation({
      database: s,
      security: audit,
      clock: () => new Date(dayNow + 'T12:00:00'),
      schedule: false,
    });
  const engine = service();
  const stop = () => {
    if (!closed) {
      closed = true;
      engine.stop();
      db.close();
    }
  };
  t.after(() => {
    stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const apply = (kind, body) => engine.execute(admin, kind, body);
  const enable = () => apply('policy', { ...defaults, automatic: true });
  const setDay = (when) => {
    dayNow = when;
  };
  return { s, db, admin, worker, engine, stop, apply, setDay, enable, filename, picture };
}
test('durées prudentes, calendrier civil et clôture comptable décalée', (t) => {
  const { engine, apply, setDay, worker } = setup(t);
  assert.deepEqual(engine.plan().policy, defaults);
  assert.equal(plus('2024-01-31', 1), '2024-02-29');
  assert.equal(deadline('2020-07-01', 6, 10), '2031-07-01');
  assert.equal(deadline('2020-06-30', 6, 10), '2030-07-01');
  for (const policy of [
    { reportYears: 9 },
    { clientMonths: 0 },
    { photoMonths: 1.2 },
    { yearEndMonth: 13 },
    { automatic: 'oui' },
  ])
    assert.throws(() => apply('policy', { ...defaults, ...policy }));
  assert.throws(() => engine.execute(worker, 'policy', defaults), { status: 403 });
  setDay('2023-07-02');
  assert.equal(engine.run(), 0);
  apply('policy', { ...defaults, automatic: true });
  assert.equal(engine.plan().due.find((r) => r.type === 'photos').day, '2023-08-01');
  assert.equal(engine.run(), 0);
});
test('effacement quotidien, conservation comptable, site voisin intact, reprise sur disque', (t) => {
  const { s, db, admin, worker, engine, stop, setDay, enable, filename, picture } = setup(t, true);
  const other = s.get('clients', 'current');
  enable();
  setDay('2023-07-01');
  assert.equal(engine.run(), 0);
  assert.equal(engine.plan().due.find((r) => r.type === 'photos').day, '2023-07-02');
  setDay('2023-07-02');
  assert.equal(engine.run(), 2);
  assert.equal(engine.run(), 0);
  assert.equal(s.get('clients', 'past').archivedOn, '2023-07-02');
  assert.deepEqual(s.get('clients', 'current'), other);
  assert.equal(s.get('customers', 'owner').name, 'Titulaire');
  assert.equal(s.get('contracts', 'bill').amount, 157);
  const receipt = db.prepare('SELECT * FROM receipts').get();
  assert.equal(receipt.ink, '{}');
  assert.equal(receipt.recipient, '');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM photos').get().n, 0);
  assert(!existsSync(join(filename + '.photos', picture + '.photo')));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM equipment').get().n, 0);
  assert.equal(state(s, worker, false).jobs.length, 0);
  const visible = state(s, admin, false);
  assert.equal(visible.clients.length, 1);
  assert.equal(visible.contracts.length, 1);
  assert.deepEqual(visible.jobs[0].lines[0].removedPhotos, { count: 1, day: '2023-07-02' });
  assert.throws(() =>
    mutate(s, admin, 'equipment', 'POST', null, { clientId: 'past', kind: 'Autre', name: 'X' }),
  );
  const logs = db.prepare("SELECT resource,target FROM audit_log WHERE action='erase' ORDER BY id").all();
  assert.deepEqual(
    logs.map((r) => [r.resource, r.target]),
    [
      ['photos', 'report'],
      ['clients', 'past'],
    ],
  );
  assert(!JSON.stringify(logs).includes('Site expiré'));
  stop();
  const reloaded = store(filename);
  try {
    assert.equal(reloaded.list('customers').length, 1);
    assert.equal(reloaded.list('jobs').length, 1);
    assert.equal(reloaded.list('clients').filter((c) => !c.archivedOn).length, 1);
  } finally {
    reloaded.db.close();
  }
});
test('garder avec motif journalisé, renouveler et effacer après le report', (t) => {
  const { s, db, apply, engine, setDay, enable } = setup(t);
  enable();
  setDay('2023-06-03');
  const entry = engine.plan().due.find((r) => r.type === 'photos');
  assert.throws(() => apply('keep', entry));
  assert.throws(() => apply('keep', { ...entry, reason: 'texte libre' }));
  apply('keep', { ...entry, reason: 'litige' });
  assert(db.prepare("SELECT id FROM audit_log WHERE action='keep-litige' AND target='report'").get());
  setDay('2023-07-02');
  engine.run();
  assert(s.get('jobs', 'report').lines[0].photos.length);
  assert.throws(() => apply('erase', entry));
  setDay('2024-06-20');
  const renewed = engine.plan().due.find((r) => r.type === 'photos');
  assert(renewed.canRenew);
  apply('keep', { ...entry, reason: 'obligation' });
  setDay('2024-07-02');
  engine.run();
  assert.equal(s.get('jobs', 'report').lines[0].photos.length, 1);
  setDay('2025-07-02');
  engine.run();
  assert.equal(s.get('jobs', 'report').lines[0].photos.length, 0);
});
test('rapport, signature et contrat protégés jusqu’à la fin du délai, y compris en manuel', (t) => {
  const { s, db, apply, setDay, enable, engine } = setup(t);
  enable();
  setDay('2030-12-15');
  const report = engine.plan().due.find((r) => r.type === 'report');
  assert.equal(report.canEraseNow, false);
  assert.throws(() => apply('erase', report));
  engine.run();
  assert(s.get('jobs', 'report'));
  assert(s.get('contracts', 'bill'));
  setDay('2031-01-01');
  assert.equal(engine.run(), 2);
  assert(!s.get('jobs', 'report'));
  assert(!s.get('clients', 'past'));
  assert(!s.get('contracts', 'bill'));
  assert.equal(db.prepare('SELECT * FROM receipts').get(), undefined);
  assert(s.get('contracts', 'active'));
});
test('effacement anticipé ciblé et rejet après reprise d’activité', (t) => {
  const { s, apply, engine, setDay } = setup(t);
  setDay('2023-06-15');
  const list = engine.plan().due;
  const site = list.find((r) => r.type === 'site');
  apply(
    'erase',
    list.find((r) => r.type === 'photos'),
  );
  assert.equal(s.get('jobs', 'report').lines[0].photos.length, 0);
  s.insert(
    'jobs',
    { clientId: 'past', userId: 'worker', status: 'planned', date: '2023-08-12', lines: [] },
    'next',
  );
  assert.throws(() => apply('erase', site));
  assert(s.get('clients', 'past').contact);
});
test('un échec dans la transaction conserve les fichiers et permet de réessayer', (t) => {
  const { s, db, engine, setDay, enable, filename, picture } = setup(t, true);
  enable();
  setDay('2023-07-02');
  db.exec("CREATE TRIGGER refus BEFORE UPDATE ON clients BEGIN SELECT RAISE(ABORT,'arrêt'); END");
  assert.throws(() => engine.run());
  assert.equal(s.get('jobs', 'report').lines[0].photos.length, 1);
  assert(existsSync(join(filename + '.photos', picture + '.photo')));
  db.exec('DROP TRIGGER refus');
  assert.equal(engine.run(), 2);
  assert(!existsSync(join(filename + '.photos', picture + '.photo')));
});
