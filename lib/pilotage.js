// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, object } = require('./validation');
const { json, readJson } = require('./http');
const { today } = require('./business');
const { currentOwner } = require('./sites');
const { plus } = require('./conservation');
const { plan, confirm } = require('./interventions');
function state(s, day = today()) {
  const tables = new Set(
    s.db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map((row) => row.name),
  );
  const jobs = s.list('jobs').filter(currentOwner);
  const sites = new Map(
    s
      .list('clients')
      .filter(currentOwner)
      .map((c) => [c.id, c]),
  );
  const pending = jobs.filter((j) => j.type === 'Maintenance' && j.status === 'planned' && !j.userId);
  const late = jobs
    .filter((j) => j.status !== 'done' && j.date < day)
    .sort((a, b) => a.date.localeCompare(b.date));
  const due = s
    .list('contracts')
    .filter((c) => currentOwner(c) && c.end >= day && c.end <= plus(day, 0, 90))
    .sort((a, b) => a.end.localeCompare(b.end));
  const bills = tables.has('billing_docs') ? require('./facturation').summary(s) : [];
  const unpaid = bills.filter((b) => !b.credit && !b.original && b.balance > 0 && b.due < day);
  const used = new Set(bills.filter((b) => !b.credit && !b.original).map((b) => b.reference));
  if (tables.has('gestion_docs'))
    for (const row of s.db
      .prepare(
        "SELECT id,json_extract(data,'$.visitId') AS visitId FROM gestion_docs WHERE json_extract(data,'$.commercial')=1",
      )
      .all()) {
      if (row.visitId && used.has('devis/' + row.id)) used.add('visite/' + row.visitId);
    }
  const charged = new Set(
    tables.has('gestion_costs')
      ? s.db
          .prepare("SELECT id FROM gestion_costs WHERE json_extract(data,'$.extra')=1")
          .all()
          .map((r) => r.id)
      : [],
  );
  const unbilled = jobs.filter(
    (j) => j.status === 'done' && (!j.contractId || charged.has(j.id)) && !used.has('visite/' + j.id),
  );
  const repairs = [];
  if (tables.has('service_cases')) {
    const done = new Map(jobs.filter((j) => j.status === 'done').map((j) => [j.id, j]));
    for (const row of s.db.prepare('SELECT * FROM service_cases').all()) {
      const src = done.get(row.originId),
        d = JSON.parse(row.data);
      if (!src || ['clos', 'refuse'].includes(d.stage)) continue;
      repairs.push({
        id: row.id,
        clientId: src.clientId,
        stage: d.stage,
        priority: d.priority,
        part: d.part,
        available: !row.workId && ['ouvert', 'piece'].includes(d.stage),
      });
    }
  }
  const alerts = require('./parc')
    .overview(s)
    .filter((a) => a.level !== 'ok');
  const items = require('./logistique')
    .shortages(s)
    .filter((o) => o.qty > 0);
  const cards = {
    late: late.map((j) => ({ clientId: j.clientId, label: j.type, day: j.date, id: j.id })),
    due: due.map((c) => ({ clientId: c.clientId, label: c.number, day: c.end })),
    unpaid: unpaid.map((d) => ({ label: d.number, day: d.due, balance: d.balance })),
    urgent: repairs
      .filter((r) => r.priority === 'urgente')
      .map((r) => ({ ...r, label: r.part || 'Dossier SAV' })),
    shortage: items.map((item) => ({ label: item.ref, qty: item.qty })),
    unbilled: unbilled.map((j) => ({ clientId: j.clientId, label: j.type, day: j.date, id: j.id })),
    alerts,
  };
  const busy = new Set(jobs.filter((j) => j.status !== 'done').map((j) => j.clientId));
  const proposed = new Set();
  const candidates = pending.map((j) => ({
    id: j.id,
    clientId: j.clientId,
    label: 'Maintenance',
    day: j.date,
    duration: j.duration,
  }));
  for (const r of repairs)
    if (r.available && sites.get(r.clientId)?.maintenanceMinutes) {
      candidates.push({
        id: 'sav-' + r.id,
        clientId: r.clientId,
        label: 'Dépannage' + (r.part ? ' · ' + r.part : ''),
        duration: sites.get(r.clientId).maintenanceMinutes,
      });
      proposed.add(r.clientId);
    }
  for (const a of alerts) {
    const duration = sites.get(a.clientId)?.maintenanceMinutes;
    if (!duration || busy.has(a.clientId) || proposed.has(a.clientId)) continue;
    candidates.push({
      clientId: a.clientId,
      id: 'prev-' + a.clientId,
      label: 'Prévention · ' + a.label,
      duration,
    });
    proposed.add(a.clientId);
  }
  return { cards, candidates, repairs, day };
}
function service({ database: s, signedIn, security }) {
  return async function (req, res, path) {
    const actor = signedIn(req);
    ensure(actor.role === 'admin', 403, 'Pilotage réservé au responsable.');
    if (req.method === 'GET' && path === '/api/pilotage/state') return json(res, state(s));
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req));
    const user = signedIn(req);
    ensure(actor.id === user.id && user.role === 'admin', 403, 'Session modifiée.');
    if (path === '/api/pilotage/preview') return json(res, plan(s, user, b));
    ensure(path === '/api/pilotage/apply', 404, 'Commande inconnue.');
    return json(
      res,
      s.atomic(() => confirm(s, user, security, b)),
    );
  };
}
module.exports = { state, service };
