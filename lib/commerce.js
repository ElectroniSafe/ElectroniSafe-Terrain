// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash } = require('node:crypto');
const { today, mutate } = require('./business');
const { currentOwner } = require('./sites');
const { ensure, object, identifier, number, text, day, bool } = require('./validation');
const { json, readJson } = require('./http');
const { plus, deadline } = require('./conservation');
const gestion = require('./gestion');
const invoices = require('./facturation');
const has = (s, name) =>
  !!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const present = (s, t, id) => {
  const data = s.get(t, identifier(id));
  ensure(currentOwner(data), 409, 'Fiche indisponible ou ancien titulaire.');
  return data;
};
const stale = 'Données modifiées. Rechargez la proposition avant de continuer.';
const cents = (amount, max = 1000000) => {
  number(amount, 0, max, 'Prix', false);
  const n = Math.round(amount * 100);
  ensure(n / 100 === amount, 400, 'Vérifiez les centimes.');
  return n;
};
const money = (n) => (n / 100).toFixed(2).replace('.', ',') + ' €';
const minimal = (l) => ({
  label: l.label,
  unit: l.unit,
  qty: l.qty,
  price: l.price / 100,
  discount: l.rebate / 100,
  vat: l.rate / 100,
});
function due(s, date) {
  const policy = JSON.parse(s.setting('retention.policy') || '{}');
  return deadline(date, policy.yearEndMonth || 12, policy.reportYears || 10);
}
function onAccept(s, doc) {
  if (s.suite && s.extensions && doc.optionGroup) require('./etudes').onAccept(s, doc);
  if (!doc.commercial) return;
  ensure(doc.validUntil >= today(), 409, 'La proposition a expiré.');
  doc.expires = due(s, doc.end || today());
}
// Également utilisé si le module a été désactivé après la création de pièces.
function purge(s, date) {
  if (!has(s, 'gestion_docs')) return 0;
  const { changes } = s.db
    .prepare(
      `DELETE FROM gestion_docs WHERE json_extract(data,'$.commercial')=1 AND json_extract(data,'$.expires')<=?`,
    )
    .run(day(date, true));
  if (has(s, 'espace_requests'))
    s.db.exec(`UPDATE gestion_docs SET data=json_remove(data,'$.requestId')
 WHERE json_extract(data,'$.commercial')=1 AND json_extract(data,'$.requestId') IS NOT NULL AND NOT EXISTS
 (SELECT 1 FROM espace_requests WHERE id=json_extract(gestion_docs.data,'$.requestId'))`);
  return changes;
}
const requests = (s) =>
  has(s, 'espace_requests')
    ? s.db
        .prepare(
          `SELECT id,clientId,updated,subject FROM espace_requests WHERE status<>'closed' AND updated>? ORDER BY updated DESC`,
        )
        .all(Date.now() - 180 * 86400000)
    : [];
