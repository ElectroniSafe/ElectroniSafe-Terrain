// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function ensure(condition, status, message) {
  if (!condition) throw new RequestError(status, message);
}

function object(value) {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 400, 'Objet JSON attendu.');
  return value;
}

function text(value, label, max = 180, required = false) {
  if (value === undefined && !required) return '';
  ensure(typeof value === 'string' && !value.includes('\0'), 400, label + ' invalide.');
  const result = value.trim();
  ensure(!required || result, 400, label + ' obligatoire.');
  ensure(result.length <= max, 400, label + ' trop long.');
  return result;
}

function identifier(value) {
  ensure(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value), 400, 'Identifiant invalide.');
  return value;
}

function email(value, required = true) {
  const result = text(value, 'E-mail', 254, required).toLowerCase();
  ensure(!result || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result), 400, 'E-mail invalide.');
  return result;
}

function day(value, required = false) {
  const result = text(value, 'Date', 10, required);
  if (!result) return '';
  const date = new Date(result + 'T00:00:00Z');
  ensure(
    /^\d{4}-\d{2}-\d{2}$/.test(result) &&
      Number.isFinite(date.valueOf()) &&
      date.toISOString().slice(0, 10) === result,
    400,
    'Date invalide.',
  );
  return result;
}

function choice(value, options, label) {
  ensure(options.includes(value), 400, label + ' invalide.');
  return value;
}

function bool(value, fallback = false) {
  if (value === undefined) return fallback;
  ensure(typeof value === 'boolean', 400, 'Valeur booléenne attendue.');
  return value;
}

function number(value, min, max, label, integer = true) {
  ensure(
    Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value)),
    400,
    label + ' invalide.',
  );
  return value;
}

function list(value, limit, label) {
  if (value === undefined) return [];
  ensure(Array.isArray(value) && value.length <= limit, 400, 'Limite de ' + limit + ' ' + label + '.');
  return value;
}

function user(body, role) {
  return {
    name: text(body.name, 'Nom', 140, true),
    email: email(body.email),
    phone: text(body.phone, 'Téléphone', 40),
    active: bool(body.active, true),
    role,
  };
}

function client(body) {
  return {
    name: text(body.name, 'Nom du client', 180, true),
    contact: text(body.contact, 'Contact'),
    phone: text(body.phone, 'Téléphone', 40),
    email: email(body.email, false),
    address: text(body.address, 'Adresse', 350, true),
    zip: text(body.zip, 'Code postal', 20),
    city: text(body.city, 'Ville', 120, true),
    notes: text(body.notes, 'Notes', 5000),
  };
}

function equipment(body) {
  return {
    clientId: identifier(body.clientId),
    kind: choice(body.kind, ['Alarme', 'Vidéo', 'Autre'], 'Famille'),
    name: text(body.name, 'Nom du matériel', 180, true),
    brand: text(body.brand, 'Marque'),
    model: text(body.model, 'Modèle'),
    serial: text(body.serial, 'Numéro de série'),
    location: text(body.location, 'Emplacement', 350),
    battery: day(body.battery),
    installed: day(body.installed),
  };
}

function contract(body) {
  const start = day(body.start, true);
  const end = day(body.end, true);
  ensure(start <= end, 400, 'La fin du contrat précède son début.');
  return {
    clientId: identifier(body.clientId),
    number: text(body.number, 'Numéro de contrat', 100, true),
    start,
    end,
    amount: Math.round(number(body.amount, 0, 1e9, 'Montant', false) * 100) / 100,
    paid: bool(body.paid),
    visits: number(body.visits, 0, 366, 'Nombre de visites'),
    notes: text(body.notes, 'Notes', 5000),
  };
}

function job(body) {
  const date = day(body.date, true);
  const next = day(body.next);
  ensure(!next || next > date, 400, 'La prochaine visite doit être postérieure à cette intervention.');
  ensure(
    typeof body.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.time),
    400,
    'Heure invalide.',
  );
  const seen = new Set();
  const lines = list(body.lines, 500, 'lignes').map((line) => {
    object(line);
    const equipmentId = identifier(line.equipmentId);
    ensure(!seen.has(equipmentId), 400, 'Matériel en double dans cette intervention.');
    seen.add(equipmentId);
    return {
      equipmentId,
      action: text(line.action, 'Action', 5000),
      battery: bool(line.battery),
      photos: list(line.photos, 6, 'photos par matériel'),
    };
  });

  return {
    clientId: identifier(body.clientId),
    userId: body.userId === null ? null : identifier(body.userId),
    contractId: body.contractId === '' || body.contractId === undefined ? '' : identifier(body.contractId),
    date,
    time: body.time,
    duration: number(body.duration, 1, 1440, 'Durée'),
    type: choice(body.type, ['Maintenance', 'Installation', 'Dépannage'], 'Type d’intervention'),
    status: choice(body.status, ['planned', 'active', 'done'], 'Statut'),
    notes: text(body.notes, 'Consigne', 5000),
    summary: text(body.summary, 'Conclusion', 10000),
    lines,
    next,
  };
}

module.exports = {
  day,
  number,
  bool,
  choice,
  RequestError,
  ensure,
  object,
  text,
  identifier,
  email,
  user,
  client,
  equipment,
  contract,
  job,
};
