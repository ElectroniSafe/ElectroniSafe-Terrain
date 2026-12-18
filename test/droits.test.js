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
