// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { readJson, json } = require('./http');
const { modelFields } = require('./materiel');
const v = require('./validation');
const { ensure } = v;
const conflict = 'Le catalogue a changé. Rechargez la liste avant de continuer.';
const norm = (value) => value.trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
const modelKey = (row) => JSON.stringify([norm(row.brand || ''), norm(row.model || '')]);
const powerKey = (row) => JSON.stringify([row.kind, norm(row.ref)]);
const duration = 10 * 60 * 1000;
const fields = ['kind', 'name', 'brand', 'model', 'power', 'sheet'];
function exact(value, allowed) {
  const row = v.object(value);
  ensure(
    Object.keys(row).every((k) => allowed.includes(k)),
    400,
    'Champ non prévu dans la bibliothèque.',
  );
  return row;
}
function name(value, label, max = 180) {
  const result = v.text(value, label, max, true);
  ensure(!/[\p{Cc}\p{Cf}]/u.test(result), 400, label + ' invalide.');
  return result;
}
function batch(rows) {
  ensure(Array.isArray(rows) && rows.length > 0 && rows.length <= 500, 400, 'Indiquez de 1 à 500 modèles.');
  return rows;
}
function parse(row) {
  exact(row, fields);
  name(row.brand, 'Marque');
  name(row.name, 'Nom');
  name(row.model, 'Modèle');
  if (row.sheet !== undefined) exact(row.sheet, ['description', 'url']);
  if (row.power !== undefined) {
    ensure(Array.isArray(row.power), 400, 'Liste des alimentations invalide.');
    for (const entry of row.power) {
      exact(entry, ['kind', 'ref', 'qty', 'months', 'autonomyMonths', 'replacementMonths', 'source']);
      name(entry.ref, 'Référence', 80);
    }
  }
  const { photo, ...data } = modelFields(row);
  return data;
}
function catalog(s) {
  const entries = s.list('catalog').sort((a, b) => a.id.localeCompare(b.id));
  const version = createHash('sha256')
    .update(JSON.stringify(entries.map((c) => [c.id, c.version])))
    .digest('hex');
  const found = new Map();
  for (const entry of entries) {
    const key = modelKey(entry);
    found.set(key, found.has(key) ? null : entry);
  }
  return { version, found };
}
function fromTable(source) {
  const { header, rows } = require('./importation').parse(source, 'auto');
  const clean = (label) => norm(label).normalize('NFD').replace(/\p{M}/gu, '');
  const allowed = [
    'FOURNISSEUR',
    'MARQUE',
    'MODELE',
    'FAMILLE',
    'NOM',
    'DESCRIPTION',
    'LIEN',
    'TYPE',
    'REFERENCE',
    'QUANTITE',
    'SEUIL INTERNE',
    'REMPLACEMENT',
    'AUTONOMIE',
    'SOURCE',
  ];
  const keys = header.map(clean);
  ensure(
    new Set(keys).size === keys.length &&
      keys.every((k) => allowed.includes(k)) &&
      allowed.slice(0, 5).every((k) => keys.includes(k)),
    400,
    'Reprenez les colonnes du modèle CSV. Les cinq premières sont obligatoires.',
  );
  const items = new Map();
  let supplier;
  for (const { line, cells } of rows) {
    const error = 'Ligne ' + line + ' · ';
    ensure(cells.length === keys.length, 400, error + 'nombre de colonnes incorrect.');
    const value = (name) => cells[keys.indexOf(name)] || '';
    const integer = (name) => {
      const s = value(name);
      ensure(!s || /^\d{1,3}$/.test(s), 400, error + name + ' attend un nombre entier positif ou nul.');
      return Number(s);
    };
    const company = value('FOURNISSEUR');
    ensure(
      company && (!supplier || norm(supplier) === norm(company)),
      400,
      error + 'indiquez le même fournisseur sur chaque ligne.',
    );
    supplier = company;
    const kind = ['Alarme', 'Vidéo', 'Autre'].find((k) => clean(k) === clean(value('FAMILLE')));
    ensure(kind, 400, error + 'famille attendue parmi Alarme, Vidéo ou Autre.');
    const record = {
      kind,
      name: value('NOM'),
      model: value('MODELE'),
      brand: value('MARQUE'),
      sheet: { description: value('DESCRIPTION'), url: value('LIEN') },
    };
    const key = modelKey(record);
    if (!items.has(key)) items.set(key, { ...record, power: [] });
    const { power, ...current } = items.get(key);
    ensure(
      isDeepStrictEqual(record, current),
      400,
      error + 'répétez les informations du même modèle à l’identique.',
    );
    if (allowed.slice(7).some(value)) {
      power.push({
        kind: value('TYPE').toLowerCase(),
        ref: value('REFERENCE'),
        qty: integer('QUANTITE'),
        months: integer('SEUIL INTERNE'),
        replacementMonths: integer('REMPLACEMENT'),
        autonomyMonths: integer('AUTONOMIE'),
        source: value('SOURCE'),
      });
    }
  }
  return { supplier, items: [...items.values()] };
}
function preview(s, body) {
  if (Object.prototype.hasOwnProperty.call(body, 'csv')) {
    exact(body, ['csv']);
    body = fromTable(body.csv);
  }
  exact(body, ['supplier', 'items']);
  const supplier = name(body.supplier, 'Fournisseur');
  const { version, found } = catalog(s);
  const seen = new Set();
  const rows = batch(body.items).map((raw, index) => {
    let record;
    try {
      record = parse(raw);
    } catch (error) {
      if (error.status === 400) ensure(false, 400, `Modèle ${index + 1} · ${error.message}`);
      throw error;
    }
    const key = modelKey(record);
    ensure(!seen.has(key), 400, `Marque et modèle en double à la ligne ${index + 1}.`);
    seen.add(key);
    const old = found.get(key);
    const row = {
      ...record,
      index,
      existingId: old?.id || '',
      active: !!old?.library?.active,
      warning: '',
      update: false,
    };
    if (old === undefined) return row;
    if (!old) row.warning = 'Plusieurs fiches existantes pour cette référence';
    else if (!old.library) row.warning = 'Modèle local protégé';
    else if (norm(old.library.supplier) !== norm(supplier))
      row.warning = 'Référence gérée par un autre fournisseur';
    else if (old.kind !== record.kind || norm(old.name) !== norm(record.name))
      row.warning = 'Nom ou famille en conflit';
    else {
      const next = new Map(record.power.map((p) => [powerKey(p), p]));
      if (old.power.length !== next.size || old.power.some((p) => next.get(powerKey(p))?.qty !== p.qty))
        row.warning = 'Composition ou quantité différente';
      else {
        // Seules la documentation et les indications constructeur sont révisables.
        // Les quantités, les seuils locaux et le libellé déjà utilisés restent inchangés.
        row.power = old.power.map((p) => {
          const fresh = next.get(powerKey(p));
          return fresh.source ? { ...fresh, ref: p.ref, months: p.months } : p;
        });
        row.sheet = record.sheet ?? old.sheet;
        row.update = !isDeepStrictEqual(row.power, old.power) || !isDeepStrictEqual(row.sheet, old.sheet);
      }
    }
    return row;
  });
  return { supplier, rows, version };
}
function libraryEntry(s, body) {
  const row = s.get('catalog', v.identifier(body.id));
  ensure(row?.library && row.version === body.version, 409, conflict);
  return row;
}
function service({ database: s, signedIn, security, clock = Date.now }) {
  const plans = new Map();
  function admin(req) {
    const user = signedIn(req);
    ensure(user.role === 'admin', 403, 'Bibliothèques réservées au responsable.');
    return user;
  }
  function review(actor, body) {
    const { supplier, rows, version } = preview(s, body);
    const token = randomUUID();
    if (plans.size >= 8) plans.delete(plans.keys().next().value);
    plans.set(token, { actor: actor.id, supplier, rows, version, until: clock() + duration });
    setTimeout(() => plans.delete(token), duration).unref();
    return { token, supplier, rows };
  }
  function save(actor, body) {
    const token = v.identifier(body.token);
    const plan = plans.get(token);
    ensure(
      plan && plan.actor === actor.id && plan.until > clock(),
      409,
      'Aperçu expiré. Vérifiez de nouveau le fichier.',
    );
    const keep = v.bool(body.keepInactive);
    const selected =
      keep && Array.isArray(body.selected) && !body.selected.length ? [] : batch(body.selected);
    ensure(new Set(selected).size === selected.length, 400, 'Sélection en double.');
    const result = s.atomic(() => {
      ensure(catalog(s).version === plan.version, 409, conflict);
      const rows = selected.map((index) => plan.rows[v.number(index, 0, plan.rows.length - 1, 'Ligne')]);
      ensure(
        rows.every((row) => !row.warning),
        409,
        'Retirez les références en conflit de la sélection.',
      );
      ensure(
        !rows.some((row) => row.update) || body.confirmUpdates === true,
        409,
        'Confirmez la révision des recommandations et fiches techniques.',
      );
      const chosen = new Set(selected);
      const reserve = keep
        ? plan.rows.filter((row) => !chosen.has(row.index) && !row.existingId && !row.warning)
        : [];
      ensure(reserve.length || rows.length, 400, 'Aucune nouvelle référence à conserver.');
      let created = 0,
        activated = 0,
        updated = 0;
      for (const row of [...rows, ...reserve]) {
        if (row.existingId) {
          const old = s.get('catalog', row.existingId);
          if (!old.library.active || row.update) {
            s.update('catalog', old.id, {
              ...old,
              power: row.power,
              sheet: row.sheet,
              library: { ...old.library, active: true },
            });
            if (!old.library.active) {
              security.log(actor, 'bibliotheque-activation', 'catalog', old.id);
              activated++;
            }
            if (row.update) {
              security.log(actor, 'bibliotheque-mise-a-jour', 'catalog', old.id);
              updated++;
            }
          }
        } else {
          const { kind, name, brand, model, power, sheet } = row;
          const id = s.insert('catalog', {
            kind,
            name,
            brand,
            model,
            power,
            sheet,
            photo: '',
            library: { supplier: plan.supplier, active: chosen.has(row.index) },
          });
          if (chosen.has(row.index)) {
            security.log(actor, 'bibliotheque-import', 'catalog', id);
            created++;
          } else security.log(actor, 'bibliotheque-reserve', 'catalog', id);
        }
      }
      return { created, activated, updated, ...(keep ? { inactive: reserve.length } : {}) };
    });
    plans.delete(token);
    return result;
  }
  function toggle(actor, body) {
    const rows = batch(body.items === undefined ? [body] : body.items);
    const seen = new Set();
    const changes = rows.map((raw) => {
      const request = v.object(raw);
      const row = libraryEntry(s, request);
      ensure(!seen.has(row.id), 400, 'Modèle répété dans la sélection.');
      seen.add(row.id);
      ensure(typeof request.active === 'boolean', 400, 'État d’activation invalide.');
      return { row, active: request.active };
    });
    let changed = 0;
    for (const { row, active } of changes) {
      if (active === row.library.active) continue;
      s.update('catalog', row.id, { ...row, library: { ...row.library, active } });
      security.log(actor, active ? 'bibliotheque-activation' : 'bibliotheque-retrait', 'catalog', row.id);
      changed++;
    }
    return { changed, ...(rows.length === 1 ? { id: rows[0].id } : {}) };
  }
  function threshold(actor, body) {
    const row = libraryEntry(s, body);
    ensure(
      Array.isArray(body.items) && body.items.length > 0 && body.items.length <= 8,
      400,
      'Précisez les références à ajuster.',
    );
    const seen = new Set();
    for (const input of body.items) {
      const item = exact(input, ['kind', 'ref', 'months']);
      const key = powerKey({
        kind: v.choice(item.kind, ['pile', 'batterie'], 'Type'),
        ref: name(item.ref, 'Référence', 80),
      });
      const unit = row.power.find((p) => powerKey(p) === key);
      ensure(unit && !seen.has(key), 400, 'Référence inconnue ou répétée.');
      seen.add(key);
      unit.months = v.number(item.months, 0, 240, 'Seuil interne');
    }
    s.update('catalog', row.id, row);
    security.log(actor, 'bibliotheque-seuil', 'catalog', row.id);
    return { id: row.id };
  }
  return async function route(req, res, path) {
    const start = admin(req);
    const action = path.slice('/api/bibliotheque/'.length);
    ensure(['preview', 'save', 'toggle', 'threshold'].includes(action), 404, 'Commande inconnue.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = await readJson(req, 2 * 1024 * 1024);
    const actor = admin(req);
    ensure(actor.id === start.id, 403, 'Session modifiée.');
    if (action === 'preview') return json(res, review(actor, body));
    if (action === 'save') return json(res, save(actor, body));
    return json(
      res,
      s.atomic(() => (action === 'toggle' ? toggle(actor, body) : threshold(actor, body))),
    );
  };
}
module.exports = { service, preview };
