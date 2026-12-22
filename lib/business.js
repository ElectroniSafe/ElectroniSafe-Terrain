// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const { randomUUID } = require('node:crypto');
const rights = require('./droits');
const departures = require('./departs');
const scope = require('./perimetre');
const valid = require('./validation');
const materiel = require('./materiel');
const sites = require('./sites');
const temps = require('./temps');
const reports = require('./rapports');
const { ensure } = valid;
const { savePhotos } = require('./photos');

const forbidden = 'Accès refusé.';
const stale = 'Cette fiche a été modifiée. Actualisez la page avant de réessayer.';

// Les dates du planning suivent le fuseau local du serveur, y compris autour de minuit.
function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

function reportFields(
  { company, user, client, equipment, contractNumber, closedAt, customerName, brand },
  lines,
) {
  const used = new Set(lines.map((line) => line.equipmentId));
  return {
    company,
    ...(brand ? { brand } : {}),
    user: { id: user.id, name: user.name },
    client: { id: client.id, name: client.name, address: client.address, zip: client.zip, city: client.city },
    equipment: equipment.filter((item) => used.has(item.id)).map(materiel.masked),
    contractNumber: contractNumber || '',
    closedAt,
    customerName,
  };
}

function state(store, me, demo) {
  const company = store.setting('company');
  const result = {
    me: me || null,
    controls: me ? require('./controles').templates(store) : null,
    setup: !company,
    demo,
    company: me ? company : '',
    users: [],
    customers: [],
    clients: [],
    catalog: me ? store.list('catalog') : [],
    equipment: [],
    contracts: [],
    jobs: [],
  };
  if (!me) return result;
  if (me.role === 'admin') {
    for (const table of ['users', 'customers', 'clients', 'equipment', 'contracts', 'jobs']) {
      result[table] = store.list(table);
    }
    result.clients = result.clients.filter((o) => !o.archivedOn);
    result.contracts = result.contracts.filter((o) => !o.archivedOn);
    result.equipment = result.equipment.filter((o) => !o.archivedOn);
    result.retired = result.equipment.filter((item) => item.retiredOn);
    result.equipment = result.equipment.filter((item) => !item.retiredOn);
    return result;
  }

  const catalog = result.catalog;
  const projected = scope.project(store, me, demo, result);
  const attached = new Set(projected.equipment.map((e) => e.catalogId).filter(Boolean));
  const restricted = require('./equipe').limit(store, me.id);
  const visible = catalog
    .filter((item) => (!restricted && item.library?.active !== false) || attached.has(item.id))
    .map((item) => (item.library ? { ...item, library: { active: item.library.active } } : item));
  if (projected.catalog === catalog) projected.catalog = visible;
  else
    projected.catalogSheets = visible
      .filter((c) => c.library || c.sheet?.description || c.sheet?.url || c.power?.some((p) => p.source))
      .map(({ id, version, kind, name, model, brand, power, sheet, library }) => ({
        id,
        version,
        kind,
        name,
        model,
        brand,
        power,
        sheet,
        library,
      }));
  return projected;
}