function catalog(s) {
  const terms = has(s, 'stock_items') ? s.db.prepare(`SELECT kind,ref,cost,sale FROM stock_items`).all() : [];
  const key = (ref) => ref.normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase();
  const prices = new Map(terms.filter((i) => i.kind === 'piece').map((i) => [key(i.ref), i]));
  const items = s.list('catalog').filter((i) => i.library?.active !== false);
  const seen = new Set(),
    duplicates = new Set();
  for (const i of items) {
    const k = key(i.model || '');
    if (seen.has(k)) duplicates.add(k);
    seen.add(k);
  }
  return items
    .map((i) => {
      const label = [i.name, i.brand, i.model].filter(Boolean).join(' · ').slice(0, 220);
      const ref = key(i.model || '');
      const offer = !duplicates.has(ref) && prices.get(ref);
      return {
        id: i.id,
        label,
        cost: offer && offer.cost != null ? offer.cost / 100 : null,
        price: offer && offer.sale != null ? offer.sale / 100 : null,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'));
}
function usedRequest(s, id) {
  return !!s.db
    .prepare(
      `SELECT 1 FROM gestion_docs WHERE json_extract(data,'$.requestId')=? AND json_extract(data,'$.cancelled') IS NULL AND (json_extract(data,'$.accepted') IS NOT NULL OR json_extract(data,'$.validUntil')>=?)`,
    )
    .get(id, today());
}
function preview(s, b) {
  const site = present(s, 'clients', b.clientId),
    buyer = present(s, 'customers', site.customerId);
  const date = today();
  const requestId = b.requestId ? identifier(b.requestId) : null;
  if (requestId) {
    const request = requests(s).find((d) => d.id === requestId);
    ensure(
      request && request.clientId === site.id && request.updated === b.updated && !usedRequest(s, requestId),
      409,
      'Demande modifiée, déjà traitée ou indisponible pour ce site.',
    );
  }
  const ref = text(b.number, 'Référence du devis', 80, true);
  const until = day(b.validUntil, true);
  ensure(until >= date && until <= plus(date, 12), 400, 'Validité entre aujourd’hui et un an.');
  const terms = text(b.terms, 'Objet et conditions', 1200, true);
  const calc = invoices.calculate(b.lines);
  ensure(calc.net <= 1e10, 400, 'Devis hors limites.');
  const models = new Map(catalog(s).map((i) => [i.id, i]));
  const costs = calc.lines.map((l, i) => {
    const r = b.lines[i];
    if (r.modelId) {
      const model = models.get(identifier(r.modelId));
      ensure(
        model && model.label === l.label && l.unit === 'unité' && Number.isInteger(l.qty),
        409,
        'Vérifiez le modèle actif et sa quantité.',
      );
    }
    if (r.cost === null || r.cost === undefined || r.cost === '') return null;
    const denominator = l.unit === 'minutes' ? 60 : 1000;
    const numerator = l.unit === 'minutes' ? l.qty : Math.round(l.qty * 1000);
    return Number(
      (BigInt(cents(r.cost)) * BigInt(numerator) + BigInt(denominator / 2)) / BigInt(denominator),
    );
  });
  const cost = costs.every((c) => c !== null) ? costs.reduce((sum, c) => sum + c, 0) : null;
  const detail = calc.lines.map(
    (l) =>
      `${l.label} · ${l.qty} ${l.unit} · ${money(l.price)}${l.unit === 'minutes' ? '/h' : ''} HT · remise ${l.rebate / 100} % · TVA ${l.rate / 100} % · ${money(l.net)} HT`,
  );
  const description = [
    terms,
    `Valable jusqu’au ${until.split('-').reverse().join('/')}`,
    ...detail,
    `Total HT ${money(calc.net)} · TVA ${money(calc.tax)} · Total TTC ${money(calc.total)}`,
  ].join('\n');
  const doc = {
    buyer: buyer.name,
    customerId: buyer.id,
    clientId: site.id,
    site: site.name,
    requestId,
    number: ref,
    terms,
    description,
    validUntil: until,
    date,
    ...calc,
    cost,
    margin: cost === null ? null : calc.net - cost,
    shared: bool(b.shared),
  };
  return { doc, stamp: digest(doc) };
}
function saveQuote(s, actor, b) {
  const { doc, stamp } = preview(s, object(b.input));
  ensure(stamp === b.stamp && b.confirm === true, 409, stale);
  const { id } = gestion.action(s, actor, 'document', {
    kind: 'devis',
    clientId: doc.clientId,
    number: doc.number,
    amount: doc.net / 100,
    description: doc.terms,
    shared: doc.shared,
  });
  const detail = {
    commercial: true,
    expires: plus(doc.validUntil, 12),
    validUntil: doc.validUntil,
    requestId: doc.requestId,
    description: doc.description,
    lines: doc.lines.map(minimal),
    cost: doc.cost,
    total: doc.total,
  };
  s.db.prepare('UPDATE gestion_docs SET data=json_patch(data,?) WHERE id=?').run(JSON.stringify(detail), id);
  return { id };
}
function linked(s, id) {
  const doc = s.db.prepare(`SELECT id,number,clientId,data FROM gestion_docs WHERE id=?`).get(identifier(id));
  const row = doc && JSON.parse(doc.data);
  ensure(
    currentOwner(row) && row.commercial && row.kind === 'devis' && row.accepted && !row.cancelled,
    409,
    'Devis accepté requis.',
  );
  return { ...row, id: doc.id, clientId: doc.clientId, number: doc.number };
}
function plan(s, actor, b) {
  const q = linked(s, b.id);
  ensure(!q.visitId || !s.get('jobs', q.visitId), 409, 'Ce devis est déjà planifié.');
  ensure(!b.clientId || b.clientId === q.clientId, 409, stale);
  ensure(
    !s.db
      .prepare(
        `SELECT 1 FROM billing_docs WHERE reference=? AND id NOT IN (SELECT original FROM billing_docs WHERE original IS NOT NULL)`,
      )
      .get('devis/' + q.id),
    409,
    'Devis déjà facturé.',
  );
  const date = day(b.date, true);
  ensure(
    date >= today() && date < q.expires,
    400,
    'Planifiez une date à venir avant la fin de conservation du devis.',
  );
  const { id } = mutate(s, actor, 'jobs', 'POST', null, {
    clientId: q.clientId,
    userId: b.userId,
    date,
    time: b.time,
    duration: b.duration,
    type: b.type,
    notes: text(b.notes, 'Consigne', 1000),
    status: 'planned',
    lines: [],
  });
  s.db.prepare("UPDATE gestion_docs SET data=json_set(data,'$.visitId',?) WHERE id=?").run(id, q.id);
  return { id };
}
function lookup(s) {
  const sites = new Map(
    s
      .list('clients')
      .filter(currentOwner)
      .map((c) => [c.id, c]),
  );
  const customers = new Map(
    s
      .list('customers')
      .filter(currentOwner)
      .map((c) => [c.id, c]),
  );
  const costs = gestion.snapshot(s, null),
    contracts = new Map(
      s
        .list('contracts')
        .filter(currentOwner)
        .map((c) => [c.id, c]),
    );
  const jobs = new Map(
    s
      .list('jobs')
      .filter(currentOwner)
      .map((j) => [j.id, j]),
  );
  return { sites, customers, costs, contracts, jobs };
}
function analysis(s, ctx = lookup(s)) {
  const { sites, customers, costs, contracts, jobs } = ctx;
  const rows = new Map(),
    conditions = [];
  for (const c of customers.values())
    rows.set(c.id, {
      id: c.id,
      name: c.name,
      sites: 0,
      contracts: 0,
      visits: 0,
      unpriced: 0,
      standalone: 0,
      contractNet: 0,
      extraNet: 0,
      contractCost: 0,
      standaloneCost: 0,
      invoiced: 0,
      parts: 0,
      work: 0,
      travel: 0,
    });
  const clientFor = (id) => rows.get(sites.get(id)?.customerId);
  for (const site of sites.values()) {
    const row = clientFor(site.id);
    if (row) row.sites++;
  }
  const planned = new Map();
  for (const j of jobs.values())
    if (j.contractId && j.status !== 'done') planned.set(j.contractId, (planned.get(j.contractId) || 0) + 1);
  const counts = new Map();
  for (const j of costs.jobs) {
    const client = clientFor(j.clientId);
    if (!jobs.has(j.id) || !client) continue;
    client.visits++;
    if (j.contractId) counts.set(j.contractId, (counts.get(j.contractId) || 0) + 1);
    else client.standalone++;
    if (!j.detail) {
      client.unpriced++;
      continue;
    }
    client.parts += j.detail.parts;
    client.work += Math.round((j.detail.minutes * j.detail.hour) / 60);
    client.travel += j.cost - j.detail.parts - Math.round((j.detail.minutes * j.detail.hour) / 60);
    if (j.contractId) client.contractCost += j.cost;
    else client.standaloneCost += j.cost;
  }
  for (const item of costs.contracts) {
    const c = contracts.get(item.id);
    const row = clientFor(c.clientId);
    if (!row) continue;
    row.contracts++;
    const amount = Math.round(c.amount * 100);
    row.contractNet += amount;
    row.extraNet += item.revenue - amount;
    const n = counts.get(c.id) || 0;
    conditions.push({
      id: c.id,
      version: c.version,
      number: c.number,
      clientId: c.clientId,
      start: c.start,
      end: c.end,
      amount,
      visits: c.visits,
      closed: n,
      scheduled: planned.get(c.id) || 0,
      priced: n - item.incomplete,
      costs: item.costs,
      incomplete: item.incomplete,
      avg: n && !item.incomplete ? Math.round(item.costs / n) : null,
    });
  }
  if (invoices.available(s)) {
    for (const d of s.db
      .prepare(`SELECT customerId,clientId,json_extract(data,'$.net') AS net FROM billing_docs`)
      .all()) {
      const row = rows.get(d.customerId);
      if (row && sites.get(d.clientId)?.customerId === d.customerId) row.invoiced += d.net;
    }
  }
  return {
    clients: [...rows.values()].map((row) => ({
      ...row,
      contractMargin: row.unpriced > 0 ? null : row.contractNet + row.extraNet - row.contractCost,
      invoicedMargin: row.unpriced > 0 ? null : row.invoiced - row.standaloneCost - row.contractCost,
    })),
    conditions,
  };
}
const perDay = 86400000;
function forecast(s, context = lookup(s), terms = analysis(s, context).conditions) {
  const now = today(),
    start = now.slice(0, 7) + '-01',
    horizon = plus(start, 12);
  const bucket = (month) => ({
    month,
    earned: 0,
    ends: 0,
    renewalBase: 0,
    proposed: 0,
    approved: 0,
    costs: 0,
    unknown: 0,
    receivable: 0,
  });
  const months = Array.from({ length: 12 }, (_, i) => bucket(plus(start, i).slice(0, 7)));
  // Rien ne sort du tableau en silence : l’échu passe « En retard », l’après-horizon « Au-delà ».
  const late = bucket(''),
    later = bucket('');
  const byMonth = (value, overdue = false) => {
    const date = value || '';
    if (overdue && date < now) return late;
    if (date >= horizon) return later;
    return months.find((m) => m.month === date.slice(0, 7));
  };
  // Répartir au jour près et arrondir les bornes, pour conserver les centimes.
  const averages = new Map();
  for (const c of terms) {
    averages.set(c.id, c.avg);
    const expiry = byMonth(c.end);
    if (expiry) {
      expiry.ends++;
      expiry.renewalBase += c.amount;
    }
    const days = (Date.parse(c.end) - Date.parse(c.start)) / perDay + 1;
    const prorata = (when) =>
      Math.round(
        c.amount * (Math.min(days, Math.max(0, (Date.parse(when) - Date.parse(c.start)) / perDay)) / days),
      );
    for (const m of months) {
      const first = m.month + '-01';
      m.earned += prorata(plus(first, 1)) - prorata(first);
    }
    later.earned += c.amount - prorata(horizon);
  }
  for (const doc of context.costs.docs) {
    if (
      !currentOwner(doc) ||
      doc.kind !== 'renouvellement' ||
      doc.cancelled ||
      doc.renewed ||
      (!doc.accepted && doc.validUntil && doc.validUntil < today())
    )
      continue;
    const m = byMonth(doc.start, true);
    if (m) m[doc.accepted ? 'approved' : 'proposed'] += Math.round(doc.amount * 100);
  }
  for (const j of context.jobs.values()) {
    if (j.status === 'done') continue;
    const m = byMonth(j.date, true);
    if (!m) continue;
    const avg = averages.get(j.contractId);
    if (avg == null) m.unknown++;
    else m.costs += avg;
  }
  if (invoices.available(s))
    for (const d of invoices.summary(s)) {
      if (d.balance <= 0 || d.original || d.credit) continue;
      const m = byMonth(d.due, true);
      if (m) m.receivable += d.balance;
    }
  return { months, late, later };
}
function proposal(s, b) {
  const c = analysis(s).conditions.find((t) => t.id === identifier(b.id));
  ensure(c && c.version === b.version, 409, stale);
  ensure(
    c.avg !== null && c.visits > 0,
    409,
    'Renseignez le coût de chaque visite et le nombre de visites du contrat.',
  );
  const target = cents(b.target, 99),
    increase = cents(b.increase, 1000),
    fixed = cents(b.fixed);
  const budget =
    Number((BigInt(c.avg) * BigInt(c.visits) * BigInt(10000 + increase) + 5000n) / 10000n) + fixed;
  const recommended = Math.ceil((budget * 10000) / (10000 - target));
  ensure(Number.isSafeInteger(recommended) && recommended <= 1e10, 400, 'Budget hors limites.');
  const first = plus(c.end, 0, 1);
  const recommendation = {
    ...c,
    first,
    last: plus(plus(first, 12), 0, -1),
    target,
    increase,
    fixed,
    budget,
    recommended,
  };
  return { ...recommendation, stamp: digest(recommendation) };
}
function revise(s, actor, b) {
  const p = proposal(s, b);
  ensure(p.stamp === b.stamp && b.confirm === true, 409, stale);
  const start = day(b.start, true);
  ensure(
    start >= p.first && start >= today() && start <= '9898-12-31',
    400,
    'Vérifiez la date de début de la nouvelle période après le contrat.',
  );
  const end = plus(plus(start, 12), 0, -1);
  const validUntil = day(b.validUntil, true);
  ensure(
    validUntil >= today() && validUntil <= plus(today(), 12) && validUntil <= end,
    400,
    'Vérifiez la date limite de réponse.',
  );
  const terms = text(b.terms, 'Conditions', 1800, true);
  const { id } = gestion.action(s, actor, 'document', {
    kind: 'renouvellement',
    contractId: p.id,
    version: p.version,
    clientId: p.clientId,
    number: b.number,
    description: `${terms}\nValable jusqu’au ${validUntil.split('-').reverse().join('/')}`,
    start,
    end,
    amount: cents(b.amount, 1e8) / 100,
    shared: bool(b.shared),
  });
  s.db.prepare('UPDATE gestion_docs SET data=json_patch(data,?) WHERE id=?').run(
    JSON.stringify({
      commercial: true,
      validUntil,
      expires: plus(validUntil, 12),
      revision: { budget: p.budget, target: p.target, recommended: p.recommended },
    }),
    id,
  );
  return { id };
}
function overview(s) {
  const ctx = lookup(s);
  const { clients, conditions } = analysis(s, ctx);
  const bills = invoices.available(s) ? invoices.summary(s) : [];
  const active = new Map(bills.filter((d) => d.reference && !d.credit).map((d) => [d.reference, d.number]));
  const pendingRequests = new Set();
  const docs = ctx.costs.docs
    .filter((d) => d.commercial && currentOwner(d) && d.expires > today())
    .map((d) => {
      if (d.requestId && !d.cancelled && (d.accepted || d.validUntil >= today()))
        pendingRequests.add(d.requestId);
      const j = ctx.jobs.get(d.visitId);
      const {
        id,
        number,
        kind,
        clientId,
        date,
        validUntil,
        description,
        amount,
        total,
        cost,
        accepted,
        cancelled,
        renewed,
        shared,
      } = d;
      return {
        id,
        number,
        kind,
        clientId,
        date,
        validUntil,
        description,
        amount,
        total,
        cost: cost ?? null,
        accepted,
        cancelled,
        renewed,
        shared,
        visit: j ? { id: j.id, status: j.status, date: j.date, site: j.clientId } : null,
        bill: active.get('devis/' + id) || '',
      };
    });
  const pending = ctx.costs.docs.filter(
    (d) => currentOwner(d) && d.kind === 'renouvellement' && !d.cancelled,
  );
  const blocked = new Set(pending.map((d) => d.contractId));
  return {
    today: today(),
    catalog: catalog(s),
    requests: requests(s).filter((d) => ctx.sites.has(d.clientId) && !pendingRequests.has(d.id)),
    docs,
    clients,
    ...forecast(s, ctx, conditions),
    conditions: conditions.filter((c) => !blocked.has(c.id)),
  };
}
function ledger(s, b) {
  const from = day(b.from, true),
    to = day(b.to, true);
  ensure(from <= to, 400, 'Période comptable invalide.');
  const keys = ['buyer', 'sales', 'vat', 'cash'];
  const accounts = object(b.accounts);
  for (const key of keys)
    ensure(
      typeof accounts[key] === 'string' && /^[1-9]\d{2,11}$/.test(accounts[key]),
      400,
      'Chaque compte doit comporter de 3 à 12 chiffres.',
    );
  ensure(
    new Set(keys.map((k) => accounts[k])).size === keys.length,
    400,
    'Choisissez des comptes distincts.',
  );
  const rows = [];
  const add = (date, journal, number, name, account, label, balance, rate = '') => {
    if (!balance || date < from || date > to) return;
    rows.push([
      date,
      journal,
      number,
      name,
      accounts[account],
      label,
      rate,
      Math.max(0, balance),
      Math.max(0, -balance),
    ]);
  };
  for (const d of invoices.summary(s)) {
    const label = d.original ? 'Avoir sur ' + d.originalNumber : 'Facture';
    add(d.date, 'VT', d.number, d.buyer.name, 'buyer', label, d.total);
    for (const t of d.taxes) {
      const rate = (t.rate / 100).toFixed(2).replace('.', ',');
      add(d.date, 'VT', d.number, d.buyer.name, 'sales', label + ' HT', -t.net, rate);
      add(d.date, 'VT', d.number, d.buyer.name, 'vat', 'TVA', -t.tax, rate);
    }
    for (const p of d.history) {
      const mode = (p.cents > 0 ? 'Règlement' : 'Remboursement') + ' · ' + p.method;
      add(p.day, 'TR', d.number, d.buyer.name, 'cash', mode, p.cents);
      add(p.day, 'TR', d.number, d.buyer.name, 'buyer', mode, -p.cents);
    }
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]) || b[1].localeCompare(a[1]));
  ensure(
    rows.reduce((n, r) => n + BigInt(r[7]) - BigInt(r[8]), 0n) === 0n,
    409,
    'Vérifiez l’équilibre des écritures.',
  );
  const cell = (input, index) => {
    const raw =
      index > 6 && typeof input === 'number'
        ? (input / 100).toFixed(2).replace('.', ',')
        : String(input).replace(/[\u0000-\u001f]/g, ' ');
    const safe = /^[\s\uFEFF]*[=+@-]/.test(raw) ? "'" + raw : raw;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const columns = [
    'Date',
    'Journal',
    'Pièce',
    'Client',
    'Compte',
    'Libellé',
    'TVA (%)',
    'Débit EUR',
    'Crédit EUR',
  ];
  return {
    count: rows.length,
    csv: '\uFEFF' + [columns, ...rows].map((r) => r.map(cell).join(';')).join('\r\n'),
  };
}
function service({ database: s, signedIn, security, suspended = false }) {
  const manager = (req) => {
    const actor = signedIn(req);
    ensure(s.extensions === true, 404, 'Module indisponible.');
    ensure(!suspended && actor?.role === 'admin', 403, 'Accès réservé au responsable.');
    return actor;
  };
  return async (req, res, path) => {
    const actor = manager(req);
    const action = path.slice('/api/commerce/'.length);
    if (action === 'state') {
      ensure(req.method === 'GET', 405, 'Utilisez GET.');
      return json(res, overview(s));
    }
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, 140 * 1024));
    const current = manager(req);
    ensure(current.id === actor.id, 403, 'Session expirée.');
    if (action === 'preview') return json(res, preview(s, b));
    if (action === 'proposal') return json(res, proposal(s, b));
    if (action === 'ledger') {
      const data = ledger(s, b);
      security.log(current, 'commerce-export', 'commerce', 'journal');
      return json(res, data);
    }
    const handlers = {
      quote: [saveQuote, 'devis'],
      plan: [plan, 'planification'],
      revise: [revise, 'revision'],
    };
    ensure(Object.prototype.hasOwnProperty.call(handlers, action), 404, 'Commande inconnue.');
    const [handler, event] = handlers[action];
    return json(
      res,
      s.atomic(() => {
        const result = handler(s, current, b);
        security.log(current, 'commerce-' + event, action === 'plan' ? 'jobs' : 'documents', result.id);
        return result;
      }),
    );
  };
}
module.exports = { service, saveQuote, purge, onAccept, preview, analysis, forecast, ledger, proposal };
