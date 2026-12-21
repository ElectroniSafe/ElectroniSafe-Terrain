// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, text, day, identifier, object, number, choice } = require('./validation');
const { currentOwner } = require('./sites');
const { createHash } = require('node:crypto');
const billing = require('./facturation');
const { plus } = require('./conservation');
const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
const defined = (s, table) => !!s.db.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(table);
const readBills = (s) => (billing.available(s) ? billing.summary(s) : []);
function split(bill, arrangement, now) {
  if (bill.original || bill.credit || bill.balance <= 0) return [];
  const plan = arrangement?.parts || [{ date: bill.due, cents: bill.total }];
  let paid = bill.total - bill.balance;
  return plan.map(({ date, cents }) => {
    const used = Math.min(cents, paid);
    paid -= used;
    const remaining = cents - used;
    return { date, cents, remaining, late: date < now && remaining > 0 };
  });
}
function timeline(bill, log, now) {
  const parts = split(bill, log, now);
  const late = parts.filter((p) => p.late);
  const overdue = late.reduce((n, p) => n + p.remaining, 0);
  const age = overdue ? Math.floor((Date.parse(now) - Date.parse(late[0].date)) / 86400000) : 0;
  const stage = age >= 30 ? 3 : age >= 8 ? 2 : age ? 1 : 0;
  const reminder = log?.reminders || [];
  const level =
    log?.dispute ||
    !stage ||
    reminder.some((r) => r.date === now || (r.due === late[0].date && r.level >= stage))
      ? 0
      : stage;
  const due = late[0]?.date || '';
  return {
    id: bill.id,
    clientId: bill.clientId,
    number: bill.number,
    total: bill.total,
    balance: bill.balance,
    parts,
    overdue,
    due,
    level,
    logId: log?.id || '',
    version: log?.version || 0,
    dispute: log?.dispute || '',
    reminder,
    draft: level
      ? `Bonjour, la facture ${bill.number} présente un solde échu de ${(overdue / 100).toFixed(2).replace('.', ',')} € depuis le ${due}. Merci de vérifier ce règlement et de nous signaler toute difficulté.`
      : '',
  };
}
function coverage(s, r, bills) {
  const active = bills.filter((b) => !b.credit && !b.original);
  const refs = new Set(active.map((b) => b.reference)),
    staged = new Set(active.flatMap((b) => b.stage?.quoteIds || []));
  const docs = defined(s, 'gestion_docs')
    ? s.db
        .prepare("SELECT id,number,clientId,data FROM gestion_docs WHERE json_extract(data,'$.kind')='devis'")
        .all()
        .map((row) => ({ ...JSON.parse(row.data), id: row.id, clientId: row.clientId, number: row.number }))
        .filter((d) => currentOwner(d) && d.accepted && !d.cancelled)
    : [];
  const byVisit = new Map(docs.filter((d) => d.visitId).map((d) => [d.visitId, d]));
  const projects = new Map();
  for (const c of require('./dossiers').records(s, 'chantiers').list('chantier')) {
    const current = active.filter((d) => d.stage?.projectId === c.id);
    const lots = new Map();
    for (const b of current) if (!lots.has(b.stage.key)) lots.set(b.stage.key, b.stage.mode);
    for (const id of (c.visits || []).flatMap((v) => v.jobIds))
      projects.set(id, {
        title: c.title,
        quoteId: c.quoteId,
        clientId: c.clientId,
        pieces: current.map((d) => d.number),
        settled: lots.size > 0 && [...lots.values()].every((m) => m === 'Solde'),
      });
  }
  const hidden = new Map(r.list('exclusion').map((x) => [x.jobId, x]));
  const list = [];
  for (const j of s.list('jobs')) {
    if (!currentOwner(j) || j.status !== 'done' || !currentOwner(s.get('clients', j.clientId))) continue;
    const q = byVisit.get(j.id);
    const project = projects.get(j.id)?.clientId === j.clientId ? projects.get(j.id) : null;
    const byQuote = (!!q && refs.has('devis/' + q.id)) || (!!project && refs.has('devis/' + project.quoteId));
    const byStage = !!(project?.pieces.length || (q && staged.has(q.id)));
    const hits = [refs.has('visite/' + j.id), byQuote, byStage].filter(Boolean).length;
    if (hits === 1 && (!byStage || project?.settled)) continue;
    list.push({
      jobId: j.id,
      clientId: j.clientId,
      date: j.date,
      kind: j.type,
      project: project?.title,
      pieces: project?.pieces,
      quote: q?.number || '',
      conflict: hits > 1,
      contract: !!j.contractId,
      exclusion: hidden.get(j.id),
    });
  }
  return list;
}
function snapshot(s, r, now) {
  const bills = readBills(s);
  const logs = new Map(r.list('encaissement').map((x) => [x.billId, x]));
  return {
    balances: bills
      .filter(
        (d) =>
          !d.original &&
          !d.credit &&
          d.balance > 0 &&
          currentOwner(s.get('clients', d.clientId)) &&
          s.get('clients', d.clientId)?.customerId === d.customerId,
      )
      .map((d) => timeline(d, logs.get(d.id), now)),
    uncharged: coverage(s, r, bills),
  };
}
function parseRows(s, body, now) {
  ensure(
    Array.isArray(body.rows) && body.rows.length <= 500 && body.rows.length > 0,
    400,
    'Choisissez entre 1 et 500 opérations.',
  );
  const bills = readBills(s),
    seen = new Set(bills.flatMap((b) => b.history.map((p) => p.ref)));
  const transactions = [];
  for (const item of body.rows) {
    const row = object(item);
    const operation = text(row.operation, 'Référence bancaire stable', 90, true);
    ensure(/^[a-zA-Z0-9._/-]+$/.test(operation), 400, 'Identifiant d’opération incorrect.');
    const ref = 'rapprochement/' + hash(operation);
    if (seen.has(ref)) continue;
    seen.add(ref);
    const date = day(row.date, true),
      amount = number(row.amount, 0.01, 1e9, 'Montant', false);
    const cents = Math.round(amount * 100);
    ensure(cents / 100 === amount && date <= now, 400, 'Vérifiez la date et les centimes.');
    const origin = text(row.bill, 'Numéro de facture', 80);
    const matches = bills.filter(
      (b) =>
        !b.original &&
        !b.credit &&
        b.date <= date &&
        b.balance === cents &&
        (!origin || b.number === origin) &&
        currentOwner(s.get('clients', b.clientId)) &&
        s.get('clients', b.clientId)?.customerId === b.customerId,
    );
    if (matches.length)
      transactions.push({
        operation,
        date,
        cents,
        matches: matches.map((b) => ({ id: b.id, number: b.number, site: b.site })),
      });
  }
  return transactions;
}
function command({ s, r, b, now, verb }) {
  if (verb === 'rapprocher') {
    const transactions = parseRows(s, b, now);
    ensure(
      b.confirm === true && Array.isArray(b.decisions) && b.decisions.length > 0 && b.decisions.length <= 500,
      400,
      'Validez les rapprochements.',
    );
    const used = new Set();
    for (const decision of b.decisions) {
      const { operation, billId } = object(decision);
      const item = transactions.find((t) => t.operation === operation);
      ensure(
        item && item.matches.some((m) => m.id === billId) && !used.has(operation) && !used.has(billId),
        409,
        'Rapprochement périmé, ambigu ou déjà effectué.',
      );
      used.add(operation);
      used.add(billId);
      billing.payment(s, {
        id: billId,
        balance: item.cents,
        amount: item.cents / 100,
        date: item.date,
        method: 'Virement',
        ref: 'rapprochement/' + hash(operation),
      });
    }
    return 'releve';
  }
  if (verb === 'exclure' || verb === 'retablir') {
    const job = coverage(s, r, readBills(s)).find((j) => j.jobId === identifier(b.jobId));
    ensure(job && !job.conflict, 409, 'Visite déjà rapprochée ou double facturation à contrôler.');
    if (verb === 'retablir') {
      ensure(job.exclusion && job.exclusion.id === b.id, 409, 'Exclusion absente.');
      r.remove('exclusion', b.id, b.version);
      return b.id;
    }
    ensure(!job.exclusion, 409, 'Exclusion déjà saisie.');
    return r.insert(
      'exclusion',
      { jobId: job.jobId, reason: text(b.reason, 'Motif ou document externe', 180, true), date: now },
      { clientId: job.clientId, days: 365 },
    );
  }
  const d = snapshot(s, r, now).balances.find((x) => x.id === identifier(b.billId));
  ensure(
    d && d.balance === b.balance && d.version === b.version && d.logId === b.logId,
    409,
    'Facture, solde ou échéancier modifié.',
  );
  const content = d.logId ? r.get('encaissement', d.logId) : { billId: d.id };
  if (verb === 'fractionner') {
    ensure(
      Array.isArray(b.parts) && b.parts.length >= 2 && b.parts.length <= 48,
      400,
      'Prévoyez de 2 à 48 échéances.',
    );
    let previous = '';
    content.parts = b.parts.map((item) => {
      const { date, cents } = object(item);
      ensure(
        day(date, true) > previous && date >= now && date <= plus(now, 48),
        400,
        'Dates successives sur quatre ans maximum.',
      );
      previous = date;
      return { date, cents: number(cents, 1, d.total, 'Montant en centimes') };
    });
    ensure(
      content.parts.reduce((n, p) => n + p.cents, 0) === d.total,
      400,
      'Le total doit correspondre à la facture avant règlements.',
    );
  } else if (verb === 'litige') {
    content.dispute = b.close === true ? '' : text(b.reason, 'Motif du litige', 180, true);
  } else {
    ensure(
      verb === 'relance' && d.level && d.level === b.level && b.confirm === true,
      409,
      'Relance interdite ou déjà enregistrée.',
    );
    const channel = choice(b.channel, ['Téléphone', 'Courrier', 'Courriel'], 'Canal');
    content.reminders = [
      ...d.reminder,
      { date: now, due: d.due, level: d.level, channel, cents: d.overdue },
    ].slice(-50);
  }
  const end = content.parts?.[content.parts.length - 1]?.date;
  const days = end
    ? Math.min(1830, 365 + Math.max(0, Math.ceil((Date.parse(end) - Date.parse(now)) / 86400000)))
    : 365;
  return d.logId
    ? r.update('encaissement', d.logId, d.version, content, { days })
    : r.insert('encaissement', content, { clientId: d.clientId, days });
}
module.exports = { command, snapshot, timeline, parseRows };