function checkAccess(store, me, table, method, existing, body) {
  if (table === 'jobs' && (existing?.userId === null || body.userId === null))
    ensure(me.role === 'admin', 403, forbidden);
  if (existing && table === 'jobs') {
    ensure(
      me.role === 'admin' ||
        existing.userId === me.id ||
        (rights.has(store, me, 'voir_planning_equipe') &&
          rights.has(store, me, 'creer_modifier_rendez_vous') &&
          scope.site(store, me, existing.clientId)),
      403,
      forbidden,
    );
    ensure(existing.status !== 'done', 409, 'Une intervention clôturée est archivée en lecture seule.');
  }
  if (me.role === 'admin') return;
  if (table === 'catalog') return rights.requireRight(store, me, 'modifier_catalogue');
  ensure(method !== 'DELETE', 403, forbidden);
  if (table === 'clients' || table === 'customers') {
    rights.requireRight(store, me, 'creer_modifier_sites_clients');
    if (existing)
      ensure((table === 'clients' ? scope.site : scope.account)(store, me, existing.id), 403, forbidden);
    if (table === 'clients') {
      if (body.customerId)
        ensure(scope.account(store, me, valid.identifier(body.customerId)), 403, forbidden);
      ensure(
        body.autoReport === undefined || body.autoReport === (existing?.autoReport || false),
        403,
        forbidden,
      );
    }
    if (!rights.has(store, me, 'voir_coordonnees_client')) {
      for (const field of ['email', 'phone', 'contact']) {
        ensure(!body[field], 403, forbidden);
        body[field] = existing?.[field] || '';
      }
    }
    return;
  }
  if (table === 'equipment' && method === 'POST') {
    rights.requireRight(store, me, body.replaceJobId ? 'remplacer_materiel' : 'ajouter_materiel_en_visite');
    if (body.sim || body.sim2) rights.requireRight(store, me, 'modifier_cartes_sim');
    ensure(
      scope.assigned(store, me, valid.identifier(body.clientId)),
      403,
      'Aucune intervention ouverte sur ce site.',
    );
    return;
  }
  ensure(table === 'jobs', 403, forbidden);
  if (body.offlineActor !== undefined) rights.requireRight(store, me, 'tournee_hors_ligne');
  if (
    body.cancelReplacement !== undefined ||
    (Array.isArray(body.lines) && body.lines.some((l) => l?.replacement))
  )
    rights.requireRight(store, me, 'remplacer_materiel');
  if (body.status === 'done') {
    if (!body.signature) rights.requireRight(store, me, 'cloturer_sans_signature');
    if (body.autoRecipient) rights.requireRight(store, me, 'envoyer_rapport_client');
    for (const line of existing?.lines || []) {
      if (!line.replacement) continue;
      rights.requireRight(store, me, 'remplacer_materiel');
      if (line.replacement.next.sim || line.replacement.next.sim2)
        rights.requireRight(store, me, 'modifier_cartes_sim');
    }
  }
  if (!existing) {
    rights.requireRight(store, me, 'creer_modifier_rendez_vous');
    ensure(
      scope.site(store, me, valid.identifier(body.clientId)) &&
        body.status === 'planned' &&
        !body.lines?.length &&
        !body.summary &&
        !body.timerAction,
      403,
      forbidden,
    );
    if (body.contractId) rights.requireRight(store, me, 'voir_contrats');
  }
}

function checkAccount(store, body, existing) {
  const role = existing?.role || 'tech';
  ensure(!body.role || body.role === role, 403, 'Changement de rôle impossible.');
  const user = valid.user(body, role);
  ensure(role !== 'admin' || user.active, 409, 'Le responsable doit rester actif.');
  if (existing && !user.active) {
    const pending = store.db
      .prepare(
        `SELECT 1 FROM jobs WHERE userId=?
      AND json_extract(data, '$.status') <> 'done' LIMIT 1`,
      )
      .get(existing.id);
    ensure(!pending, 409, 'Réattribuez les interventions ouvertes avant de désactiver ce compte.');
  }
  return user;
}

function checkContract(store, body, existing) {
  const contract = valid.contract(body);
  temps.contract(contract, body, existing);
  if (existing) {
    ensure(contract.clientId === existing.clientId, 409, 'Le site du contrat ne peut pas être changé.');
    const invalid = store.db
      .prepare(
        `SELECT 1 FROM jobs WHERE contractId=?
      AND json_extract(data, '$.status') <> 'done' AND day NOT BETWEEN ? AND ? LIMIT 1`,
      )
      .get(existing.id, contract.start, contract.end);
    ensure(!invalid, 409, 'Des interventions ouvertes sortiraient de la période du contrat.');
  }
  return contract;
}

function checkEquipment(store, body, existing) {
  const equipment = materiel.equipment(store, body, existing, today());
  ensure(
    !existing || equipment.clientId === existing.clientId,
    409,
    'Le site du matériel ne peut pas être changé.',
  );
  return equipment;
}

// Les heures sont des heures de planning locales. La comparaison en minutes
// calendaires préserve les créneaux saisis y compris la veille d’un changement d’heure.
function startMinute(job) {
  const [hours, minutes] = job.time.split(':').map(Number);
  return Date.parse(job.date + 'T00:00:00Z') / 60000 + hours * 60 + minutes;
}

