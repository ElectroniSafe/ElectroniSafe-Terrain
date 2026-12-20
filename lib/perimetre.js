// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const droits = require('./droits');
const { ensure } = require('./validation');
const { redact } = require('./temps');
const { currentOwner } = require('./sites');

function assigned(s, actor, id) {
  return !!s.db
    .prepare(
      "SELECT 1 FROM jobs WHERE userId=? AND clientId=? AND json_extract(data,'$.status')<>'done' AND json_extract(data,'$.archivedOn') IS NULL AND json_extract(data,'$.formerOwner') IS NULL LIMIT 1",
    )
    .get(actor.id, id);
}
function site(s, actor, id) {
  if (actor.role === 'admin') return true;
  const item = s.get('clients', id);
  return !!item && !item.archivedOn && (droits.has(s, actor, 'voir_sites') || assigned(s, actor, id));
}
function account(s, actor, id) {
  return (
    droits.has(s, actor, 'voir_sites') ||
    s
      .where('SELECT * FROM clients WHERE customerId=?', id)
      .some((c) => !c.archivedOn && assigned(s, actor, c.id))
  );
}
function canReadJob(s, actor, job) {
  if (!job) return false;
  if (actor.role === 'admin') return true;
  if (!currentOwner(job) || !job.userId) return false;
  if (job.status === 'done' && require('./equipe').limit(s, actor.id)) return false;
  if (job.userId === actor.id) return true;
  return job.status === 'done'
    ? droits.has(s, actor, 'voir_historique_site') && site(s, actor, job.clientId)
    : droits.has(s, actor, 'voir_planning_equipe');
}
function pick(item, names) {
  return Object.fromEntries(names.filter((k) => Object.hasOwn(item, k)).map((k) => [k, item[k]]));
}
function contacts(c, r) {
  if (!r.voir_coordonnees_client) for (const key of ['contact', 'email', 'phone']) delete c[key];
  return c;
}
function device(item, r) {
  if (!r.modifier_cartes_sim) {
    delete item.sim;
    delete item.sim2;
  }
  return item;
}
// Les notes produites par le serveur peuvent contenir les quatre derniers chiffres d’une carte.
const simNote = /^SIM [12] (?:enregistrée \(fin \d{4}\)|retirée)\.$/;
function notes(action, hidden) {
  return (action || '')
    .split('\n')
    .filter((line) => simNote.test(line.trim()) === hidden)
    .join('\n');
}
function projectJob(store, actor, original, r, visible) {
  const job = structuredClone(original);
  if (actor.role === 'admin') return job;
  r ||= droits.effective(store, actor);
  if (job.userId !== actor.id && job.status !== 'done') {
    const known = visible ? visible.has(job.clientId) : site(store, actor, job.clientId);
    return {
      ...pick(job, [
        'id',
        'userId',
        'type',
        'date',
        'time',
        'duration',
        'status',
        'version',
        ...(known ? ['clientId'] : []),
      ]),
      teamOnly: true,
    };
  }
  delete job.autoRequestedBy;
  delete job.followupId;
  if (!r.voir_tarifs_montants) redact(job);
  if (job.snapshot) {
    job.snapshot = require('./business').reportFields(job.snapshot, job.lines);
    job.snapshot.equipment.forEach((item) => device(item, r));
  }
  for (const line of job.lines || []) {
    if (!r.modifier_cartes_sim) line.action = notes(line.action, false);
    if (line.replacement) {
      if (job.status !== 'done' && !r.remplacer_materiel) delete line.replacement;
      else device(line.replacement.next, r);
    }
  }
  return job;
}
function project(store, actor, demo, result) {
  const r = droits.effective(store, actor);
  result.me = { ...actor, rights: r };
  const all = r.voir_sites === 'tous';
  const scope =
    "(SELECT clientId FROM jobs WHERE userId=? AND json_extract(data,'$.status')<>'done' AND json_extract(data,'$.archivedOn') IS NULL AND json_extract(data,'$.formerOwner') IS NULL)";
  const scoped = (table, field = 'clientId') =>
    (all
      ? store.list(table)
      : store.where(`SELECT * FROM ${table} WHERE ${field} IN ${scope}`, actor.id)
    ).filter(currentOwner);
  result.clients = scoped('clients', 'id').map((c) => contacts(c, r));
  const visible = new Set(result.clients.map((c) => c.id));
  const parents = new Set(result.clients.map((c) => c.customerId));
  if (r.creer_modifier_sites_clients)
    result.customers = store
      .list('customers')
      .filter((c) => all || parents.has(c.id))
      .map((c) => contacts(c, r));
  result.equipment = scoped('equipment')
    .filter((e) => visible.has(e.clientId) && !e.retiredOn)
    .map((e) => device(e, r));
  if (!r.modifier_catalogue && !r.ajouter_materiel_en_visite && !r.remplacer_materiel) result.catalog = [];
  const team = r.voir_planning_equipe || r.creer_modifier_rendez_vous;
  result.users = demo
    ? store.list('users')
    : team
      ? store
          .list('users')
          .filter((u) => u.active)
          .map((u) => (u.id === actor.id ? actor : pick(u, ['id', 'name', 'active', 'role'])))
      : [actor];
  const external = require('./equipe').limit(store, actor.id);
  const history = r.voir_historique_site === 'tous';
  const jobs =
    history || r.voir_planning_equipe
      ? store.list('jobs')
      : store.where('SELECT * FROM jobs WHERE userId=?', actor.id);
  result.jobs = jobs
    .filter(
      (j) =>
        currentOwner(j) &&
        j.userId &&
        (!external || j.status !== 'done') &&
        (j.userId === actor.id ||
          (j.status === 'done' ? history && visible.has(j.clientId) : r.voir_planning_equipe)),
    )
    .map((j) => projectJob(store, actor, j, r, visible));
  if (r.voir_contrats || r.voir_paiements) {
    const contracts = scoped('contracts').filter((c) => visible.has(c.clientId));
    if (r.voir_paiements)
      result.payments = contracts.map((c) => pick(c, ['id', 'clientId', 'amount', 'paid', 'paidOn']));
    if (r.voir_contrats)
      result.contracts = contracts.map((c) =>
        pick(c, [
          'id',
          'clientId',
          'number',
          'start',
          'end',
          'visits',
          'notes',
          'automatic',
          'version',
          ...(r.voir_tarifs_montants ? ['hourlyRate'] : []),
          ...(r.voir_paiements ? ['paid', 'paidOn', 'amount'] : []),
        ]),
      );
  }
  if (r.exporter_consommations) result.retired = [];
  return result;
}
function read(store, actor, path) {
  const match =
    /^\/api\/(clients|contracts|jobs|payments|planning)(?:\/([\w-]+)(?:\/(coordonnees|tarif))?)?$/.exec(path);
  if (!match) return;
  const [, table, id, detail] = match;
  const right = { planning: 'voir_planning_equipe', contracts: 'voir_contrats', payments: 'voir_paiements' }[
    table
  ];
  if (right) droits.requireRight(store, actor, right);
  if (detail === 'coordonnees') droits.requireRight(store, actor, 'voir_coordonnees_client');
  if (detail === 'tarif') droits.requireRight(store, actor, 'voir_tarifs_montants');
  const validDetail =
    !detail || (table === 'clients' && detail === 'coordonnees') || (table === 'jobs' && detail === 'tarif');
  ensure(validDetail, 404, 'Ressource introuvable.');
  const state = require('./business').state(store, actor, false);
  const items =
    table === 'planning'
      ? state.jobs.filter((j) => j.status !== 'done')
      : table === 'payments' && actor.role === 'admin'
        ? state.contracts
        : state[table];
  if (!id) return items;
  const item = items.find((row) => row.id === id);
  ensure(item, 403, 'Accès refusé.');
  if (detail === 'coordonnees') return pick(item, ['phone', 'email', 'contact']);
  if (detail === 'tarif') {
    ensure(!item.teamOnly, 403, 'Accès refusé.');
    return { hourlyRate: item.hourlyRate, amountCents: item.timer?.amountCents };
  }
  return item;
}
module.exports = { assigned, site, account, canReadJob, projectJob, project, notes, read };
