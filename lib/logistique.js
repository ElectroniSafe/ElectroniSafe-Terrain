// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const v = require('./validation');
const { ensure, identifier, number, choice, day, object } = v;
const { createHash } = require('node:crypto');
const { json, readJson } = require('./http');
const stocks = require('./stocks');
const team = require('./equipe');
const { today, mutate } = require('./business');
const { records } = require('./dossiers');
const stale = 'Les données ont changé. Actualisez la logistique avant de continuer.';
const refKey = (ref) =>
  String(ref || '')
    .trim()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .toUpperCase();
const unitKey = (u) => u.kind + ':' + refKey(u.ref);
const daysAfter = (date, n) =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
function monthsAfter(date, n) {
  const d = new Date(date + 'T00:00:00Z'),
    start = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n + 1, 0);
  d.setUTCDate(Math.min(start, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
function text(value, label, max = 120, required = true) {
  const s = v.text(value, label, max, required);
  ensure(!/[\p{Cc}\p{Cf}]/u.test(s), 400, label + ' invalide.');
  return s;
}
function before(value, now) {
  const d = day(value, true);
  ensure(d <= now && d >= '1900-01-01', 400, 'Date passée ou actuelle requise.');
  return d;
}
const current = (row) => !!row && !row.formerOwner && !row.archivedOn;
const amount = (cents) => number(cents, 0, 100000000, 'Montant en centimes');
const units = (qty) => number(qty, 1, 99999, 'Quantité');
const add = (map, key, n) => map.set(key, (map.get(key) || 0) + n);
const balance = (s) => s.db.prepare('SELECT itemId,userId,qty FROM stock_balances').all();
function inventory(s) {
  const items = s.db.prepare('SELECT * FROM stock_items ORDER BY norm').all();
  const levels = balance(s),
    held = s.db.prepare('SELECT * FROM stock_reservations').all();
  const depot = new Map(),
    reserved = new Map();
  for (const x of levels) if (!x.userId) depot.set(x.itemId, x.qty);
  const locked = stocks.quarantine(s);
  for (const x of held) add(reserved, x.itemId, x.qty);
  return {
    items: items.map((x) => ({
      ...x,
      free: locked.has(x.id) ? 0 : (depot.get(x.id) || 0) - (reserved.get(x.id) || 0),
    })),
    levels,
    held,
  };
}
// Un seul calcul pour la proposition et le tableau de bord. Déduire une seule
// fois le contenu d’un véhicule, même si plusieurs jours sont planifiés.
function forecast(s, record, now, horizon, inv) {
  const until = daysAfter(now, horizon - 1);
  const items = new Map(inv.items.map((i) => [i.norm, i]));
  const refs = new Map(),
    available = new Map(),
    reservations = new Map();
  for (const it of inv.items) {
    const k = refKey(it.ref);
    refs.set(k, refs.has(k) ? null : it);
  }
  const locked = stocks.quarantine(s);
  for (const x of inv.levels)
    if (x.userId && !locked.has(x.itemId)) available.set(x.userId + '/' + x.itemId, x.qty);
  for (const x of inv.held) reservations.set(x.jobId + '/' + x.itemId, x.qty);
  const demand = new Map(),
    incoming = new Map(),
    warnings = new Set();
  const sites = new Map(
    s
      .list('clients')
      .filter(current)
      .map((c) => [c.id, c]),
  );
  const equipment = new Map();
  for (const e of s.list('equipment')) {
    if (!current(e) || e.retiredOn || !sites.has(e.clientId)) continue;
    if (!equipment.has(e.clientId)) equipment.set(e.clientId, []);
    equipment.get(e.clientId).push(e);
  }
  const history = new Map(),
    processed = new Set();
  const jobs = s
    .list('jobs')
    .filter((j) => current(j) && sites.has(j.clientId) && j.date <= until)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const prior of jobs)
    if (prior.status === 'done') {
      for (const line of prior.lines || [])
        for (const u of line.changes || []) history.set(line.equipmentId + '/' + unitKey(u), prior.date);
    }
  const parts = new Map();
  for (const j of jobs) {
    if (j.status === 'done' || !j.date || j.type === 'Installation') continue;
    const needs = new Map(),
      site = sites.get(j.clientId);
    for (const e of equipment.get(j.clientId) || []) {
      for (const u of e.power || []) {
        const k = unitKey(u),
          dk = e.id + '/' + k;
        if (processed.has(dk)) continue;
        const hint =
          e.power.filter((p) => p.kind === u.kind).length === 1 &&
          (u.kind === 'pile' ? e.battery : e.accumulator);
        const prev = [hint, e.installed, history.get(dk)].filter(Boolean).sort().pop();
        const months = u.months || (u.source && u.replacementMonths);
        if (prev && months && monthsAfter(prev, months) > (j.date < now ? now : j.date)) continue;
        processed.add(dk);
        if (!prev || !months)
          warnings.add(`${site.name} · ${u.ref} · échéance inconnue, quantité à vérifier`);
        const match = items.get(k);
        if (match) add(needs, match.id, u.qty);
        else warnings.add(`${site.name} · ${u.ref} · référence absente du stock`);
      }
    }
    if (!parts.has(j.clientId))
      parts.set(j.clientId, JSON.parse(s.setting('contraintes.v1.site.' + j.clientId) || '{}').parts || []);
    for (const part of parts.get(j.clientId)) {
      const it = refs.get(refKey(part.ref));
      if (!it) {
        warnings.add(`${site.name} · ${part.ref} · référence absente ou ambiguë`);
        continue;
      }
      needs.set(it.id, Math.max(needs.get(it.id) || 0, part.qty));
    }
    for (const [id, n] of needs) {
      const remain = Math.max(0, n - (reservations.get(j.id + '/' + id) || 0));
      const van = j.userId + '/' + id;
      const use = Math.min(remain, Math.max(0, available.get(van) || 0));
      available.set(van, (available.get(van) || 0) - use);
      add(demand, id, remain - use);
    }
  }
  for (const order of record.list('order'))
    if (!order.cancelled) {
      for (const line of order.lines) {
        const remaining = line.qty - line.received;
        if (!remaining) continue;
        if (order.expected <= until) add(incoming, line.itemId, remaining);
        else warnings.add(`${line.ref} · livraison prévue après la période`);
        if (order.expected < now) warnings.add(`${line.ref} · livraison en retard à confirmer`);
      }
    }
  const list = inv.items
    .map((it) => {
      const need = demand.get(it.id) || 0,
        coming = incoming.get(it.id) || 0;
      // Le seuil dépôt est le niveau d'alerte inclusif, viser une unité au-dessus.
      const qty = it.minDepot + 1 + need - it.free - coming;
      return {
        itemId: it.id,
        kind: it.kind,
        ref: it.ref,
        supplier: it.supplier,
        supplierRef: it.supplierRef,
        cost: it.cost,
        free: it.free,
        minDepot: it.minDepot,
        demand: need,
        incoming: coming,
        qty,
      };
    })
    .filter((x) => x.qty > 0);
  return { until, horizon, list, warnings: [...warnings] };
}
function shortages(s) {
  if (!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='stock_items'").get()) return [];
  return forecast(s, records(s, 'logistique'), today(), 30, inventory(s)).list;
}
function deviceRows(s) {
  const sites = new Map(
    s
      .list('clients')
      .filter(current)
      .map((x) => [x.id, x.name]),
  );
  const returns = new Set(
    s.db
      .prepare('SELECT equipmentId FROM stock_returns')
      .all()
      .map((row) => row.equipmentId),
  );
  return s
    .list('equipment')
    .filter((x) => current(x) && sites.has(x.clientId))
    .map((e) => ({
      id: e.id,
      version: e.version,
      clientId: e.clientId,
      site: sites.get(e.clientId),
      name: e.name,
      location: e.location,
      serial: e.serial || '',
      model: e.model,
      brand: e.brand,
      retired: e.retiredOn,
      installed: e.installed,
      power: (e.power || []).map((u) => ({ kind: u.kind, ref: u.ref })),
      returned: returns.has(e.id),
    }));
}
function snapshot(s, r, now, horizon) {
  const inv = inventory(s),
    devices = deviceRows(s),
    deviceIds = new Set(devices.map((x) => x.id));
  const sites = new Map(
    s
      .list('clients')
      .filter(current)
      .map((x) => [x.id, x.name]),
  );
  const users = s
    .list('users')
    .filter((u) => u.active)
    .map((u) => ({ id: u.id, name: u.name, role: u.role, range: team.limit(s, u.id) }));
  const missions = r.list('mission');
  const missionIds = new Set(missions.map((x) => x.jobId));
  const jobs = s
    .list('jobs')
    .filter((j) => current(j) && sites.has(j.clientId) && (missionIds.has(j.id) || ready(j)))
    .map((j) => ({
      id: j.id,
      version: j.version,
      userId: j.userId,
      status: j.status,
      date: j.date,
      time: j.time,
      site: sites.get(j.clientId),
      clientId: j.clientId,
      type: j.type,
    }));
  const state = {
    date: now,
    items: inv.items,
    users,
    devices,
    jobs,
    forecast: forecast(s, r, now, horizon, inv),
    orders: r.list('order'),
    receipts: r.list('receipt'),
    fleet: r.list('vehicle'),
    events: r.list('event'),
    drivers: r.list('driver'),
    lots: r.list('lot'),
    traces: r.list('trace').filter((x) => deviceIds.has(x.equipmentId)),
    warranties: r.list('warranty').filter((x) => deviceIds.has(x.equipmentId)),
    missions,
  };
  return { ...state, version: createHash('sha256').update(JSON.stringify(state)).digest('hex') };
}
function ready(j) {
  return j.status === 'planned' && !j.timer && !j.summary && !j.lines?.length && !j.next;
}
function find(rows, id) {
  const found = rows.find((x) => x.id === identifier(id));
  ensure(found, 409, stale);
  return found;
}
function order({ r, d, b }) {
  const supplier = text(b.supplier, 'Fournisseur', 180),
    expected = day(b.expected, true);
  ensure(
    expected >= d.date && expected <= daysAfter(d.date, 365),
    400,
    'Réception attendue dans l’année à venir.',
  );
  ensure(
    Array.isArray(b.lines) && b.lines.length > 0 && b.lines.length <= 150,
    400,
    'Choisissez entre 1 et 150 lignes.',
  );
  const seen = new Set();
  const lines = b.lines.map((line) => {
    const x = find(d.items, object(line).itemId);
    ensure(!seen.has(x.id), 400, 'Référence en double.');
    ensure(
      !x.supplier || refKey(x.supplier) === refKey(supplier),
      400,
      'Réunissez les références par fournisseur.',
    );
    seen.add(x.id);
    return {
      itemId: x.id,
      kind: x.kind,
      ref: x.ref,
      supplierRef: x.supplierRef,
      qty: units(line.qty),
      cost: x.cost,
      received: 0,
    };
  });
  const code =
    'BC-' +
    d.date.replace(/-/g, '') +
    '-' +
    String(1 + d.orders.filter((o) => o.date === d.date).length).padStart(3, '0');
  return r.insert('order', { date: d.date, code, supplier, expected, lines }, { days: 1095 });
}
function cancel({ r, d, b }) {
  const o = find(d.orders, b.id);
  ensure(!o.cancelled && o.lines.some((l) => l.received < l.qty), 409, 'Commande déjà soldée.');
  return r.update(
    'order',
    o.id,
    o.version,
    { ...o, cancelled: d.date, reason: text(b.reason, 'Motif', 250) },
    { days: 1095 },
  );
}
function addLot({ r, d }, item, code, qty, date) {
  const existing = d.lots.find((x) => x.itemId === item.id && refKey(x.code) === refKey(code));
  if (existing) {
    ensure(!existing.recalled, 409, 'Ce lot fait l’objet d’un rappel. Isolez les articles.');
    return r.update(
      'lot',
      existing.id,
      existing.version,
      { ...existing, qty: existing.qty + qty, date: existing.date < date ? existing.date : date },
      { days: 1825 },
    );
  }
  return r.insert(
    'lot',
    { itemId: item.id, kind: item.kind, ref: item.ref, code, qty, date, used: 0 },
    { days: 1825 },
  );
}
function receive(ctx) {
  const { s, d, b, r } = ctx;
  const o = find(d.orders, b.id),
    item = find(d.items, b.itemId);
  const line = o.lines.find((l) => l.itemId === item.id);
  const qty = units(b.qty),
    date = before(b.date, d.date);
  ensure(
    date >= o.date && !o.cancelled && line && line.received + qty <= line.qty,
    409,
    'Date ou quantité incompatible avec le reliquat de cette commande.',
  );
  const voucher = text(b.voucher, 'Bon de livraison'),
    invoice = text(b.invoice, 'Facture fournisseur', 120, false);
  const lot = text(b.lot, 'Lot', 100, false);
  ensure(
    !d.receipts.some(
      (x) =>
        x.orderId === o.id &&
        x.itemId === item.id &&
        refKey(x.voucher) === refKey(voucher) &&
        refKey(x.lot) === refKey(lot),
    ),
    409,
    'Cette ligne du bon est déjà réceptionnée.',
  );
  const lotId = lot ? addLot(ctx, item, lot, qty, date) : '';
  stocks.move(s, { action: 'entree', itemId: item.id, qty }, d);
  line.received += qty;
  r.update('order', o.id, o.version, o, { days: 1095 });
  return r.insert(
    'receipt',
    { orderId: o.id, itemId: item.id, qty, date, lot, lotId, invoice, voucher },
    { days: 1095 },
  );
}
function lot(ctx) {
  const { d, b } = ctx;
  const item = find(d.items, b.itemId),
    code = text(b.code, 'N° de lot', 100);
  ensure(
    !d.lots.some((x) => x.itemId === item.id && refKey(x.code) === refKey(code)),
    409,
    'Ce lot existe déjà pour cette référence.',
  );
  return addLot(ctx, item, code, units(b.qty), before(b.date, d.date));
}
function trace({ s, r, d, b }) {
  const l = find(d.lots, b.id),
    e = find(d.devices, b.equipmentId);
  if (s?.suite && s.extensions) stocks.availableItem(s, l.itemId);
  const qty = units(b.qty),
    date = before(b.date, d.date);
  ensure(
    !e.retired && !l.recalled && date >= l.date && (!e.installed || date >= e.installed),
    409,
    'Vérifiez la date de pose, l’appareil et le statut du lot.',
  );
  ensure(l.used + qty <= l.qty, 409, 'Quantité supérieure au solde du lot.');
  const isPiece = l.kind === 'piece';
  ensure(
    isPiece ? refKey(l.ref) === refKey(e.model) && qty === 1 : e.power.some((u) => unitKey(u) === unitKey(l)),
    400,
    'Référence incompatible avec cet appareil.',
  );
  ensure(
    !d.traces.some((t) => t.equipmentId === e.id && (isPiece || (t.lotId === l.id && t.date === date))),
    409,
    'Lot déjà associé à cet appareil.',
  );
  r.update('lot', l.id, l.version, { ...l, used: l.used + qty }, { days: 1825 });
  return r.insert(
    'trace',
    { lotId: l.id, equipmentId: e.id, qty, date },
    { days: 1825, clientId: e.clientId },
  );
}
function recall({ s, r, d, b }) {
  const l = find(d.lots, b.id);
  ensure(!l.recalled, 409, 'Rappel déjà enregistré.');
  if (s.suite && s.extensions && l.qty > l.used) {
    s.db.prepare('DELETE FROM stock_reservations WHERE itemId=?').run(l.itemId);
    const secondary = records(s, 'patrimoine');
    for (const hold of secondary.list('held'))
      if (hold.itemId === l.itemId) secondary.remove('held', hold.id, hold.version);
  }
  return r.update(
    'lot',
    l.id,
    l.version,
    { ...l, recalled: d.date, reason: text(b.reason, 'Motif du rappel', 250) },
    { days: 1825 },
  );
}
function review({ r, d, b }) {
  const t = find(d.traces, b.id),
    l = find(d.lots, t.lotId);
  ensure(l.recalled && !t.checked, 409, 'Aucun contrôle en attente sur cette pose.');
  return r.update(
    'trace',
    t.id,
    t.version,
    { ...t, checked: d.date, result: text(b.result, 'Action menée', 250) },
    { days: 1825 },
  );
}
function warranty({ r, d, b }) {
  const e = find(d.devices, b.equipmentId);
  ensure(e.serial.trim() && !e.retired, 409, 'Renseignez le numéro de série d’un matériel en service.');
  ensure(
    !d.warranties.some((w) => w.equipmentId === e.id && w.serial === e.serial && w.model === e.model),
    409,
    'Garantie déjà saisie sur ce numéro de série.',
  );
  const date = before(b.date, d.date);
  const months = number(b.months, 1, 600, 'Durée de garantie');
  const supplier = text(b.supplier, 'Fournisseur', 180),
    invoice = text(b.invoice, 'Facture fournisseur');
  const receiptId = b.receiptId ? identifier(b.receiptId) : '';
  if (receiptId) {
    const receipt = find(d.receipts, receiptId),
      item = find(d.items, receipt.itemId),
      o = find(d.orders, receipt.orderId);
    ensure(
      item.kind === 'piece' &&
        refKey(item.ref) === refKey(e.model) &&
        refKey(supplier) === refKey(o.supplier) &&
        (!receipt.invoice || receipt.invoice === invoice),
      409,
      'Vérifiez la réception, le fournisseur et la facture.',
    );
    ensure(
      d.warranties.filter((w) => w.receiptId === receiptId).length < receipt.qty,
      409,
      'Toutes les unités de cette réception ont déjà un numéro de série associé.',
    );
  }
  return r.insert(
    'warranty',
    {
      equipmentId: e.id,
      serial: e.serial,
      model: e.model,
      brand: e.brand,
      date,
      supplier,
      invoice,
      receiptId,
      months,
      until: monthsAfter(date, months),
    },
    { days: 3650, clientId: e.clientId },
  );
}
function sendBack({ s, r, d, b }) {
  const w = find(d.warranties, b.id),
    e = find(d.devices, w.equipmentId);
  ensure(
    e.retired && e.serial === w.serial && e.model === w.model && !w.rma,
    409,
    'Vérifiez la dépose et la série de cet appareil.',
  );
  if (!e.returned)
    stocks.supplierReturn(
      s,
      { equipmentId: e.id, token: b.token, confirm: b.confirm, condition: b.condition },
      d.date,
    );
  else ensure(b.confirm === true, 400, 'Confirmation attendue.');
  return r.update(
    'warranty',
    w.id,
    w.version,
    { ...w, rma: text(b.rma, 'N° de retour'), returned: d.date },
    { days: 3650 },
  );
}
function vehicle({ s, r, b, d }) {
  const prev = b.id ? find(d.fleet, b.id) : null;
  ensure(!prev?.retired, 409, 'Véhicule retiré.');
  const label = text(b.label, 'Nom du véhicule', 80),
    plate = refKey(text(b.plate, 'Immatriculation', 24));
  const km = number(b.km, prev?.km || 0, 9999999, 'Kilométrage');
  const dueKm = number(b.dueKm, 0, 9999999, 'Prochain entretien');
  const due = day(b.due),
    inspection = day(b.inspection, true);
  ensure(
    !d.fleet.some(
      (x) => x.id !== prev?.id && !x.retired && x.plate.replace(/[-\s]/g, '') === plate.replace(/[-\s]/g, ''),
    ),
    409,
    'Cette immatriculation est déjà utilisée.',
  );
  ensure(due || dueKm, 400, 'Indiquez le kilométrage ou la date du prochain entretien.');
  const data = { label, plate, km, dueKm, due, inspection };
  const id = prev
    ? r.update('vehicle', prev.id, prev.version, data, { days: 1095 })
    : r.insert('vehicle', data, { days: 1095 });
  const previous = d.drivers.find((x) => x.vehicleId === id);
  if (s.suite && s.extensions && previous && previous.userId !== b.userId)
    ensure(
      !records(s, 'patrimoine')
        .list('transit')
        .some((z) => !z.arrived && [z.from, z.to].includes(id)),
      409,
      'Terminez les transferts avant ce changement.',
    );
  if (s.suite && s.extensions && previous && previous.userId !== b.userId)
    ensure(
      !s.db.prepare('SELECT 1 FROM stock_balances WHERE userId=? AND qty<>0').get(previous.userId),
      409,
      'Véhicule chargé. Faites confirmer la passation ou restituer les pièces avant changement.',
    );
  if (previous && previous.userId !== b.userId) r.remove('driver', previous.id, previous.version);
  if (b.userId && b.userId !== previous?.userId) {
    const u = find(d.users, b.userId);
    ensure(
      !d.drivers.some((x) => x.userId === u.id),
      409,
      'Cet intervenant utilise déjà un véhicule. Libérez-le avant de le réattribuer.',
    );
    r.insert('driver', { vehicleId: id, userId: u.id }, { days: 180 });
  }
  return id;
}
function event({ r, d, b }) {
  const x = find(d.fleet, b.id);
  ensure(!x.retired, 409, 'Véhicule retiré.');
  const type = choice(
    b.type,
    ['Relevé', 'Carburant', 'Entretien', 'Contrôle technique', 'Réparation', 'Autre'],
    'Type d’opération',
  );
  const km = number(b.km, x.km, 9999999, 'Kilométrage');
  const date = before(b.date, d.date);
  ensure(
    !d.events.some((o) => o.vehicleId === x.id && o.date > date),
    409,
    'Le véhicule a déjà un relevé plus récent.',
  );
  const next = { ...x, km };
  if (type === 'Entretien') {
    next.due = day(b.due);
    next.dueKm = number(b.dueKm, 0, 9999999, 'Prochain entretien');
    ensure(
      (next.due || next.dueKm) && (!next.dueKm || next.dueKm > km) && (!next.due || next.due > date),
      400,
      'Précisez la prochaine échéance d’entretien.',
    );
  }
  if (type === 'Contrôle technique') {
    next.inspection = day(b.inspection, true);
    ensure(next.inspection > date, 400, 'Indiquez la prochaine échéance du contrôle.');
  }
  const entry = {
    vehicleId: x.id,
    date,
    type,
    km,
    cost: amount(b.cost),
    ref: text(b.ref, 'N° de justificatif', 100, false),
  };
  r.update('vehicle', x.id, x.version, next, { days: 1095 });
  return r.insert('event', entry, { days: 1095 });
}
function retire({ s, r, d, b }) {
  const x = find(d.fleet, b.id);
  ensure(!x.retired, 409, 'Véhicule déjà retiré.');
  const driver = d.drivers.find((o) => o.vehicleId === x.id);
  if (s.suite && s.extensions) {
    const pending = records(s, 'patrimoine')
      .list('transit')
      .some((z) => !z.arrived && [z.from, z.to].includes(x.id));
    ensure(
      !pending &&
        !(
          driver && s.db.prepare('SELECT 1 FROM stock_balances WHERE userId=? AND qty<>0').get(driver.userId)
        ),
      409,
      'Terminez les transferts et restituez le chargement avant de retirer le véhicule.',
    );
  }
  if (driver) r.remove('driver', driver.id, driver.version);
  return r.update('vehicle', x.id, x.version, { ...x, retired: d.date }, { days: 1095 });
}
function mission({ s, r, user, d, b, security }) {
  const assigned = find(d.users, b.userId);
  ensure(
    assigned.role === 'tech' && assigned.range,
    409,
    'Utilisez un compte technicien limité à une mission temporaire.',
  );
  const job = s.get('jobs', identifier(b.jobId));
  ensure(
    current(job) &&
      ready(job) &&
      job.date >= d.date &&
      !d.missions.some((x) => x.jobId === job.id && x.status !== 'withdrawn'),
    409,
    'Réservez une intervention prévue et sans travaux.',
  );
  ensure(
    team.allowed(s, s.get('users', assigned.id), job.date),
    409,
    'Date en dehors de la mission autorisée.',
  );
  const validThrough = day(b.validThrough, true);
  ensure(validThrough >= job.date, 409, 'Les documents doivent être valides le jour des travaux.');
  ensure(b.confirm === true, 400, 'Vérifiez les pièces et confirmez l’affectation.');
  const data = {
    jobId: job.id,
    userId: assigned.id,
    date: job.date,
    firm: text(b.firm, 'Entreprise'),
    contract: text(b.contract, 'Référence du contrat'),
    insurance: text(b.insurance, 'Référence d’assurance'),
    validThrough,
    cost: amount(b.cost),
    status: 'assigned',
  };
  if (job.userId !== assigned.id) {
    mutate(s, user, 'jobs', 'PUT', job.id, { ...job, userId: assigned.id });
    security.log(user, 'PUT', 'jobs', job.id);
  }
  return r.insert('mission', data, { days: 365, clientId: job.clientId });
}
function decision({ s, r, d, b }) {
  const m = find(d.missions, b.id),
    job = s.get('jobs', m.jobId);
  ensure(m.status === 'assigned', 409, 'Mission déjà traitée.');
  const status = choice(b.status, ['approved', 'rejected', 'withdrawn'], 'Décision');
  const linked = current(job) && job.userId === m.userId && job.clientId === m.clientId;
  if (status === 'withdrawn') {
    ensure(!linked, 409, 'Réaffectez d’abord la visite depuis le planning.');
  } else {
    ensure(linked && job.status === 'done', 409, 'Un rapport clôturé par le compte prévu est nécessaire.');
    if (status === 'approved')
      ensure(job.date <= m.validThrough, 409, 'La couverture documentaire a expiré avant les travaux.');
  }
  return r.update(
    'mission',
    m.id,
    m.version,
    { ...m, status, decisionDate: d.date, result: text(b.result, 'Motif de la décision', 250) },
    { days: 365 },
  );
}
const actions = new Map([
  ['achat-commande', order],
  ['achat-reception', receive],
  ['achat-annulation', cancel],
  ['flotte-vehicule', vehicle],
  ['flotte-releve', event],
  ['flotte-retrait', retire],
  ['garantie-enregistrement', warranty],
  ['garantie-retour', sendBack],
  ['lot-creation', lot],
  ['lot-pose', trace],
  ['lot-rappel', recall],
  ['lot-verification', review],
  ['prestataire-mission', mission],
  ['prestataire-decision', decision],
]);
function service({ database: s, signedIn, security, suspended = false, day: clock = today }) {
  const r = records(s, 'logistique');
  const releaseDriver = `DELETE FROM extension_records WHERE domain='logistique' AND kind='driver'
 AND json_extract(data,'$.userId')=OLD.id;`;
  s.db.exec(`CREATE TRIGGER IF NOT EXISTS logistics_release_driver AFTER UPDATE OF data ON users
 WHEN coalesce(json_extract(NEW.data,'$.active'),0)=0 BEGIN ${releaseDriver} END;
 CREATE TRIGGER IF NOT EXISTS logistics_forget_driver AFTER DELETE ON users BEGIN ${releaseDriver} END;`);
  if (!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='stock_items'").get())
    stocks.service({ database: s, signedIn, security });
  function admin(req) {
    const user = signedIn(req);
    ensure(
      user?.role === 'admin' && user.active !== false && !suspended,
      403,
      'Accès réservé au responsable en activité.',
    );
    return user;
  }
  return async (req, res, path) => {
    const actor = admin(req),
      name = path.slice('/api/logistique/'.length);
    const state = /^state\/([1-9]\d?)$/.exec(name);
    if (state) {
      ensure(req.method === 'GET', 405, 'Utilisez GET.');
      return json(res, snapshot(s, r, clock(), number(+state[1], 1, 90, 'Période')));
    }
    ensure(actions.has(name), 404, 'Opération inconnue.');
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, 128 * 1024));
    const user = admin(req);
    ensure(user.id === actor.id, 403, 'Session modifiée.');
    const id = s.atomic(() => {
      const d = snapshot(s, r, clock(), number(b.horizon, 1, 90, 'Période'));
      ensure(d.version === b.version, 409, stale);
      const target = actions.get(name)({ s, d, b, r, user, security });
      security.log(user, name, 'logistique', target);
      return target;
    });
    return json(res, { id });
  };
}
module.exports = { service, shortages, inventory, order, trace, recall, deviceRows };
