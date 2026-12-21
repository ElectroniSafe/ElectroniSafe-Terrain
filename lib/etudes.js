// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID, randomBytes, createHash, createHmac } = require('node:crypto');
const { today, mutate } = require('./business');
const { currentOwner } = require('./sites');
const { identifier: ID, text, day, bool, choice, ensure, number, object, email } = require('./validation');
const { records } = require('./dossiers');
const store = (s) => records(s, 'chantiers');
const t = (v, n = 180, required = false) => text(v, 'Libellé', n, required);
const num = (v, max = 1000000, int = false) => number(v, 0, max, 'Valeur', int);
const optional = (v) => (v == null || v === '' ? null : num(v));
const array = (v, max) => {
  ensure(Array.isArray(v) && v.length <= max, 400, 'Liste invalide ou trop longue.');
  return v.map(object);
};
const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
function active(s, table, id) {
  const item = s.get(table, ID(id));
  ensure(currentOwner(item), 409, 'Fiche indisponible.');
  return item;
}
function get(s, kind, b) {
  const item = store(s).get(kind, ID(b.id));
  ensure(item, 404, 'Dossier inconnu.');
  ensure(item.version === b.version, 409, 'Dossier modifié. Actualisez la page.');
  if (item.clientId) active(s, 'clients', item.clientId);
  return item;
}
const normalize = (v) => v.trim().toLocaleUpperCase('fr').normalize('NFC').replace(/\s+/g, ' ');
// Liste d'opposition : empreintes salées du courriel et du téléphone, avec la seule date.
// Elle survit à l'échéance des prospects pour qu'une nouvelle saisie ne relance pas la personne.
const OPPOSITION_DAYS = 1095;
function salt(s) {
  let value = s.setting('prospects.opposition.sel');
  if (!value) s.set('prospects.opposition.sel', (value = randomBytes(32).toString('hex')));
  return value;
}
function fingerprints(s, item) {
  const keys = [];
  if (item.email) keys.push('m:' + item.email.trim().toLowerCase());
  let phone = String(item.phone || '').replace(/\D/g, '');
  if (phone.startsWith('0033')) phone = '0' + phone.slice(4);
  else if (phone.startsWith('33') && phone.length === 11) phone = '0' + phone.slice(2);
  if (phone.length >= 6) keys.push('t:' + phone);
  if (!keys.length) return [];
  const key = salt(s);
  return keys.map((k) => createHmac('sha256', key).update(k).digest('hex'));
}
const opposition = (s) => records(s, 'prospects');
function opposedTo(s, item) {
  const prints = new Set(fingerprints(s, item));
  return opposition(s)
    .list('opposition')
    .filter((x) => prints.has(x.print));
}
function oppose(s, item) {
  const known = opposition(s).list('opposition');
  for (const print of fingerprints(s, item)) {
    const old = known.find((x) => x.print === print);
    const data = { print, date: today() };
    if (old) opposition(s).update('opposition', old.id, old.version, data, { days: OPPOSITION_DAYS });
    else opposition(s).insert('opposition', data, { days: OPPOSITION_DAYS });
  }
}
function lead(s, b) {
  const r = store(s);
  const old = b.id ? get(s, 'piste', b) : null;
  ensure(!old || old.stage !== 'Gagnée', 409, 'Affaire déjà convertie.');
  const stage = choice(b.stage, ['Contact', 'Étude', 'Offre', 'Négociation', 'Perdue'], 'Étape');
  const owner = active(s, 'users', b.owner);
  ensure(owner.active, 409, 'Intervenant inactif.');
  const data = {
    name: t(b.name, 140, true),
    origin: t(b.origin, 120, true),
    need: t(b.need, 1000, true),
    contact: t(b.contact),
    email: email(b.email, false),
    phone: t(b.phone, 40),
    owner: owner.id,
    stage,
    next: stage === 'Perdue' ? '' : day(b.next, true),
    reason: stage === 'Perdue' ? t(b.reason, 400, true) : '',
    opposed: bool(b.opposed),
    date: old?.date || today(),
  };
  const listed = opposedTo(s, data);
  if (listed.length && !data.opposed) {
    // Un prospect déjà connu reste opposé. Seul un retrait confirmé par la personne lève l'opposition.
    if (old?.opposed || b.lift === true) {
      ensure(
        b.lift === true,
        409,
        'Opposition enregistrée. Confirmez son retrait à la demande de la personne.',
      );
      for (const x of listed) opposition(s).remove('opposition', x.id, x.version);
    } else data.opposed = true;
  }
  if (data.opposed) oppose(s, data);
  const id = old
    ? r.update('piste', old.id, old.version, data, { days: 365 })
    : r.insert('piste', data, { days: 365 });
  return { id, ...(data.opposed && !bool(b.opposed) ? { opposition: true } : {}) };
}
// Extrait lisible des données détenues sur un prospect, avec l'échéance de conservation.
function leadExtract(s, b) {
  const item = get(s, 'piste', b);
  const fields = [
    'name',
    'contact',
    'email',
    'phone',
    'origin',
    'need',
    'stage',
    'next',
    'reason',
    'date',
    'won',
  ];
  return {
    id: item.id,
    extract: {
      ...Object.fromEntries(fields.filter((k) => item[k]).map((k) => [k, item[k]])),
      opposed: !!item.opposed || opposedTo(s, item).length > 0,
      owner: s.get('users', item.owner)?.name || '',
      conservation: item.expires,
    },
  };
}
// Effacement sur demande : la fiche disparaît, l'opposition éventuelle reste sous forme d'empreinte.
function leadErase(s, b) {
  const item = get(s, 'piste', b);
  if (item.opposed || b.opposed === true) oppose(s, item);
  store(s).remove('piste', item.id, item.version);
  return { id: item.id };
}
function convert(s, user, b) {
  const item = get(s, 'piste', b);
  ensure(!['Gagnée', 'Perdue'].includes(item.stage), 409, 'Cette affaire est fermée.');
  const matches = s
    .list('customers')
    .filter(
      (x) =>
        currentOwner(x) &&
        (normalize(x.name) === normalize(item.name) || (item.email && x.email === item.email)),
    );
  ensure(
    b.customerId || !matches.length || b.distinct === true,
    409,
    'Titulaire similaire. Choisissez son nom ou confirmez la création distincte.',
  );
  const sites = array(b.sites, 20);
  ensure(sites.length, 400, 'Un site au minimum.');
  let customerId = b.customerId
    ? active(s, 'customers', b.customerId).id
    : mutate(s, user, 'customers', 'POST', null, {
        name: item.name,
        contact: item.contact,
        email: item.email,
        phone: item.phone,
      }).id;
  const seen = new Set();
  const ids = sites.map((site) => {
    if (site.siteId) {
      const existing = active(s, 'clients', site.siteId);
      ensure(
        existing.customerId === customerId && !seen.has(existing.id),
        409,
        'Site répété ou autre titulaire.',
      );
      seen.add(existing.id);
      return existing.id;
    }
    const address = t(site.address, 350, true),
      city = t(site.city, 120, true),
      name = t(site.name, 180, true);
    const duplicate = s
      .list('clients')
      .some(
        (c) =>
          currentOwner(c) &&
          c.customerId === customerId &&
          [name, address, city].every((v, i) => normalize(v) === normalize([c.name, c.address, c.city][i])),
      );
    ensure(!duplicate, 409, 'Ce site existe déjà. Sélectionnez sa fiche.');
    return mutate(s, user, 'clients', 'POST', null, {
      name,
      customerId,
      address,
      city,
      zip: site.zip,
      contact: item.contact,
      phone: item.phone,
      email: item.email,
    }).id;
  });
  // Les détails inutiles du prospect ne sont pas dupliqués dans une fiche gagnée.
  store(s).update(
    'piste',
    item.id,
    item.version,
    { name: item.name, origin: item.origin, stage: 'Gagnée', date: item.date, won: today() },
    { days: 365 },
  );
  return { id: item.id, customerId, ids };
}
function sizing(b) {
  const values = [
    'hours',
    'days',
    'storageTB',
    'uplink',
    'poeBudget',
    'channels',
    'recorderRate',
    'disks',
    'maxDisks',
    'baseWatts',
    'baseHours',
    'targetHours',
    'backupWh',
    'efficiency',
    'zones',
    'zoneLimit',
    'partitions',
    'partitionLimit',
    'extensions',
    'extensionLimit',
    'devices',
    'deviceLimit',
  ];
  const v = Object.fromEntries(values.map((k) => [k, optional(b[k])]));
  for (const k of [
    'days',
    'channels',
    'disks',
    'maxDisks',
    'zones',
    'zoneLimit',
    'partitions',
    'partitionLimit',
    'extensions',
    'extensionLimit',
    'devices',
    'deviceLimit',
  ])
    if (v[k] != null) num(v[k], 1000000, true);
  if (v.hours != null) num(v.hours, 24);
  if (b.baseHours === undefined) v.baseHours = 24;
  if (v.baseHours != null) num(v.baseHours, 24);
  if (v.efficiency != null) num(v.efficiency, 100);
  const cameras = array(b.cameras || [], 100).map((c) => ({
    label: t(c.label, 80, true),
    rate: optional(c.rate),
    views: optional(c.views),
    remote: optional(c.remote),
    poe: bool(c.poe),
    watts: optional(c.watts),
    runHours: c.runHours === undefined ? 24 : optional(c.runHours),
    port: optional(c.port),
    link: t(c.link, 80),
  }));
  // Liaisons distantes supplémentaires. Une caméra sans liaison passe par la liaison principale.
  const links = array(b.links || [], 20).map((l) => ({
    label: t(l.label, 80, true),
    rate: optional(l.rate),
  }));
  ensure(
    new Set(links.map((l) => l.label)).size === links.length,
    400,
    'Nommez chaque liaison une seule fois.',
  );
  for (const c of cameras)
    ensure(!c.link || links.some((l) => l.label === c.link), 400, 'Liaison inconnue pour ' + c.label + '.');
  for (const c of cameras) for (const k of ['views', 'remote']) if (c[k] != null) num(c[k], 1000, true);
  for (const c of cameras) if (c.runHours != null) num(c.runHours, 24);
  const valid = (...x) => x.every((n) => n != null);
  const sum = (filter, calc) => {
    const a = cameras.filter(filter).map(calc);
    return a.some((n) => n == null) ? null : a.reduce((a, x) => a + x, 0);
  };
  const load = sum(
    () => true,
    (c) => c.rate,
  );
  const local = sum(
    () => true,
    (c) => (valid(c.rate, c.views) ? c.rate * c.views : null),
  );
  const flow = (c) => (valid(c.rate, c.remote) ? c.rate * c.remote : null);
  const remote = sum(() => true, flow);
  const poe = sum(
    (c) => c.poe,
    (c) => c.watts,
  );
  const cameraWatts = sum(
    () => true,
    (c) => c.watts,
  );
  // La consommation propre du commutateur exclut les ports alimentés.
  const watts = valid(cameraWatts, v.baseWatts) ? v.baseWatts + cameraWatts : null;
  const perDay = valid(load, v.hours) ? (load * v.hours * 3600) / 8e6 : null;
  const compare = (label, x, limit) => ({
    label,
    value: x,
    limit,
    level: !valid(x, limit) ? 'Inconnu' : x > limit ? 'Dépassé' : 'Dans la limite saisie',
  });
  const requested = valid(perDay, v.days) ? perDay * v.days : null;
  const cameraWh = sum(
    () => true,
    (c) => (valid(c.runHours, c.watts) ? c.runHours * c.watts : null),
  );
  const backupHours =
    watts > 0 && valid(v.backupWh, v.efficiency) ? (v.backupWh * v.efficiency) / 100 / watts : null;
  return {
    input: { ...v, cameras, links, source: t(b.source, 240) },
    estimates: {
      load,
      local,
      remote,
      poe,
      watts,
      requested,
      availableDays: perDay > 0 && v.storageTB != null ? v.storageTB / perDay : null,
      energy24h: valid(cameraWh, v.baseWatts, v.baseHours)
        ? (cameraWh + v.baseWatts * v.baseHours) / 1000
        : null,
      backupHours,
    },
    checks: [
      compare('Stockage utile (To)', requested, v.storageTB),
      compare(
        'Débit distant (Mbit/s)',
        sum((c) => !c.link, flow),
        v.uplink,
      ),
      ...links.map((l) =>
        compare(
          'Liaison ' + l.label + ' (Mbit/s)',
          sum((c) => c.link === l.label, flow),
          l.rate,
        ),
      ),
      compare('PoE total (W)', poe, v.poeBudget),
      ...cameras.filter((c) => c.poe).map((c) => compare('Port de ' + c.label + ' (W)', c.watts, c.port)),
      compare('Canaux', cameras.length, v.channels),
      compare('Enregistrement (Mbit/s)', load, v.recorderRate),
      compare('Disques', v.disks, v.maxDisks),
      compare('Autonomie requise et estimée (h)', v.targetHours, backupHours),
      compare('Zones', v.zones, v.zoneLimit),
      compare('Partitions', v.partitions, v.partitionLimit),
      compare('Extensions', v.extensions, v.extensionLimit),
      compare('Périphériques', v.devices, v.deviceLimit),
    ],
  };
}
function image(source, consent) {
  if (!source) return '';
  ensure(consent === true, 400, 'Vérifiez votre autorisation pour cette image.');
  return 'data:image/jpeg;base64,' + require('./plans').image(source).toString('base64');
}
function point(p) {
  object(p);
  return { x: num(p.x, 10000), y: num(p.y, 10000) };
}
function plan(b) {
  const width = number(b.width, 1, 4096, 'Largeur'),
    height = number(b.height, 1, 4096, 'Hauteur');
  const distance = (a, c) => Math.hypot((a.x - c.x) * width, (a.y - c.y) * height) / 10000;
  const scale = array(b.scale || [], 2).map(point),
    meters = optional(b.meters);
  let ratio = null;
  if (scale.length === 2 && meters > 0) {
    const basis = distance(scale[0], scale[1]);
    ensure(basis > 0, 400, 'Étalonnage impossible sur un seul point.');
    ratio = meters / basis;
  }
  const cables = array(b.cables || [], 60).map((c) => {
    const path = array(c.path || [], 150).map(point),
      manual = optional(c.manual),
      rise = num(c.rise || 0),
      reserve = num(c.reserve || 0);
    const raw =
      manual ??
      (ratio && path.length > 1
        ? path.slice(1).reduce((a, p, i) => a + distance(path[i], p) * ratio, 0)
        : null);
    return {
      label: t(c.label, 80, true),
      path,
      manual,
      rise,
      reserve,
      total: raw === null ? null : Math.ceil((raw + rise + reserve) * 100) / 100,
    };
  });
  return { width, height, scale, meters, cables };
}
function design(s, b) {
  const level = t(b.level, 120, true),
    building = t(b.building, 120, true);
  const zones = array(b.zones || [], 40).map((z) => ({
    label: t(z.label, 120, true),
    visited: bool(z.visited),
    notes: t(z.notes, 400),
  }));
  const items = array(b.items || [], 150).map((r) => {
    const m = active(s, 'catalog', r.modelId);
    ensure(m.library?.active !== false, 409, 'Modèle inactif.');
    return {
      modelId: m.id,
      label: [m.name, m.brand, m.model].filter(Boolean).join(' · ').slice(0, 220),
      ref: m.model || m.name,
      ...point(r),
      zone: t(r.zone, 120),
      minutes: num(r.minutes, 1440, true),
      config: num(r.config || 0, 1440, true),
      prep: num(r.prep || 0, 1440, true),
      price: num(r.price),
      extras: array(r.extras || [], 20).map((e) => ({
        label: t(e.label, 140, true),
        qty: number(e.qty, 1, 500, 'Quantité'),
        price: num(e.price),
      })),
    };
  });
  return {
    title: t(b.title, 140, true),
    building,
    level,
    notes: t(b.notes, 1400),
    zones,
    items,
    plan: plan(object(b.plan)),
    picture: image(b.picture, b.consent),
    sizing: b.sizing ? sizing(object(b.sizing)).input : null,
  };
}
function breakdown(data) {
  const rows = new Map();
  for (const item of data.items) {
    for (const a of [{ ...item, qty: 1 }, ...item.extras]) {
      const key = JSON.stringify([a.modelId || '', a.label, a.price]);
      const current = rows.get(key) || {
        label: a.label,
        modelId: a.modelId || '',
        ref: a.ref || a.label,
        price: a.price,
        qty: 0,
      };
      current.qty += a.qty;
      rows.set(key, current);
    }
  }
  return {
    materials: [...rows.values()],
    minutes: data.items.reduce((a, c) => a + c.minutes + c.prep + c.config, 0),
    cableMeters: data.plan.cables.some((c) => c.total == null)
      ? null
      : data.plan.cables.reduce((a, c) => a + c.total, 0),
  };
}
function save(s, b) {
  const old = b.id ? get(s, 'etude', b) : null;
  const clientId = active(s, 'clients', b.clientId).id;
  ensure(!old || old.clientId === clientId, 409, 'Site différent.');
  const data = design(s, object(b.data));
  const r = store(s);
  const id = old
    ? r.update('etude', old.id, old.version, data, { days: 365 })
    : r.insert('etude', data, { days: 365, clientId });
  return { id, ...breakdown(data) };
}
function quotes(s, clientId) {
  const rows = s.db
    .prepare('SELECT * FROM gestion_docs' + (clientId ? ' WHERE clientId=?' : ''))
    .all(...(clientId ? [clientId] : []));
  return rows
    .map(({ id, data, clientId, number }) => ({ ...JSON.parse(data), id, clientId, number }))
    .filter(
      (q) =>
        currentOwner(q) &&
        q.kind === 'devis' &&
        q.commercial &&
        !q.cancelled &&
        q.expires > today() &&
        currentOwner(s.get('clients', q.clientId)),
    );
}
function onAccept(s, doc) {
  if (!doc.optionGroup) return;
  const others = quotes(s, doc.clientId).filter((q) => q.id !== doc.id && q.optionGroup === doc.optionGroup);
  ensure(!others.some((q) => q.accepted), 409, 'Une autre variante a déjà été retenue.');
  if (doc.supplementOf)
    ensure(
      quotes(s, doc.clientId).some((q) => q.id === doc.supplementOf && q.accepted),
      409,
      'Devis de référence indisponible.',
    );
  for (const q of others) cancel(s, q);
}
function cancel(s, q) {
  s.db
    .prepare(
      "UPDATE gestion_docs SET data=json_set(data,'$.cancelled',?,'$.shared',json('false')) WHERE id=?",
    )
    .run(today(), q.id);
}
function prepareQuote(s, b) {
  const base = get(s, 'etude', b);
  const requested = [base, ...array(b.levels || [], 12).map((l) => get(s, 'etude', l))];
  ensure(
    requested.every((x) => x.clientId === base.clientId) &&
      new Set(requested.map((x) => x.id)).size === requested.length,
    409,
    'Niveaux différents du site requis.',
  );
  const scope = requested.map((e) => ({ id: e.id, version: e.version }));
  const existing = quotes(s, base.clientId);
  const kind = choice(b.kind, ['Initial', 'Variante', 'Révision', 'Avenant'], 'Proposition');
  const parent = kind === 'Initial' ? null : existing.find((q) => q.id === ID(b.parent));
  const repeated = existing.some((q) => q.scopes?.some((p) => scope.some((x) => x.id === p.id)));
  if (kind === 'Avenant')
    ensure(!repeated, 409, 'Chiffrez seulement les travaux supplémentaires dans une nouvelle étude.');
  if (kind === 'Initial') ensure(!repeated, 409, 'Étude déjà chiffrée. Créez une variante ou une révision.');
  else
    ensure(
      parent &&
        (kind === 'Avenant'
          ? parent.accepted && !parent.supplementOf
          : !parent.accepted && parent.optionGroup),
      409,
      'Proposition de référence incompatible.',
    );
  const rate = num(b.rate),
    vat = num(b.vat, 100),
    cablePrice = num(b.cablePrice || 0);
  const totals = breakdown({
    items: requested.flatMap((e) => e.items),
    plan: { cables: requested.flatMap((e) => e.plan.cables) },
  });
  ensure(
    totals.cableMeters !== null || b.excludeCables === true,
    409,
    'Vérifiez les longueurs ou excluez explicitement les câbles.',
  );
  const lines = totals.materials.map(({ modelId, label, qty, price }) => ({
    modelId,
    label,
    qty,
    price,
    vat,
    unit: 'unité',
  }));
  if (totals.minutes)
    lines.push({
      label: 'Préparation, pose et programmation',
      unit: 'minutes',
      qty: totals.minutes,
      price: rate,
      vat,
    });
  if (totals.cableMeters && b.excludeCables !== true)
    lines.push({
      label: 'Câble au mètre',
      unit: 'unité',
      qty: Math.round(totals.cableMeters * 100) / 100,
      price: cablePrice,
      vat,
    });
  // Seul le bilan des limites de centrale figurera sur le devis communiqué.
  // Les notes, noms, images et sources des études restent internes.
  const capacities = requested.flatMap((x, i) =>
    x.sizing
      ? [
          'Centrale · étude ' +
            (i + 1) +
            ' · ' +
            sizing(x.sizing)
              .checks.slice(-4)
              .map((c) => c.label + ' ' + c.level.toLowerCase())
              .join(' · '),
        ]
      : [],
  );
  const input = {
    clientId: base.clientId,
    number: b.number,
    terms: [t(b.terms, 1000, true), ...capacities].join('\n'),
    validUntil: b.validUntil,
    shared: false,
    lines,
  };
  const out = require('./commerce').preview(s, input);
  const detail = {
    scopes: scope,
    materials: totals.materials,
    optionGroup: ['Variante', 'Révision'].includes(kind) ? parent.optionGroup : null,
    supplementOf: kind === 'Avenant' ? parent.id : parent?.supplementOf || '',
    replaces: kind === 'Révision' ? parent.id : '',
    proposalKind: kind,
  };
  const stamp = sha([out.stamp, detail, parent?.id]);
  return { input, out, detail, stamp, parent };
}
function quote(s, user, b) {
  const { input, out, detail, stamp, parent } = prepareQuote(s, b);
  ensure(b.confirm === true && stamp === b.stamp, 409, 'Relisez le montant avant de créer le devis.');
  if (detail.replaces) cancel(s, parent);
  const { id } = require('./commerce').saveQuote(s, user, { input, confirm: true, stamp: out.stamp });
  detail.optionGroup = detail.optionGroup || randomUUID();
  s.db.prepare('UPDATE gestion_docs SET data=json_patch(data,?) WHERE id=?').run(JSON.stringify(detail), id);
  return { id };
}
function reminders(s, b) {
  const q = quotes(s).find((q) => q.id === ID(b.id));
  ensure(q && !q.accepted && q.validUntil >= today(), 409, 'Devis indisponible ou clos.');
  const due = day(b.next);
  ensure(!due || (due >= today() && due <= q.validUntil), 400, 'Relance en dehors de la période.');
  const opposed = bool(b.opposed);
  s.db
    .prepare('UPDATE gestion_docs SET data=json_patch(data,?) WHERE id=?')
    .run(JSON.stringify({ reminder: opposed ? null : due, opposed }), q.id);
  return { id: q.id };
}
module.exports = {
  get,
  active,
  lead,
  leadExtract,
  leadErase,
  opposedTo,
  convert,
  sizing,
  breakdown,
  save,
  quotes,
  onAccept,
  prepareQuote,
  quote,
  reminders,
  image,
};
