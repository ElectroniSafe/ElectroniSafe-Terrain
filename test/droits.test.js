// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { store } = require('../lib/store');
const { security } = require('../lib/securite');
const d = require('../lib/droits');
function setup(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  const boss = { id: 'boss', role: 'admin' },
    first = { id: 'a', role: 'tech' },
    second = { id: 'b', role: 'tech' };
  for (const u of [boss, first, second]) s.insert('users', u, u.id);
  const audit = security({ database: s, env: {} });
  const config = () => d.config(s);
  const assign = (id, overrides, profile = 'technicien', actor = boss) =>
    s.atomic(() => d.assign(s, audit, actor, id, { profile, overrides, version: config().version }));
  const profile = (body, actor = boss) =>
    s.atomic(() => d.profile(s, audit, actor, { version: config().version, ...body }));
  return { s, boss, first, second, assign, profile, config };
}
test('base antérieure sans réglage, droits historiques sans élévation', (t) => {
  const { s, first, config } = setup(t);
  assert.deepEqual(
    config().profiles.map((p) => p.id),
    ['technicien', 'chef', 'apprenti'],
  );
  assert.deepEqual(d.effective(s, first), {
    voir_tarifs_montants: false,
    voir_contrats: false,
    voir_paiements: false,
    voir_sites: 'ouverts',
    voir_coordonnees_client: true,
    voir_historique_site: 'miens',
    creer_modifier_sites_clients: false,
    voir_planning_equipe: false,
    creer_modifier_rendez_vous: false,
    ajouter_materiel_en_visite: true,
    remplacer_materiel: true,
    modifier_cartes_sim: true,
    modifier_catalogue: false,
    cloturer_sans_signature: true,
    envoyer_rapport_client: true,
    telecharger_pdf: true,
    exporter_consommations: false,
    tournee_hors_ligne: true,
  });
  assert.equal(d.has(s, { ...first, rights: { voir_contrats: true } }, 'voir_contrats'), false);
});
test('modification du profil, héritage immédiat, exception et traces nominatives avant et après', (t) => {
  const { s, boss, first, second, assign, profile, config } = setup(t);
  assign(second.id, { telecharger_pdf: true });
  const base = config().profiles[0];
  profile({ ...base, rights: { ...base.rights, telecharger_pdf: false, voir_sites: 'tous' } });
  assert(!d.has(s, first, 'telecharger_pdf'));
  assert(d.has(s, second, 'telecharger_pdf'));
  const log = s.db
    .prepare(
      "SELECT actor,target FROM audit_log WHERE resource='users' AND action='droit-telecharger_pdf-oui-non'",
    )
    .all();
  assert.deepEqual(
    log.map((r) => [r.actor, r.target]),
    [[boss.id, first.id]],
  );
  assert.equal(
    s.db
      .prepare(
        "SELECT count(*) n FROM audit_log WHERE resource='users' AND action='droit-voir_sites-ouverts-tous'",
      )
      .get().n,
    2,
  );
  assign(second.id, {});
  assert(!d.has(s, second, 'telecharger_pdf'));
  const extra = profile({ name: 'Atelier', rights: base.rights });
  assign(first.id, { voir_contrats: true }, extra.id);
  assert(d.has(s, first, 'voir_contrats'));
  assert(!d.has(s, first, 'voir_sites'));
  assert.throws(() => profile({ ...base, version: 0 }), { status: 409 });
});
test('aucune administration délégable, aucun accès par champ inconnu, rôle ou profil injecté', (t) => {
  const { s, first, second, boss, config, assign, profile } = setup(t);
  for (const id of [first.id, second.id]) assert.throws(() => assign(id, {}, 'chef', first), { status: 403 });
  assert.throws(() => profile(config().profiles[0], first), { status: 403 });
  for (const invalid of [
    { role: 'admin' },
    { journal: true },
    { droits: true },
    { voir_sites: true },
    { modifier_catalogue: 1 },
    { constructor: true },
    JSON.parse('{"__proto__":true}'),
  ])
    assert.throws(() => assign(first.id, invalid), { status: 400 });
  assert.throws(() => assign(boss.id, {}), { status: 400 });
  assert.throws(() => assign(first.id, {}, 'absent'), { status: 400 });
  assert.throws(() => profile({ name: 'Partiel', rights: {} }), { status: 400 });
  assert.equal(config().version, 0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM audit_log').get().n, 0);
});

test('réouverture d’une base sans profil, puis persistance des dérogations sans modification des comptes', (t) => {
  const { mkdtempSync, rmSync } = require('node:fs');
  const { join } = require('node:path');
  const folder = mkdtempSync(join(require('node:os').tmpdir(), 'terrain-droits-'));
  const file = join(folder, 'essai.sqlite');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { state } = require('../lib/business');
  const account = { id: 'tech', role: 'tech', name: 'Intervenant', active: true };
  const boss = { id: 'boss', role: 'admin', name: 'Responsable', active: true };
  const old = store(file);
  try {
    old.insert('users', boss, boss.id);
    old.insert('users', account, account.id);
    old.insert('customers', { name: 'Entreprise' }, 'a');
    for (const id of ['local', 'distant'])
      old.insert('clients', { customerId: 'a', name: id, phone: 'contact' }, id);
    old.insert(
      'jobs',
      { userId: 'tech', clientId: 'local', date: '2027-01-01', status: 'planned', minuteRate: 2, lines: [] },
      'visit',
    );
  } finally {
    old.db.close();
  }
  const migrated = store(file);
  try {
    const user = migrated.get('users', 'tech');
    const view = state(migrated, user, false);
    assert.deepEqual(view.me.rights, d.defaults);
    assert.deepEqual(
      view.clients.map((c) => c.id),
      ['local'],
    );
    assert.equal(view.clients[0].phone, 'contact');
    assert.equal(view.jobs[0].minuteRate, undefined);
    assert.equal(view.jobs[0].hourlyRate, undefined);
    const audit = security({ database: migrated, env: {} });
    migrated.atomic(() =>
      d.assign(migrated, audit, boss, user.id, {
        profile: 'apprenti',
        overrides: { voir_tarifs_montants: true },
        version: 0,
      }),
    );
  } finally {
    migrated.db.close();
  }
  const again = store(file);
  try {
    const user = again.get('users', 'tech');
    assert.equal(user.version, 1);
    const view = state(again, user, false);
    assert.equal(view.me.rights.voir_tarifs_montants, true);
    assert.equal(view.clients[0].phone, undefined);
    assert.equal(view.jobs[0].minuteRate, undefined);
    assert.equal(view.jobs[0].hourlyRate, 120);
  } finally {
    again.db.close();
  }
});