function checkSchedule(store, job, id) {
  if (job.userId === null) return;
  const start = startMinute(job);
  const nearby = store.where(
    `SELECT * FROM jobs WHERE userId=? AND id<>?
      AND day BETWEEN date(?, '-1 day') AND date(?, '+1 day')
      AND json_extract(data, '$.status') <> 'done'`,
    job.userId,
    id,
    job.date,
    job.date,
  );
  const conflict = nearby.some(
    (other) => start < startMinute(other) + other.duration && startMinute(other) < start + job.duration,
  );
  ensure(!conflict, 409, 'Ce technicien a déjà une intervention sur ce créneau.');
  require('./periode').checkAssignment(store, job, id ? store.get('jobs', id) : null);
}

function closeJob(store, job, user, client, contract, id) {
  if (store.suite && store.extensions) require('./chantiers').closeGuard(store, job, id);
  materiel.complete(store, job, id);
  require('./stocks').close(store, job, id);
  materiel.record(store, job);
  job.snapshot = reportFields(
    {
      company: store.setting('company'),
      brand: require('./marque').snapshot(store),
      user,
      client,
      customerName: store.get('customers', client.customerId)?.name,
      equipment: store.where('SELECT * FROM equipment WHERE clientId=?', job.clientId),
      contractNumber: contract?.number || '',
      closedAt: new Date().toISOString(),
    },
    job.lines,
  );
  // Position au jour de la visite, exclue des rapports projetés par reportFields.
  const { country, lat, lng, precision } = client;
  if (Number.isFinite(lat) && Number.isFinite(lng)) job.snapshot.position = { country, lat, lng, precision };
}

// La délégation du planning n’autorise pas à intervenir au nom d’un collègue.
const scheduleFields = ['userId', 'clientId', 'contractId', 'date', 'time', 'duration', 'type', 'notes'];
function moveVisit(store, me, existing, body) {
  rights.requireRight(store, me, 'creer_modifier_rendez_vous');
  ensure(
    existing.status === 'planned' &&
      body.status === 'planned' &&
      !body.timerAction &&
      !body.offlineActor &&
      !body.signature &&
      !body.autoRecipient &&
      !body.cancelReplacement,
    403,
    forbidden,
  );
  ensure(body.clientId === undefined || body.clientId === existing.clientId, 403, forbidden);
  if (body.hourlyRate !== undefined)
    ensure(
      rights.has(store, me, 'voir_tarifs_montants') && body.hourlyRate === existing.hourlyRate,
      403,
      'Modification de tarif interdite.',
    );
  ensure(body.version === existing.version, 409, stale);
  if (body.contractId !== undefined && body.contractId !== existing.contractId)
    rights.requireRight(store, me, 'voir_contrats');
  if (existing.userId !== me.id) ensure(!body.lines?.length && !body.summary && !body.next, 403, forbidden);
  const updated = { ...existing };
  for (const name of scheduleFields) if (body[name] !== undefined) updated[name] = body[name];
  const job = valid.job(updated);
  ensure(store.get('users', job.userId)?.active, 400, 'Intervenant inactif.');
  if (job.contractId) {
    const c = store.get('contracts', job.contractId);
    ensure(
      sites.currentOwner(c) && c.clientId === job.clientId && c.start <= job.date && c.end >= job.date,
      400,
      'Contrat inapplicable à cette visite.',
    );
    if (job.contractId !== existing.contractId) updated.hourlyRate = c.hourlyRate || 0;
  } else if (existing.contractId) updated.hourlyRate = 0;
  for (const name of scheduleFields) updated[name] = job[name];
  if (job.type !== 'Maintenance') delete updated.followupId;
  checkSchedule(store, updated, existing.id);
  return updated;
}

function checkAssignment(job, existing, body) {
  if (job.userId !== null && existing?.userId !== null) return;
  const ready = (j) =>
    j.type === 'Maintenance' &&
    j.status === 'planned' &&
    !j.lines?.length &&
    !j.summary &&
    !j.next &&
    !j.timer;
  ensure(
    ready(job) &&
      (!existing || (ready(existing) && existing.clientId === job.clientId)) &&
      !body.timer &&
      !body.timerAction &&
      !body.signature &&
      !body.autoRecipient,
    409,
    'Seule une maintenance prévue sans travaux peut être en attente. Affectez-la avant de commencer.',
  );
}

