// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const { ensure, identifier, object, text } = require('./validation');
const { readJson, json } = require('./http');

// L’absence de configuration (base antérieure) conserve exactement les droits historiques.
const defaults = Object.freeze({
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
const initial = [
  { id: 'technicien', name: 'Technicien', rights: defaults },
  {
    id: 'chef',
    name: 'Chef d’équipe',
    rights: {
      ...defaults,
      voir_sites: 'tous',
      voir_historique_site: 'tous',
      voir_planning_equipe: true,
      creer_modifier_rendez_vous: true,
    },
  },
  {
    id: 'apprenti',
    name: 'Apprenti',
    rights: {
      ...defaults,
      voir_coordonnees_client: false,
      ajouter_materiel_en_visite: false,
      remplacer_materiel: false,
      modifier_cartes_sim: false,
      cloturer_sans_signature: false,
      envoyer_rapport_client: false,
      telecharger_pdf: false,
      tournee_hors_ligne: false,
    },
  },
];
const KEY = 'droits.v1';
function config(store) {
  const saved = store.setting(KEY);
  return saved ? JSON.parse(saved) : { profiles: structuredClone(initial), assignments: {}, version: 0 };
}
function assignment(data, id) {
  return Object.hasOwn(data.assignments, id)
    ? data.assignments[id]
    : { profile: 'technicien', overrides: {} };
}
function resolve(data, id) {
  const { profile, overrides } = assignment(data, id);
  const preset = data.profiles.find((p) => p.id === profile);
  ensure(preset, 403, 'Profil indisponible.');
  return { ...preset.rights, ...overrides };
}
function effective(store, actor) {
  ensure(actor?.role === 'tech', 403, 'Compte technicien requis.');
  return require('./equipe').cap(store, actor.id, resolve(config(store), actor.id));
}
function enabled(rights, key) {
  return Object.hasOwn(defaults, key) && (rights[key] === true || rights[key] === 'tous');
}
function has(store, actor, key) {
  return actor?.role === 'admin' || (actor?.role === 'tech' && enabled(effective(store, actor), key));
}
function requireRight(store, actor, key) {
  ensure(has(store, actor, key), 403, 'Accès refusé.');
}
function check(values, full) {
  object(values);
  for (const [name, value] of Object.entries(values)) {
    ensure(Object.hasOwn(defaults, name), 400, 'Droit inconnu.');
    ensure(
      typeof defaults[name] === 'boolean'
        ? typeof value === 'boolean'
        : value === defaults[name] || value === 'tous',
      400,
      'Valeur de droit invalide.',
    );
  }
  if (full) ensure(Object.keys(values).length === Object.keys(defaults).length, 400, 'Profil incomplet.');
  return values;
}
function write(store, data) {
  data.version++;
  store.set(KEY, JSON.stringify(data));
}
function open(store, actor, body) {
  ensure(actor?.role === 'admin', 403, 'Seul le responsable peut gérer les droits.');
  const data = config(store);
  ensure(body.version === data.version, 409, 'Les droits ont changé. Actualisez la page.');
  return data;
}
// Valeurs fermées, sans texte libre ni coordonnées dans le journal.
function changes(security, actor, resource, id, before, after, prefix = 'droit') {
  const code = (value) =>
    value === undefined ? 'herite' : value === true ? 'oui' : value === false ? 'non' : value;
  for (const name of Object.keys(defaults)) {
    if (before[name] !== after[name])
      security.log(actor, [prefix, name, code(before[name]), code(after[name])].join('-'), resource, id);
  }
}
function assign(store, security, actor, id, body) {
  const data = open(store, actor, body);
  ensure(store.get('users', identifier(id))?.role === 'tech', 400, 'Technicien introuvable.');
  ensure(
    data.profiles.some((p) => p.id === body.profile),
    400,
    'Profil inconnu.',
  );
  const overrides = check(body.overrides, false);
  const previous = assignment(data, id);
  const before = resolve(data, id);
  const next = { profile: body.profile, overrides };
  if (previous.profile !== next.profile) security.log(actor, 'affectation-profil', 'users', id);
  changes(security, actor, 'users', id, previous.overrides, overrides, 'exception');
  data.assignments = { ...data.assignments, [id]: next };
  changes(security, actor, 'users', id, before, resolve(data, id));
  write(store, data);
  return { id };
}
function profile(store, security, actor, body) {
  const data = open(store, actor, body);
  const rights = check(body.rights, true);
  const name = text(body.name, 'Nom du profil', 80, true);
  const id = body.id ? identifier(body.id) : randomUUID();
  const current = data.profiles.find((p) => p.id === id);
  ensure(!body.id || current, 400, 'Profil introuvable.');
  ensure(!initial.some((p) => p.id === id && p.name !== name), 400, 'Nom du profil par défaut réservé.');
  ensure(
    !data.profiles.some(
      (p) => p.id !== id && p.name.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'),
    ),
    409,
    'Ce nom de profil existe déjà.',
  );
  if (current) {
    for (const user of store.list('users')) {
      if (user.role !== 'tech') continue;
      const link = assignment(data, user.id);
      if (link.profile === id)
        changes(security, actor, 'users', user.id, resolve(data, user.id), { ...rights, ...link.overrides });
    }
    changes(security, actor, 'profils', id, current.rights, rights);
    Object.assign(current, { name, rights });
  } else data.profiles.push({ id, name, rights });
  security.log(actor, current ? 'profil-modifie' : 'profil-cree', 'profils', id);
  write(store, data);
  return { id };
}
function remove(store, id) {
  const data = config(store);
  if (Object.hasOwn(data.assignments, id)) {
    delete data.assignments[id];
    write(store, data);
  }
}
async function route(store, security, signedIn, req, res, path) {
  const actor = signedIn(req);
  ensure(actor.role === 'admin', 403, 'Seul le responsable peut gérer les droits.');
  ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
  const body = await readJson(req);
  const result = store.atomic(() => {
    const current = signedIn(req);
    ensure(current.id === actor.id, 403, 'Session modifiée.');
    if (path === '/api/droits/profile') return profile(store, security, current, body);
    ensure(path === '/api/droits/assign', 404, 'Commande inconnue.');
    return assign(store, security, current, body.id, body);
  });
  json(res, result);
}
module.exports = {
  canReadJob: (...args) => require('./perimetre').canReadJob(...args),
  projectJob: (...args) => require('./perimetre').projectJob(...args),
  defaults,
  config,
  effective,
  enabled,
  has,
  requireRight,
  assign,
  profile,
  remove,
  route,
};
