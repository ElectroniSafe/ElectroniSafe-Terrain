// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const { records } = require('../lib/dossiers');
const { conservation, localDay, plus } = require('../lib/conservation');
function setup(t) {
  const s = store(':memory:', require('../seed'));
  t.after(() => s.db.close());
  return s;
}
test('Extensions optionnelles, version et rattachement d’un dossier contrôlés à chaque écriture', (t) => {
  const s = setup(t),
    [site, other] = s.list('clients');
  assert.equal(require('../lib/dossiers').present(s), false);
  const a = records(s, 'parc'),
    b = records(s, 'logistique');
  const id = a.insert(
    'essai',
    { nom: 'Fictif', version: 8, id: 'x', clientId: other.id },
    { clientId: site.id, days: 2 },
  );
  assert.equal(b.get('essai', id), null);
  assert.equal(a.get('essai', id).clientId, site.id);
  assert.equal(a.list('essai', other.id).length, 0);
  a.update('essai', id, 1, { nom: 'Révisé' }, { days: 4 });
  assert.equal(a.get('essai', id).version, 2);
  assert.equal(a.list('essai', site.id)[0].nom, 'Révisé');
  assert.throws(() => a.remove('essai', id, 1), { status: 409 });
  assert.throws(() => a.update('essai', id, 2, {}, { days: 0 }), { status: 400 });
  a.remove('essai', id, 2);
  assert.equal(a.get('essai', id), null);
});
test('Fin de conservation imposée même si l’effacement général est désactivé et dans les anciennes installations', (t) => {
  const s = setup(t);
  const r = records(s, 'logistique');
  const id = r.insert('flotte', { action: 'Essai' }, { days: 1 });
  const date = plus(localDay(), 0, 1);
  const service = conservation({
    database: s,
    clock: () => new Date(date + 'T12:00:00'),
    schedule: false,
    security: { log() {} },
  });
  t.after(() => service.stop());
  assert.equal(r.get('flotte', id).expires, date);
  service.run();
  assert.equal(r.get('flotte', id), null);
});
test('Suppression des documents personnels à la fermeture du site ou au retrait de la visite', (t) => {
  const s = setup(t),
    r = records(s, 'parc'),
    j = s.list('jobs')[0],
    c = s.get('clients', j.clientId);
  r.insert('pv', { jobId: j.id }, { clientId: j.clientId });
  s.remove('jobs', j.id);
  assert.equal(r.list('pv').length, 0);
  r.insert('plan', { titre: 'Plan' }, { clientId: c.id });
  s.update('clients', c.id, { ...c, archivedOn: localDay() });
  assert.equal(r.list('plan').length, 0);
});