function checkJob(store, me, body, id, existing) {
  if (
    me.role === 'tech' &&
    existing &&
    (existing.userId !== me.id ||
      scheduleFields.some((k) => body[k] !== undefined && existing[k] !== body[k]))
  ) {
    return moveVisit(store, me, existing, body);
  }
  if (!existing && body.duration === undefined) {
    const site = store.get('clients', valid.identifier(body.clientId));
    const minutes =
      body.type === 'Installation'
        ? site?.installationMinutes
        : body.type === 'Maintenance'
          ? site?.maintenanceMinutes
          : undefined;
    body = { ...body, duration: minutes ?? 60 };
  }
  const job = valid.job(body);
  checkAssignment(job, existing, body);
  if (existing?.followupId && existing.clientId === job.clientId && job.type === 'Maintenance')
    job.followupId = existing.followupId;
  if (!existing && body.followupId !== undefined) {
    // Recommandation d’un rapport antérieur à la création automatique des échéances.
    ensure(me.role === 'admin', 403, forbidden);
    const report = store.get('jobs', valid.identifier(body.followupId));
    ensure(
      report?.next &&
        sites.currentOwner(report) &&
        report.status === 'done' &&
        report.clientId === job.clientId &&
        job.type === 'Maintenance' &&
        job.status === 'planned',
      400,
      'Recommandation de maintenance invalide.',
    );
    ensure(!temps.covered(store, report.id, report), 409, 'Cette maintenance a déjà été planifiée.');
    job.followupId = report.id;
  }
  if (body.offlineActor !== undefined) {
    ensure(
      me.role === 'tech' && body.offlineActor === me.id && existing?.userId === me.id,
      403,
      'Le compte ne correspond pas à la tournée.',
    );
    ensure(body.version === existing.version && job.status === existing.status, 409, stale);
  }
  if (me.role === 'tech' && existing) {
    for (const field of scheduleFields) {
      ensure(existing[field] === job[field], 403, 'Modification du planning non autorisée.');
    }
    ensure(
      job.status !== 'planned' || existing.status === 'planned',
      409,
      'Une intervention démarrée ne peut pas être replanifiée ici.',
    );
  }

  const client = store.get('clients', job.clientId);
  const user = job.userId && store.get('users', job.userId);
  ensure(client && !client.archivedOn, 400, 'Site inconnu.');
  ensure(job.userId === null || user?.active, 400, 'Sélectionnez un intervenant actif.');
  ensure(
    job.status === 'planned' || job.date <= today(),
    400,
    'Impossible de démarrer ou clôturer une intervention prévue à une date future.',
  );
  if (job.status === 'done') ensure(job.summary, 400, 'Renseignez la conclusion avant de clôturer.');
  else checkSchedule(store, job, id);

  const contract = job.contractId && store.get('contracts', job.contractId);
  if (job.contractId) {
    ensure(
      sites.currentOwner(contract) && contract.clientId === client.id,
      400,
      'Ce contrat n’appartient pas au site.',
    );
    ensure(
      contract.start <= job.date && job.date <= contract.end,
      400,
      'La date de l’intervention sort de la période du contrat.',
    );
  }
  for (const [index, line] of job.lines.entries()) {
    materiel.parseLine(body.lines[index], line);
    const element = store.get('equipment', line.equipmentId);
    ensure(
      element?.clientId === client.id && !element.retiredOn,
      400,
      'Un matériel ne correspond pas au site.',
    );
  }
  if (me.role === 'tech' && existing) {
    const keepNotes = body.offlineActor !== undefined || !rights.has(store, me, 'modifier_cartes_sim');
    const keepPending = body.offlineActor !== undefined || !rights.has(store, me, 'remplacer_materiel');
    for (const old of existing.lines) {
      const notes = keepNotes ? scope.notes(old.action, true) : '';
      if (!notes && !(keepPending && old.replacement)) continue;
      let line = job.lines.find((l) => l.equipmentId === old.equipmentId);
      if (!line) {
        ensure(job.lines.length < 500, 409, 'Trop de lignes sur cette intervention.');
        line = { equipmentId: old.equipmentId, action: '', photos: [], changes: [], battery: false };
        job.lines.push(line);
      }
      if (notes)
        line.action = valid.text(
          [scope.notes(line.action, false), notes].filter(Boolean).join('\n'),
          'Action',
          5000,
        );
    }
  }
  require('./controles').check(store, me, body, job, existing, id);
  materiel.restorePending(job, existing, body);
  temps.job(store, me, job, body, existing, contract);
  savePhotos(store.db, id, job.lines);
  if (job.status === 'done') reports.close(store, id, body, job, client, me);
  if (job.status === 'done') closeJob(store, job, user, client, contract, id);
  return job;
}

