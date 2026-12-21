// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash } = require('node:crypto');
const { records } = require('./dossiers');
const { ensure, text, choice, number, day, identifier, object } = require('./validation');
const { plus } = require('./conservation');
const { currentOwner } = require('./sites');
const { signature } = require('./rapports');
const stocks = require('./stocks');
const logistic = require('./logistique');
const key = (t) =>
  String(t || '')
    .trim()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .toUpperCase();
const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const amount = (q) => number(q, 1, 99999, 'Quantité');
const find = (rows, id) => {
  const x = rows.find((row) => row.id === identifier(id));
  ensure(x, 409, 'Élément indisponible. Rechargez la page.');
  return x;
};
const age = { days: 1095 };
const rowId = (s, id) => s.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(id);
function quoteNeeds(s, inv, orders, now) {
  if (!rowId(s, 'gestion_docs')) return [];
  const quotes = s.db
    .prepare('SELECT * FROM gestion_docs ORDER BY rowid')
    .all()
    .map((row) => ({ ...JSON.parse(row.data), id: row.id, number: row.number, clientId: row.clientId }))
    .filter(
      (q) =>
        q.kind === 'devis' &&
        q.accepted &&
        currentOwner(q) &&
        !q.cancelled &&
        (!q.expires || q.expires > now) &&
        currentOwner(s.get('clients', q.clientId)) &&
        (!q.visitId || s.get('jobs', q.visitId)?.status !== 'done'),
    );
  const refs = inv.items.filter((i) => i.kind === 'piece');
  const availability = new Map(refs.map((i) => [i.id, { free: Math.max(i.free, 0), incoming: 0 }]));
  for (const o of orders)
    if (!o.cancelled)
      for (const l of o.lines) {
        const a = availability.get(l.itemId);
        if (a) a.incoming += l.qty - l.received;
      }
  const stockByRef = new Map(refs.map((item) => [key(item.ref), item]));
  const catalogue = new Map();
  for (const c of s.list('catalog')) {
    const label = key([c.name, c.brand, c.model].filter(Boolean).join(' · ').slice(0, 220));
    catalogue.set(label, catalogue.has(label) ? null : c.model);
  }
  return quotes
    .sort((a, b) => a.accepted.localeCompare(b.accepted) || a.id.localeCompare(b.id))
    .map((q) => {
      const demand = new Map(),
        unmatched = [];
      const lines = q.materials?.length ? q.materials : (q.lines || []).filter((l) => l.unit === 'unité');
      for (const l of lines) {
        const ref = l.ref || catalogue.get(key(l.label)),
          it = stockByRef.get(key(ref));
        if (!it || !Number.isInteger(l.qty) || l.qty <= 0) {
          unmatched.push(l.label || ref || 'Sans référence');
          continue;
        }
        demand.set(it, (demand.get(it) || 0) + l.qty);
      }
      return {
        id: q.id,
        number: q.number,
        unmatched,
        lines: [...demand].map(([it, qty]) => {
          const a = availability.get(it.id);
          const held = inv.held
            .filter((r) => r.jobId === q.visitId && r.itemId === it.id)
            .reduce((n, r) => n + r.qty, 0);
          const free = Math.min(a.free, Math.max(0, qty - held));
          a.free -= free;
          const incoming = Math.min(a.incoming, Math.max(0, qty - held - free));
          a.incoming -= incoming;
          return {
            itemId: it.id,
            ref: it.ref,
            supplier: it.supplier,
            qty,
            held,
            free,
            incoming,
            buy: Math.max(0, qty - held - free - incoming),
          };
        }),
      };
    })
    .filter((q) => q.lines.length || q.unmatched.length);
}
function locations(s, inv, r, l, now) {
  const drivers = l.list('driver');
  const fleet = l.list('vehicle').filter((x) => !x.retired);
  const places = [
    { id: 'principal', label: 'Dépôt principal', driver: null },
    ...r.list('depot').map((x) => ({ id: x.id, label: x.label })),
  ];
  for (const v of fleet) {
    const current = drivers.find((x) => x.vehicleId === v.id);
    if (current && s.get('users', current.userId)?.active)
      places.push({ id: v.id, label: v.label, driver: current.userId });
  }
  const positions = r.list('balance');
  const reservations = r.list('held').filter((x) => {
    const job = s.get('jobs', x.jobId);
    return x.until >= now && job && job.clientId === x.clientId && job.status !== 'done' && currentOwner(job);
  });
  const changes = s.db.prepare('SELECT itemId,max(rowid) AS rev FROM stock_movements GROUP BY itemId').all();
  const locked = stocks.quarantine(s);
  for (const p of places) {
    p.levels = inv.items.map((item) => {
      const local = p.driver === undefined;
      const position = positions.find((x) => x.place === p.id && x.itemId === item.id);
      const qty = local
        ? position?.qty || 0
        : inv.levels.find((b) => b.userId === p.driver && b.itemId === item.id)?.qty || 0;
      const held =
        p.id === 'principal'
          ? inv.held.filter((x) => x.itemId === item.id).reduce((n, v) => n + v.qty, 0)
          : local
            ? reservations
                .filter((x) => x.place === p.id && x.itemId === item.id)
                .reduce((n, v) => n + v.qty, 0)
            : 0;
      const hold = locked.has(item.id);
      return {
        id: item.id,
        kind: item.kind,
        ref: item.ref,
        qty,
        held,
        free: hold ? 0 : Math.max(qty - held, 0),
        locked: hold,
        revision: local ? position?.version || 0 : changes.find((row) => row.itemId === item.id)?.rev || 0,
      };
    });
  }
  return { places, reservations };
}
function select(s, user, now) {
  const r = records(s, 'patrimoine'),
    l = records(s, 'logistique');
  const handovers = r
    .list('passation')
    .filter(
      (x) => !x.finished && !x.cancelled && (user.role === 'admin' || [x.from, x.to].includes(user.id)),
    );
  if (user.role !== 'admin') return { handovers };
  const inv = logistic.inventory(s);
  const orders = l.list('order');
  const users = s
    .list('users')
    .filter((u) => u.active && !require('./equipe').limit(s, u.id))
    .map((u) => ({ id: u.id, name: u.name }));
  const jobs = s
    .list('jobs')
    .filter((j) => currentOwner(j) && j.status !== 'done' && currentOwner(s.get('clients', j.clientId)))
    .map((j) => ({ id: j.id, date: j.date, site: s.get('clients', j.clientId).name, clientId: j.clientId }));
  const lots = l.list('lot');
  const traces = l
    .list('trace')
    .filter((x) => lots.some((l) => l.id === x.lotId && l.recalled))
    .map((x) => ({
      ...x,
      site: s.get('clients', x.clientId)?.name,
      model: s.get('equipment', x.equipmentId)?.model,
    }));
  return {
    ...locations(s, inv, r, l, now),
    jobs,
    handovers,
    users,
    lots,
    traces,
    quotes: quoteNeeds(s, inv, orders, now),
    items: inv.items,
    transit: r.list('transit').filter((x) => !x.arrived),
    counts: r.list('count').filter((x) => !x.closed),
    assets: r.list('asset'),
    loans: r.list('loan').map(({ ink, ...x }) => x),
    repairs: r.list('repair'),
    replies: r.list('reply'),
  };
}
function change({ s, r }, p, level, n) {
  if (!n) return;
  ensure(
    Number.isSafeInteger(level.qty + n) && level.qty + n >= level.held,
    409,
    'Stock insuffisant ou quantité réservée.',
  );
  if (p.driver !== undefined) {
    stocks.adjust(s, level.id, p.driver, n);
    stocks.movement(
      s,
      n > 0 ? 'entree' : 'sortie',
      level.id,
      Math.abs(n),
      n < 0 ? p.driver : null,
      n > 0 ? p.driver : null,
    );
  } else {
    const line = r.list('balance').find((b) => b.place === p.id && b.itemId === level.id);
    const data = { place: p.id, itemId: level.id, qty: level.qty + n };
    if (line) r.update('balance', line.id, line.version, data, { days: 3650 });
    else r.insert('balance', data, { days: 3650 });
    const depot = r.get('depot', p.id);
    r.update('depot', depot.id, depot.version, depot, { days: 3650 });
  }
}
function order({ s, d, b, l, now }) {
  const quote = find(d.quotes, b.id);
  const line = quote.lines.find((i) => i.itemId === identifier(b.itemId));
  ensure(line?.buy && b.confirm === true, 409, 'Besoin déjà couvert ou non confirmé.');
  const supplier = line.supplier || text(b.supplier, 'Fournisseur', 180, true);
  const id = logistic.order({
    r: l,
    d: { items: d.items, date: now, orders: l.list('order') },
    b: { supplier, expected: b.expected, lines: [{ itemId: line.itemId, qty: line.buy }] },
  });
  const o = l.get('order', id);
  return l.update('order', id, o.version, { ...o, origin: 'devis', quoteId: quote.id }, age);
}
function depot({ d, b, r }) {
  const label = text(b.label, 'Nom du dépôt', 80, true);
  ensure(!d.places.some((p) => key(p.label) === key(label)), 409, 'Nom déjà utilisé.');
  return r.insert('depot', { label }, { days: 3650 });
}
function transfer(ctx) {
  const { s, d, b, r, now } = ctx;
  const origin = find(d.places, b.from),
    target = find(d.places, b.to);
  const item = find(origin.levels, b.itemId),
    qty = amount(b.qty);
  stocks.availableItem(s, item.id);
  ensure(origin.id !== target.id && item.free >= qty, 409, 'Lieux identiques, stock absent ou réservé.');
  change(ctx, origin, item, -qty);
  return r.insert(
    'transit',
    { from: origin.id, to: target.id, ref: item.ref, itemId: item.id, qty, sent: now },
    age,
  );
}
function receive(ctx) {
  const { d, b, r, now } = ctx;
  const t = find(d.transit, b.id);
  const dest = find(d.places, b.return ? t.from : t.to);
  const level = find(dest.levels, t.itemId);
  change(ctx, dest, level, t.qty);
  return r.update('transit', t.id, t.version, { ...t, arrived: now, returned: !!b.return }, age);
}
function reserve({ d, r, b, s, now }) {
  const location = find(d.places, b.place);
  ensure(location.driver === undefined, 400, 'Réservation de dépôt secondaire requise.');
  const item = find(location.levels, b.itemId),
    job = find(d.jobs, b.jobId);
  const held = d.reservations.find(
    (x) => x.place === location.id && x.itemId === item.id && x.jobId === job.id,
  );
  const qty = number(b.qty, 0, 99999, 'Quantité');
  if (qty) {
    stocks.availableItem(s, item.id);
    ensure(
      job.date >= now && job.date <= plus(now, 0, 364) && item.free + (held?.qty || 0) >= qty,
      409,
      'Stock indisponible ou intervention hors période.',
    );
  } else {
    ensure(held, 409, 'Aucune réservation à libérer.');
    return r.remove('held', held.id, held.version);
  }
  const data = { place: location.id, jobId: job.id, itemId: item.id, qty, until: job.date };
  return held
    ? r.update('held', held.id, held.version, data, { days: 365 })
    : r.insert('held', data, { clientId: job.clientId, days: 365 });
}
function inventory({ d, r, b, now }) {
  const dest = find(d.places, b.place),
    level = find(dest.levels, b.itemId);
  const measured = number(b.qty, 0, 99999, 'Comptage');
  return r.insert(
    'count',
    {
      place: dest.id,
      itemId: level.id,
      date: now,
      measured,
      quantity: level.qty,
      ref: level.ref,
      revision: hash(level),
      driver: dest.driver,
    },
    { days: 90 },
  );
}
function inventorygroup(ctx) {
  const { d, b } = ctx;
  const place = find(d.places, b.place);
  const family = choice(b.kind, ['piece', 'pile', 'batterie'], 'Famille');
  const items = place.levels.filter((x) => x.kind === family);
  ensure(
    Array.isArray(b.counts) &&
      b.counts.length > 0 &&
      b.counts.length <= 100 &&
      b.counts.length === items.length,
    400,
    'Vérifiez la liste des références.',
  );
  const seen = new Set();
  let first;
  for (const entry of b.counts) {
    const itemId = find(items, object(entry).itemId).id;
    ensure(!seen.has(itemId), 400, 'Référence répétée.');
    seen.add(itemId);
    const id = inventory({ ...ctx, b: { place: place.id, itemId, qty: entry.qty } });
    if (!first) first = id;
  }
  return first;
}
function adjust(ctx) {
  const { s, d, r, b, now } = ctx;
  const count = find(d.counts, b.id);
  if (!b.cancel) {
    const place = find(d.places, count.place),
      level = find(place.levels, count.itemId);
    stocks.availableItem(s, level.id);
    ensure(
      hash(level) === count.revision && place.driver === count.driver,
      409,
      'Mouvement depuis le comptage. Recomptez et retirez ce relevé.',
    );
    ensure(b.confirm === true, 400, 'Validation attendue.');
    change(ctx, place, level, count.measured - level.qty);
  }
  return r.update(
    'count',
    count.id,
    count.version,
    { ...count, closed: now, cancelled: !!b.cancel, motif: text(b.motif, 'Justificatif', 250, true) },
    { days: 90 },
  );
}
function handover({ d, r, b, l, now }) {
  const vehicle = find(d.places, b.place),
    to = find(d.users, b.userId);
  ensure(
    vehicle.driver &&
      to.id !== vehicle.driver &&
      !l.list('driver').some((x) => x.userId === to.id) &&
      !d.handovers.some((x) => x.place === vehicle.id),
    409,
    'Vérifiez les conducteurs ou la passation en attente.',
  );
  ensure(!vehicle.levels.some((x) => x.qty < 0), 409, 'Régularisez les écarts négatifs avant la passation.');
  const snapshot = vehicle.levels.filter((x) => x.qty).map(({ ref, qty, kind }) => ({ ref, qty, kind }));
  return r.insert(
    'passation',
    {
      place: vehicle.id,
      label: vehicle.label,
      from: vehicle.driver,
      to: to.id,
      date: now,
      snapshot,
      stamp: hash(vehicle.levels),
      remarks: text(b.remarks, 'Écarts', 650, true),
      agreed: [],
    },
    { days: 30 },
  );
}
function accept({ s, r, l, user, b, now }) {
  const entry = r.get('passation', identifier(b.id));
  ensure(entry && !entry.cancelled && !entry.finished, 409, 'Passation close ou absente.');
  if (b.cancel && user.role === 'admin')
    return r.update('passation', entry.id, entry.version, { ...entry, cancelled: now }, { days: 180 });
  ensure(
    b.confirm === true && [entry.from, entry.to].includes(user.id) && !entry.agreed.includes(user.id),
    403,
    'Confirmation personnelle requise.',
  );
  const driver = l.list('driver').find((x) => x.vehicleId === entry.place);
  const { places } = locations(s, logistic.inventory(s), r, l, now);
  const current = find(places, entry.place);
  ensure(
    driver?.userId === entry.from &&
      hash(current.levels) === entry.stamp &&
      !l.list('driver').some((x) => x.userId === entry.to) &&
      s.get('users', entry.to)?.active &&
      !require('./equipe').limit(s, entry.to),
    409,
    'Affectation ou contenu modifié. Recommencez la passation.',
  );
  entry.agreed.push(user.id);
  if (entry.agreed.length === 2) {
    ensure(
      !s.db.prepare('SELECT 1 FROM stock_balances WHERE userId=? AND qty<>0').get(entry.to),
      409,
      'Le nouveau conducteur doit restituer son chargement précédent.',
    );
    for (const i of current.levels)
      if (i.qty) {
        stocks.availableItem(s, i.id);
        stocks.adjust(s, i.id, entry.from, -i.qty);
        stocks.adjust(s, i.id, entry.to, i.qty);
        stocks.movement(s, 'passation', i.id, i.qty, entry.from, entry.to);
      }
    s.db.prepare('DELETE FROM stock_loads WHERE userId IN (?,?)').run(entry.from, entry.to);
    l.update('driver', driver.id, driver.version, { ...driver, userId: entry.to }, { days: 180 });
    entry.finished = now;
  }
  return r.update('passation', entry.id, entry.version, entry, { days: entry.finished ? 180 : 30 });
}
function trace({ s, l, b, user, now }) {
  const e = s.get('equipment', identifier(b.equipmentId));
  ensure(e && e.clientId === b.clientId && !e.retiredOn && currentOwner(e), 403, 'Matériel inaccessible.');
  if (user.role !== 'admin')
    ensure(
      s
        .where('SELECT * FROM jobs WHERE clientId=? AND userId=?', e.clientId, user.id)
        .some((j) => currentOwner(j) && j.status !== 'done' && j.date === now),
      403,
      'Votre visite du jour doit être ouverte.',
    );
  const lots = l.list('lot');
  const code = key(text(b.serial, 'Lot', 100, true));
  const matches = lots.filter(
    (x) =>
      key(x.code) === code &&
      (x.kind === 'piece'
        ? key(x.ref) === key(e.model)
        : (e.power || []).some((z) => z.kind === x.kind && key(z.ref) === key(x.ref))),
  );
  ensure(matches.length === 1, 409, 'Lot absent, ambigu ou incompatible.');
  // Seul le lot rappelé est refusé : un autre lot scanné de la même référence reste posable.
  const lot = matches[0];
  const device = { ...e, power: e.power || [], retired: e.retiredOn };
  return logistic.trace({
    r: l,
    d: { lots, devices: [device], date: now, traces: l.list('trace', e.clientId) },
    b: { equipmentId: e.id, qty: amount(b.qty), date: now, id: lot.id },
  });
}
function recall({ s, d, b, l, now }) {
  return logistic.recall({ s, r: l, d: { lots: d.lots, date: now }, b });
}
function reply({ s, d, b, r, now, user }) {
  const t = find(d.traces, b.id);
  const action = choice(b.action, ['À contacter', 'Accord', 'Refus', 'Visite proposée'], 'Réponse');
  const note = text(b.note, 'Suite donnée', 350, true);
  const date = action === 'Visite proposée' ? day(b.date, true) : '';
  let jobId = '';
  if (date) {
    ensure(
      date >= now && !d.replies.some((x) => x.traceId === t.id && x.jobId && s.get('jobs', x.jobId)),
      409,
      'Visite déjà proposée ou date passée.',
    );
    const client = s.get('clients', t.clientId);
    ensure(
      currentOwner(client) && client.maintenanceMinutes,
      409,
      'Renseignez la durée de maintenance du site.',
    );
    jobId = require('./business').mutate(s, user, 'jobs', 'POST', null, {
      clientId: t.clientId,
      type: 'Maintenance',
      date,
      time: '09:00',
      duration: client.maintenanceMinutes,
      status: 'planned',
      userId: null,
      lines: [],
      notes: 'Rappel de lot à vérifier sur place',
    }).id;
  }
  return r.insert(
    'reply',
    { traceId: t.id, at: now, action, date, note, jobId },
    { days: 365, clientId: t.clientId },
  );
}
function release(ctx) {
  const { d, b, l, now } = ctx;
  const lot = find(d.lots, b.id);
  ensure(
    lot.recalled && !lot.released && lot.used < lot.qty && b.confirm === true,
    409,
    'Aucun rappel à isoler.',
  );
  const location = find(d.places, b.place),
    item = find(location.levels, lot.itemId);
  const remaining = lot.qty - lot.used - (lot.removed || 0);
  const remove = number(b.qty, 1, remaining, 'Quantité retirée');
  ensure(
    !d.transit.some((x) => x.itemId === lot.itemId) && item.qty >= remove,
    409,
    'Terminez les transferts ou vérifiez le stock à cet endroit.',
  );
  change(ctx, location, item, -remove);
  lot.removed = (lot.removed || 0) + remove;
  lot.removalProof = text(b.proof, 'Justification du retrait', 250, true);
  if (remaining === remove) lot.released = now;
  return l.update('lot', lot.id, lot.version, lot, { days: 1825 });
}
function unique(d, serial, id) {
  ensure(
    !d.assets.some((x) => x.id !== id && key(x.serial) === key(serial)),
    409,
    'Série déjà inscrite dans le parc de prêt.',
  );
}
function asset({ d, r, b, s, now }) {
  const serial = text(b.serial, 'Numéro de série', 120, true);
  unique(d, serial);
  ensure(
    !s.list('equipment').some((e) => currentOwner(e) && !e.retiredOn && key(e.serial) === key(serial)),
    409,
    'Série déjà en service chez un client.',
  );
  return r.insert(
    'asset',
    { serial, model: text(b.model, 'Modèle', 180, true), state: 'disponible', date: now },
    { days: 3650 },
  );
}
function lend({ s, r, d, b, now }) {
  const a = find(d.assets, b.id);
  const client = s.get('clients', identifier(b.clientId));
  ensure(currentOwner(client) && a.state === 'disponible', 409, 'Matériel ou site indisponible.');
  const due = day(b.due, true);
  ensure(
    due >= now &&
      due <= plus(now, 12) &&
      !s.list('equipment').some((e) => currentOwner(e) && !e.retiredOn && key(e.serial) === key(a.serial)),
    409,
    'Vérifiez la série et la date de restitution dans l’année à venir.',
  );
  const ink = signature(b.signature);
  ensure(ink && b.confirm === true, 400, 'Signature et accord du client requis.');
  const id = r.insert(
    'loan',
    {
      assetId: a.id,
      model: a.model,
      serial: a.serial,
      date: now,
      due,
      condition: text(b.condition, 'État au départ', 350, true),
      ink: JSON.parse(ink),
    },
    { days: 1095, clientId: client.id },
  );
  r.update('asset', a.id, a.version, { ...a, state: 'prêté', date: now }, { days: 3650 });
  return id;
}
function repair({ s, r, d, b, now }) {
  const a = find(d.assets, b.id);
  const action = choice(
    b.action,
    ['retour', 'envoi', 'diagnostic', 'devis', 'réception', 'validation'],
    'Étape',
  );
  const note = text(b.note, 'Observations', 550, true);
  const row = { assetId: a.id, date: now, action, note, serial: a.serial };
  switch (action) {
    case 'retour': {
      ensure(a.state === 'prêté', 409, 'Aucun prêt en cours.');
      const loan = d.loans.find((x) => x.assetId === a.id && !x.returned);
      if (loan) {
        const saved = r.get('loan', loan.id);
        r.update('loan', saved.id, saved.version, { ...saved, returned: now, receipt: note }, age);
      } else ensure(b.confirm === true, 409, 'Prêt purgé, confirmez la récupération physique de la pièce.');
      a.state = 'à contrôler';
      break;
    }
    case 'envoi':
      ensure(['disponible', 'à contrôler'].includes(a.state), 409, 'Retour de prêt préalable nécessaire.');
      a.state = 'expédié';
      break;
    case 'diagnostic':
      ensure(a.state === 'expédié', 409, 'Saisir d’abord l’envoi.');
      a.state = 'diagnostiqué';
      break;
    case 'devis':
      ensure(a.state === 'diagnostiqué', 409, 'Diagnostic manquant.');
      row.cents = number(b.cents, 0, 100000000, 'Coût en centimes');
      a.state = 'chiffré';
      break;
    case 'réception':
      ensure(['diagnostiqué', 'chiffré'].includes(a.state), 409, 'Diagnostic attendu avant la réception.');
      if (b.serial) {
        const serial = text(b.serial, 'Nouvelle série', 120, true);
        unique(d, serial, a.id);
        ensure(
          !s.list('equipment').some((e) => currentOwner(e) && !e.retiredOn && key(e.serial) === key(serial)),
          409,
          'Série déjà en service.',
        );
        row.next = serial;
        a.serial = serial;
      }
      a.state = 'à contrôler';
      break;
    case 'validation':
      ensure(
        a.state === 'à contrôler' && b.confirm === true,
        409,
        'Confirmez le contrôle de remise en service.',
      );
      a.state = 'disponible';
  }
  r.update('asset', a.id, a.version, { ...a, date: now }, { days: 3650 });
  return r.insert('repair', row, age);
}
async function pdf(loan, client) {
  const PDF = require('pdfkit');
  const pdf = new PDF({
    size: 'A4',
    margin: 55,
    info: { Title: 'Bon de prêt', Author: 'ElectroniSafe Terrain' },
  });
  const parts = [];
  const output = new Promise((resolve, reject) =>
    pdf
      .on('data', (x) => parts.push(x))
      .on('end', () => resolve(Buffer.concat(parts)))
      .on('error', reject),
  );
  pdf.fillColor('#09223c').font('Helvetica-Bold').fontSize(22).text('Bon de prêt').moveDown();
  const fr = (d) => d.split('-').reverse().join('/');
  pdf.fontSize(12).font('Helvetica').text(client.name).moveDown();
  pdf
    .text('Matériel · ' + loan.model)
    .text('N° de série · ' + loan.serial)
    .moveDown()
    .text('Remis le ' + fr(loan.date) + ' · Restitution prévue le ' + fr(loan.due))
    .moveDown();
  pdf.text('État au départ').text(loan.condition).moveDown();
  pdf.text('Réception confirmée par ' + loan.ink.name);
  if (pdf.y > 638) pdf.addPage();
  const y = pdf.y;
  for (const stroke of loan.ink.strokes) {
    stroke.forEach(([a, b], n) => pdf[n ? 'lineTo' : 'moveTo'](55 + a * 0.42, y + b * 0.42));
    pdf.stroke();
  }
  pdf.end();
  return output;
}
const actions = {
  order,
  depot,
  transfer,
  receive,
  reserve,
  inventory,
  inventorygroup,
  adjust,
  handover,
  accept,
  trace,
  recall,
  reply,
  release,
  asset,
  lend,
  repair,
};
module.exports = { select, actions, pdf };
