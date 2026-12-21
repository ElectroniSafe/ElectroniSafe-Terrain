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
test('Export d’un site avec ses dossiers métier, ses devis et ses plans, sans ceux des autres sites', (t) => {
  const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs');
  const { join } = require('node:path');
  const { tmpdir } = require('node:os');
  const { exportSite } = require('../donnees');
  const s = setup(t);
  require('../lib/gestion').init(s);
  const [site, other] = s.list('clients');
  const visit = s.list('jobs').find((j) => j.clientId === site.id);
  const foreign = s.list('jobs').find((j) => j.clientId === other.id);
  const parc = records(s, 'parc'),
    logistique = records(s, 'logistique');
  const plan = Buffer.from('plan fictif du rez-de-chaussée');
  const mine = [
    parc.insert(
      'niveau',
      { building: 'A', floor: 'RDC', image: 'data:image/jpeg;base64,' + plan.toString('base64'), points: [] },
      { clientId: site.id },
    ),
    parc.insert('pv', { jobId: visit.id, reserves: 'Aucune' }, { clientId: site.id }),
    parc.insert('cycle', { component: 'Pile', months: 24 }, { clientId: site.id, days: 1 }),
    logistique.insert('warranty', { serial: 'S-FICTIF' }, { clientId: site.id }),
    parc.insert('pv', { jobId: visit.id, reserves: 'Annexe sans site' }),
    records(s, 'liaison').insert('signal', { kind: 'batterie', value: 40 }, { clientId: site.id, days: 2 }),
  ];
  // Échéance dépassée mais pas encore purgée : toujours détenue, donc exportée.
  s.db.prepare("UPDATE extension_records SET expires='2000-01-01' WHERE id=?").run(mine[2]);
  const theirs = [
    parc.insert(
      'niveau',
      {
        building: 'B',
        floor: 'R+1',
        image: 'data:image/jpeg;base64,' + Buffer.from('autre').toString('base64'),
      },
      { clientId: other.id },
    ),
    parc.insert('pv', { jobId: foreign.id }, { clientId: other.id }),
    parc.insert('pv', { jobId: foreign.id }),
    logistique.insert('order', { code: 'CMD-1' }),
  ];
  const doc = s.db.prepare('INSERT INTO gestion_docs(id,clientId,number,data) VALUES (?,?,?,?)');
  doc.run('d1', site.id, 'DEV-1', JSON.stringify({ kind: 'devis', amount: 120 }));
  doc.run('d2', other.id, 'DEV-2', JSON.stringify({ kind: 'devis', amount: 90 }));
  const directory = mkdtempSync(join(tmpdir(), 'terrain-export-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const folder = join(directory, 'site');
  exportSite(s.db, site.id, folder);
  const data = JSON.parse(readFileSync(join(folder, 'site.json')));
  assert.deepEqual(data.dossiers.map((d) => d.id).sort(), [...mine].sort());
  assert.ok(data.dossiers.every((d) => !theirs.includes(d.id)));
  const level = data.dossiers.find((d) => d.kind === 'niveau');
  assert.equal(level.domain, 'parc');
  assert.equal(level.data.image, 'plan-' + mine[0] + '.jpg');
  assert.deepEqual(readFileSync(join(folder, level.data.image)), plan);
  assert.equal(data.dossiers.find((d) => d.kind === 'warranty').data.serial, 'S-FICTIF');
  assert.equal(data.dossiers.find((d) => d.id === mine[2]).expires, '2000-01-01');
  const signal = data.dossiers.find((d) => d.id === mine[5]);
  assert.deepEqual([signal.domain, signal.kind, signal.data.kind], ['liaison', 'signal', 'batterie']);
  assert.deepEqual(
    data.documents.map((d) => [d.id, d.number, d.amount]),
    [['d1', 'DEV-1', 120]],
  );
  assert.deepEqual(
    readdirSync(folder)
      .filter((f) => f.startsWith('plan-'))
      .sort(),
    ['plan-' + mine[0] + '.jpg'],
  );
  assert.equal(readFileSync(join(folder, 'site.json'), 'utf8').includes('CMD-1'), false);
});
test('Export d’un site avec les comptes nominatifs du portail de ce site seulement, sans secret', (t) => {
  const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
  const { join } = require('node:path');
  const { tmpdir } = require('node:os');
  const { exportSite } = require('../donnees');
  const s = setup(t);
  const [site] = s.list('clients');
  const customerId = site.customerId || s.insert('customers', { name: 'Titulaire fictif' });
  if (!site.customerId) s.update('clients', site.id, { ...site, customerId });
  const sibling = s.insert('clients', { name: 'Annexe', customerId, city: 'Ville' });
  const other = s.insert('clients', {
    name: 'Ailleurs',
    customerId: s.insert('customers', { name: 'Autre' }),
    city: 'Ville',
  });
  const r = records(s, 'portail');
  const account = (name, owner, clientId) => {
    const id = r.insert('compte', {
      customerId: owner,
      name,
      email: name + '@exemple.test',
      hash: 'SECRET-' + name,
    });
    r.insert('droit', { accountId: id, until: plus(localDay(), 0, 30), rights: {} }, { clientId, days: 30 });
    return id;
  };
  const mine = account('titulaire', customerId, site.id);
  account('annexe', customerId, sibling);
  account('voisin', s.get('clients', other).customerId, other);
  // Un compte d’un autre titulaire ne sort jamais, même rattaché à tort au site exporté.
  account('intrus', s.get('clients', other).customerId, site.id);
  const directory = mkdtempSync(join(tmpdir(), 'terrain-export-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const folder = join(directory, 'site');
  exportSite(s.db, site.id, folder);
  const text = readFileSync(join(folder, 'site.json'), 'utf8');
  const data = JSON.parse(text);
  assert.deepEqual(
    data.comptes.map((a) => [a.id, a.name, a.email]),
    [[mine, 'titulaire', 'titulaire@exemple.test']],
  );
  assert.ok(data.comptes[0].expires);
  for (const hidden of ['SECRET', 'annexe@', 'voisin@', 'intrus@'])
    assert.equal(text.includes(hidden), false);
});
