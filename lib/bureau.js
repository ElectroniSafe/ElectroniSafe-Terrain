// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash } = require('node:crypto');
const { json, readJson } = require('./http');
const { ensure, text, day, object, identifier, number } = require('./validation');
const { mutate, today } = require('./business');
const { currentOwner } = require('./sites');
const { records } = require('./dossiers');
const { plus } = require('./conservation');
const logistics = require('./logistique');

const stale = 'Les données ont changé. Rouvrez cet écran avant de continuer.';
const equipmentAllowed = (modules, x) =>
  x &&
  x.library?.active !== false &&
  (x.kind === 'Alarme' ? modules.alarmes : x.kind === 'Vidéo' ? modules.video : true);
function unbilled(s) {
  const d = require('./echeances').snapshot(s, records(s, 'engagements'), today());
  return d.uncharged.filter((x) => !x.exclusion || x.conflict).sort((a, b) => a.date.localeCompare(b.date));
}
function supplies(s) {
  const date = today(),
    rows = logistics.shortages(s);
  return {
    date,
    until: plus(date, 0, 29),
    rows,
    revision: createHash('sha256')
      .update(JSON.stringify([date, rows]))
      .digest('hex'),
  };
}
function requireModule(flag) {
  ensure(flag, 403, 'Cette rubrique est masquée dans vos préférences.');
}
function read(s, modules, name) {
  switch (name) {
    case 'state':
      return {
        ...(modules.facturation ? { factures: unbilled(s).length } : {}),
        ...(modules.stocks ? { commandes: logistics.shortages(s).length } : {}),
      };
    case 'factures':
      requireModule(modules.facturation);
      return unbilled(s);
    case 'marges':
      requireModule(modules.statistiques && modules.facturation);
      return require('./commerce')
        .analysis(s)
        .clients.map((x) =>
          modules.contrats
            ? x
            : {
                id: x.id,
                name: x.name,
                sites: x.sites,
                visits: x.visits,
                parts: x.parts,
                travel: x.travel,
                work: x.work,
                unpriced: x.unpriced,
                invoiced: x.invoiced,
                invoicedMargin: x.invoicedMargin,
              },
        );
    case 'commandes':
      requireModule(modules.stocks);
      return supplies(s);
    case 'modeles':
      return records(s, 'bureau')
        .list('modele')
        .map((model) => ({
          ...model,
          usable: model.lines.every((line) => {
            const x = s.get('catalog', line.id);
            return equipmentAllowed(modules, x) && x.version === line.version;
          }),
        }));
    default:
      ensure(false, 404, 'Vue inconnue.');
  }
}
function order(s, modules, b) {
  requireModule(modules.stocks);
  const d = supplies(s);
  ensure(b.revision === d.revision, 409, stale);
  ensure(day(b.expected, true) <= d.until, 400, 'La réception doit être prévue dans les trente jours.');
  const supplier = text(b.supplier, 'Fournisseur', 180, true);
  ensure(
    Array.isArray(b.lines) && b.lines.length > 0 && b.lines.length <= 150,
    400,
    'Sélectionnez entre 1 et 150 références.',
  );
  const needs = new Map(d.rows.map((x) => [x.itemId, x]));
  for (const item of b.lines) {
    const row = needs.get(identifier(object(item).itemId));
    ensure(row, 409, stale);
    number(item.qty, 1, row.qty, 'Quantité');
  }
  const r = records(s, 'logistique');
  const id = logistics.order({
    r,
    d: { date: d.date, items: logistics.inventory(s).items, orders: r.list('order') },
    b: { supplier, expected: b.expected, lines: b.lines },
  });
  return { id, code: r.get('order', id).code };
}
function move(s, actor, b) {
  const j = s.get('jobs', identifier(b.id));
  ensure(currentOwner(j) && j.version === b.version, 409, stale);
  ensure(
    j.status === 'planned' && !j.timer && !j.summary && !j.lines?.length && !j.next,
    409,
    'Seules les visites prévues sans travaux peuvent être déplacées.',
  );
  const userId = identifier(b.userId),
    date = day(b.date, true);
  ensure(b.confirm === true && date >= today(), 400, 'Confirmez un créneau à partir d’aujourd’hui.');
  ensure(
    userId !== j.userId || date !== j.date || b.time !== j.time,
    400,
    'Choisissez un autre intervenant ou créneau.',
  );
  // Le contrôle des réservations de ressources a besoin de l’identifiant de la visite.
  const next = { ...j, userId, date, time: b.time };
  require('./ressources').validateAssignment(s, next);
  mutate(s, actor, 'jobs', 'PUT', j.id, next);
  return { id: j.id };
}
function saveModel(s, modules, b) {
  const name = text(b.name, 'Nom du modèle', 100, true);
  ensure(
    Array.isArray(b.lines) && b.lines.length > 0 && b.lines.length <= 50,
    400,
    'Choisissez de 1 à 50 appareils.',
  );
  const seen = new Set();
  let total = 0;
  const lines = b.lines.map((raw) => {
    const id = identifier(object(raw).id),
      x = s.get('catalog', id);
    ensure(equipmentAllowed(modules, x) && x.version === raw.version, 409, stale);
    ensure(!seen.has(id), 400, 'Rassemblez les quantités d’une même référence.');
    seen.add(id);
    const qty = number(raw.qty, 1, 50, 'Quantité');
    total += qty;
    return { id, version: x.version, qty };
  });
  ensure(total <= 50, 400, 'Limite de 50 appareils par modèle.');
  const r = records(s, 'bureau');
  ensure(
    !r.list('modele').some((x) => x.name.toLowerCase() === name.toLowerCase() && x.id !== b.id),
    409,
    'Ce nom de modèle est déjà pris.',
  );
  const data = { name, lines };
  return {
    id: b.id
      ? r.update('modele', b.id, b.version, data, { days: 365 })
      : r.insert('modele', data, { days: 365 }),
  };
}
function install(s, modules, b, actor, security) {
  const m = records(s, 'bureau').get('modele', b.id);
  ensure(m && m.version === b.version, 409, stale);
  const j = s.get('jobs', identifier(b.jobId));
  ensure(
    currentOwner(j) &&
      j.version === b.jobVersion &&
      j.type === 'Installation' &&
      j.status === 'active' &&
      j.date <= today(),
    409,
    'Choisissez une installation en cours et à jour.',
  );
  const rows = m.lines.flatMap((line) => Array(line.qty).fill(line));
  ensure(
    Array.isArray(b.devices) && rows.length === b.devices.length,
    400,
    'Renseignez chaque appareil du modèle.',
  );
  for (const [i, row] of rows.entries()) {
    const x = s.get('catalog', row.id),
      unit = object(b.devices[i]);
    ensure(equipmentAllowed(modules, x) && x.version === row.version && unit.catalogId === x.id, 409, stale);
    const { id } = mutate(s, actor, 'equipment', 'POST', null, {
      clientId: j.clientId,
      installJobId: j.id,
      catalogId: x.id,
      installed: today(),
      location: text(unit.location, 'Emplacement', 350, true),
      serial: text(unit.serial, 'Numéro de série', 180, true),
    });
    security.log(actor, 'POST', 'equipment', id);
  }
  return { id: j.id };
}
function service({ database: s, signedIn, security, suspended = false }) {
  function admin(req) {
    const session = signedIn(req);
    const actor = session?.id && s.get('users', session.id);
    ensure(
      s.simplicite === true &&
        s.extensions &&
        s.suite &&
        !suspended &&
        session?.role === 'admin' &&
        actor?.active &&
        actor.role === 'admin',
      403,
      'Accès réservé au responsable en activité.',
    );
    return actor;
  }
  return async (req, res, path) => {
    const actor = admin(req),
      name = path.slice('/api/bureau/'.length);
    const settings = () => require('./simplicite').settings(s).modules;
    if (req.method === 'GET') return json(res, read(s, settings(), name));
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, 128 * 1024));
    const result = s.atomic(() => {
      const user = admin(req);
      ensure(user.id === actor.id, 403, 'Session modifiée.');
      const modules = settings();
      let out, entity;
      switch (name) {
        case 'deplacer':
          out = move(s, user, b);
          entity = 'jobs';
          break;
        case 'commande':
          out = order(s, modules, b);
          entity = 'logistique';
          break;
        case 'modele':
          out = saveModel(s, modules, b);
          entity = 'bureau';
          break;
        case 'retirer':
          out = { id: records(s, 'bureau').remove('modele', b.id, b.version) };
          entity = 'bureau';
          break;
        case 'installer':
          out = install(s, modules, b, user, security);
          entity = 'jobs';
          break;
        default:
          ensure(false, 404, 'Opération inconnue.');
      }
      security.log(user, 'bureau-' + name, entity, out.id);
      return out;
    });
    return json(res, result);
  };
}
module.exports = { service };