function remove(store, table, existing) {
  require('./periode').removeRule(store, table, existing.id);
  const { db } = store;
  if (['contracts', 'clients', 'customers'].includes(table)) {
    const category = { contracts: 'contract', clients: 'site', customers: 'customer' }[table];
    const held = JSON.parse(store.setting('retention.holds') || '{}')[category + '/' + existing.id];
    ensure(!held || held.until <= today(), 409, 'Une conservation est en cours.');
  }
  if (table === 'contracts' && (existing.paid || existing.amount > 0 || existing.paidOn)) {
    ensure(
      !db.prepare('SELECT 1 FROM jobs WHERE contractId=?').get(existing.id),
      409,
      'Des interventions utilisent ce contrat.',
    );
    const { number, start, end, amount, paid, paidOn, clientId } = existing;
    const site = store.get('clients', clientId);
    const billingName = store.get('customers', site.customerId)?.name || site.name;
    store.update(table, existing.id, {
      number,
      start,
      end,
      amount,
      paid,
      paidOn,
      clientId,
      billingName,
      archivedOn: today(),
    });
    return;
  }
  if (table === 'clients' && db.prepare('SELECT 1 FROM contracts WHERE clientId=?').get(existing.id)) {
    const linked = db
      .prepare(
        `SELECT 1 FROM contracts WHERE clientId=? AND json_extract(data,'$.archivedOn') IS NULL
     UNION ALL SELECT 1 FROM jobs WHERE clientId=? UNION ALL SELECT 1 FROM equipment WHERE clientId=? LIMIT 1`,
      )
      .get(existing.id, existing.id, existing.id);
    ensure(!linked, 409, 'Un autre enregistrement utilise cette fiche.');
    store.update('clients', existing.id, { archivedOn: today() });
    return;
  }
  if (table === 'catalog') materiel.remove(store, existing.id);
  if (table === 'users') ensure(existing.role !== 'admin', 409, 'Suppression du responsable impossible.');
  if (table === 'jobs')
    ensure(existing.status === 'planned', 409, 'Une intervention démarrée doit être conservée.');
  if (table === 'jobs')
    for (const { id } of store.db.prepare('SELECT id FROM photos WHERE jobId=?').all(existing.id))
      require('./coffre').markRemoved(store.db, id);
  if (table === 'equipment') {
    const linked = store.db
      .prepare(
        `SELECT 1 FROM jobs j, json_each(j.data, '$.lines') line
      WHERE j.clientId=? AND json_extract(line.value, '$.equipmentId')=? LIMIT 1`,
      )
      .get(existing.clientId, existing.id);
    ensure(!linked, 409, 'Ce matériel est lié à une intervention.');
  }
  if (table === 'users') require('./droits').remove(store, existing.id);
  if (table === 'users') require('./simplicite').eraseUser(store, existing.id);
  store.remove(table, existing.id);
}

function preflight(store, me, table, method, target, body) {
  const existing = target && store.get(table, target);
  ensure(!target || existing, 404, 'Fiche introuvable.');
  checkAccess(store, me, table, method, existing, body);
  // Un ancien formulaire pourrait renvoyer zéro en lisant un contrat au nouveau format.
  if ((table === 'contracts' || table === 'jobs') && Object.hasOwn(body, 'minuteRate')) {
    ensure(me.role === 'admin', 403, 'Modification de tarif interdite.');
    ensure(false, 409, 'Rechargez l’application pour saisir le tarif HT par heure.');
  }
  ensure(!existing || sites.currentOwner(existing), 409, 'Cette archive est protégée.');

  if (existing && body.version !== undefined) ensure(existing.version === body.version, 409, stale);
  return existing;
}

