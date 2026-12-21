// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const stocks = require('../lib/stocks');
const team = require('../lib/equipe');
const { trimStaff } = require('../lib/retrait');
const today = '2030-01-01';

function setup(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  for (const id of ['intervenant', 'second']) s.insert('users', { role: 'tech', active: true }, id);
  return s;
}

function earlier(s, days) {
  return s.db.prepare('SELECT date(?,?) AS d').get(today, '-' + days + ' days').d;
}

function stamp(day) {
  return new Date(day + 'T12:00:00').toISOString();
}

test('Chargements retirés à 180 jours de la confirmation, même pour une tournée future', (t) => {
  const s = setup(t);
  stocks.service({ database: s });
  const add = s.db.prepare("INSERT INTO stock_loads(id,userId,day,data) VALUES(?,'intervenant',?,?)");
  add.run('ancien', '2031-02-01', JSON.stringify({ at: stamp(earlier(s, 180)) }));
  add.run('récent', '2028-09-10', JSON.stringify({ at: stamp(earlier(s, 179)) }));
  add.run('hérité', earlier(s, 180), '{}');
  assert.equal(
    s.atomic(() => trimStaff(s, today)),
    2,
  );
  assert.deepEqual(
    s.db
      .prepare('SELECT id FROM stock_loads')
      .all()
      .map((row) => row.id),
    ['récent'],
  );
  assert.equal(
    s.atomic(() => trimStaff(s, today)),
    0,
  );
});

test('Historique nominatif retiré à 365 jours, sans modifier soldes, coûts et réservations', (t) => {
  const s = setup(t);
  const { db } = s;
  stocks.service({ database: s });
  const customerId = s.insert('customers', { name: 'Entreprise test' });
  s.insert('clients', { customerId, name: 'Site test' }, 'site');
  s.insert('jobs', { clientId: 'site', date: today, userId: 'intervenant', status: 'planned' }, 'visite');
  db.exec(`
      INSERT INTO stock_items VALUES ('piece','piece','P','piece:P','','',15,30,0,0,0);
      INSERT INTO stock_balances VALUES ('depot','piece',NULL,12),('vehicule','piece','intervenant',-1);
      INSERT INTO stock_usage VALUES ('cout','visite',15,0);
      INSERT INTO stock_reservations VALUES ('reservation','visite','piece',2);
    `);
  const add = db.prepare(`INSERT INTO stock_movements (id,at,action,qty,itemId,source,destination,jobId)
      VALUES (?,?,?,1,'piece',?,?,?)`);
  const old = stamp(earlier(s, 365));
  add.run('A', old, 'transfert', null, 'intervenant', null);
  add.run('B', old, 'retour', 'intervenant', null, null);
  add.run('C', old, 'pose', null, null, 'visite');
  add.run('D', old, 'entree', null, null, null);
  add.run('E', stamp(earlier(s, 364)), 'retour', 'intervenant', null, null);
  const rows = () =>
    ['stock_balances', 'stock_usage', 'stock_reservations', 'jobs'].map((table) =>
      db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all(),
    );
  const before = rows();
  assert.equal(
    s.atomic(() => trimStaff(s, today)),
    3,
  );
  assert.deepEqual(rows(), before);
  assert.deepEqual(
    db
      .prepare('SELECT id FROM stock_movements ORDER BY id')
      .all()
      .map((r) => r.id),
    ['D', 'E'],
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Dates de mission supprimées sans réactiver un prestataire ni élargir ses droits', (t) => {
  const s = setup(t);
  team.init(s);
  const old = earlier(s, 365);
  const recent = { from: earlier(s, 380), to: earlier(s, 364) };
  s.set('mission.externe.intervenant', JSON.stringify({ from: earlier(s, 380), to: old }));
  s.set('mission.externe.second', JSON.stringify(recent));
  s.set('mission.externe.supprime', JSON.stringify({ from: old, to: old }));
  const person = s.get('users', 'intervenant');
  assert.equal(team.allowed(s, person, today), false);
  assert.equal(team.allowed(s, person, old), true);
  s.db.exec("INSERT INTO sessions VALUES ('session-test','intervenant',1)");
  assert.equal(
    s.atomic(() => trimStaff(s, today)),
    2,
  );
  assert.equal(s.setting('mission.externe.supprime'), undefined);
  assert.equal(s.setting('mission.externe.intervenant').includes(old), false);
  assert.equal(team.limit(s, person.id).expired, true);
  for (const date of [today, old, '2099-12-31', '']) assert.equal(team.allowed(s, person, date), false);
  assert.equal(team.cap(s, person.id, { voir_contrats: true }).voir_contrats, false);
  assert.equal(s.db.prepare('SELECT count(*) n FROM sessions').get().n, 0);
  assert.deepEqual(team.limit(s, 'second'), recent);
  assert.equal(
    s.atomic(() => trimStaff(s, today)),
    0,
  );
  team.restrict(s, { id: person.id, clear: true });
  assert.equal(team.allowed(s, person, today), true);
});

test('Ancienne installation sans stock, mission en cours et date de purge invalide', (t) => {
  const s = setup(t);
  s.set('mission.externe.second', JSON.stringify({ from: earlier(s, 500), to: today }));
  assert.throws(() => s.atomic(() => trimStaff(s, '2030-02-30')), /Date invalide/);
  assert.equal(
    s.atomic(() => trimStaff(s, today)),
    0,
  );
  assert.equal(team.allowed(s, s.get('users', 'second'), today), true);
  assert.equal(team.limit(s, 'intervenant'), null);
});