// Valider l’accès avant de transmettre une adresse. La mutation reverra les droits
// et la version de la fiche dans sa transaction, après toute attente réseau.
function siteAddress(store, me, method, id, body) {
  const copy = { ...body };
  const existing = preflight(store, me, 'clients', method, id, copy);
  if (existing) body.version = existing.version;
  const { item, geocode } = sites.draft(store, copy, existing, me);
  return geocode ? require('./positions').address(item) : null;
}

function mutate(store, me, table, method, target, body, hash, position) {
  const existing = preflight(store, me, table, method, target, body);

  const id = target || randomUUID();
  if (table === 'equipment') {
    ensure(!existing?.retiredOn, 409, 'Ce matériel remplacé est archivé.');
    if (body.replaceJobId && method === 'POST') return materiel.reserve(store, me, body, id);
  }
  if (method === 'DELETE') {
    if (store.suite && store.extensions && table === 'jobs')
      require('./travaux').transition(store, existing, null);
    remove(store, table, existing);
    const departureAction = table === 'users' ? departures.save(store, id, null) : undefined;
    return { id, departureAction };
  }

  let record;
  switch (table) {
    case 'users':
      if (existing && body.departure !== undefined) ensure(existing.version === body.version, 409, stale);
      record = checkAccount(store, body, existing);
      ensure(
        record.active || body.departure == null,
        400,
        'Un compte inactif ne peut pas avoir de point de départ.',
      );
      break;
    case 'customers':
      record = sites.account(body);
      break;
    case 'clients':
      record = sites.site(store, body, existing, me, position);
      break;
    case 'catalog':
      record = materiel.catalog(store, body, id, existing);
      break;
    case 'equipment':
      record = checkEquipment(store, body, existing);
      break;
    case 'contracts':
      record = checkContract(store, body, existing);
      break;
    case 'jobs':
      record = checkJob(store, me, body, id, existing);
      if (store.suite && store.extensions && existing)
        require('./travaux').transition(store, existing, record);
      break;
    default:
      ensure(false, 404, 'Ressource introuvable.');
  }
  if (table === 'equipment' || table === 'contracts') {
    const site = store.get('clients', record.clientId);
    ensure(site && !site.archivedOn, 400, 'Site inconnu.');
  }
  if (table === 'clients' || table === 'customers') {
    if (!existing || existing.createdOn) record.createdOn = existing?.createdOn || today();
    if (existing?.lastActivity) record.lastActivity = existing.lastActivity;
  }
  if (table === 'contracts') {
    if (existing?.paidOn) record.paidOn = existing.paidOn;
    if (record.paid && !existing?.paid) record.paidOn = today();
  }
  if (existing) store.update(table, id, record);
  else store.insert(table, record, id);
  if (store.suite && table === 'jobs' && existing?.status !== 'done' && record.status === 'done')
    require('./portail').completion(store, record, id);

  let departureAction;
  if (table === 'users') {
    departureAction = departures.save(store, id, record.active ? body.departure : null);
    if (!record.active) require('./periode').removeRule(store, 'users', id);
    if (!record.active) require('./simplicite').eraseUser(store, id);
    if (hash) store.assignPassword(id, hash);
    else if (!record.active) store.revoke(id);
  }
  const scheduled = table === 'contracts' ? temps.plan(store, id, record, today()) : undefined;
  const followup = table === 'jobs' ? temps.followup(store, id, record) : undefined;
  const installed =
    table === 'equipment' && !existing && body.installJobId
      ? materiel.attach(store, me, body.installJobId, record, id)
      : undefined;
  const swaps =
    table === 'jobs' && record.status === 'done'
      ? record.lines
          .filter((l) => l.replacement)
          .map((l) => ({ old: l.equipmentId, next: l.replacement.next.id }))
      : undefined;
  return {
    id,
    departureAction,
    scheduled,
    followup,
    installed,
    swaps,
    customerId: table === 'clients' ? record.customerId : undefined,
  };
}

module.exports = { state, mutate, reportFields, today, siteAddress, checkSchedule };
