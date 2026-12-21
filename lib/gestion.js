// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const v = require('./validation');
const { ensure, identifier, number, text, day } = v;
const { readJson, json } = require('./http');
const { today, mutate } = require('./business');
const { address } = require('./rapports');
const { currentOwner } = require('./sites');
const schema = `CREATE TABLE IF NOT EXISTS gestion_docs(
 id TEXT PRIMARY KEY, clientId TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 contractId TEXT REFERENCES contracts(id) ON DELETE CASCADE, number TEXT NOT NULL UNIQUE COLLATE NOCASE,
 data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS gestion_site ON gestion_docs(clientId);
CREATE TABLE IF NOT EXISTS gestion_costs(id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,data TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS gestion_forget AFTER UPDATE OF data ON clients
WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL
BEGIN DELETE FROM gestion_docs WHERE clientId=NEW.id;
 DELETE FROM gestion_costs WHERE id IN (SELECT id FROM jobs WHERE clientId=NEW.id); END;
CREATE TRIGGER IF NOT EXISTS gestion_owner_history AFTER UPDATE OF data ON clients
WHEN OLD.customerId IS NOT NULL AND NEW.customerId IS NOT NULL AND OLD.customerId IS NOT NEW.customerId
BEGIN
 UPDATE gestion_docs SET data=json_set(data,'$.shared',json('false'),'$.formerOwner',json('true'))
 WHERE clientId=NEW.id AND json_extract(data,'$.formerOwner') IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS gestion_relance_delete AFTER DELETE ON contracts BEGIN DELETE FROM settings WHERE key='relance.'||OLD.id; END;
CREATE TRIGGER IF NOT EXISTS gestion_drop AFTER UPDATE OF data ON contracts
WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL
BEGIN DELETE FROM gestion_docs WHERE contractId=NEW.id; DELETE FROM settings WHERE key='relance.'||NEW.id; END;`;
const init = (s) => s.db.exec(schema);
const price = (n) => {
  number(n, 0, 1e8, 'Montant', false);
  ensure(Math.abs(n * 100 - Math.round(n * 100)) < 1e-5, 400, 'Saisissez des centimes entiers.');
  return Math.round(n * 100);
};
const load = (r) => ({
  ...JSON.parse(r.data),
  id: r.id,
  clientId: r.clientId,
  contractId: r.contractId,
  number: r.number,
});
function find(s, id) {
  const r = s.db.prepare('SELECT * FROM gestion_docs WHERE id=?').get(identifier(id));
  ensure(r && currentOwner(JSON.parse(r.data)), 404, 'Document introuvable.');
  return load(r);
}
function update(s, o) {
  s.db.prepare('UPDATE gestion_docs SET data=? WHERE id=?').run(JSON.stringify(o), o.id);
}
function active(s, table, id) {
  const row = s.get(table, identifier(id));
  ensure(currentOwner(row), 404, 'Fiche indisponible.');
  return row;
}
function published(s, clientId) {
  init(s);
  active(s, 'clients', clientId);
  return s.db
    .prepare('SELECT * FROM gestion_docs WHERE clientId=? ORDER BY rowid DESC')
    .all(clientId)
    .map(load)
    .filter(
      (o) =>
        o.shared &&
        currentOwner(o) &&
        (!o.commercial || (o.expires > today() && (o.accepted || o.validUntil >= today()))),
    )
    .map(({ id, kind, number, date, amount, description, accepted }) => ({
      id,
      kind,
      number,
      date,
      amount,
      description,
      accepted,
    }));
}
function accept(s, clientId, id) {
  init(s);
  const o = find(s, id);
  ensure(o.clientId === clientId && o.shared && o.kind !== 'facture', 403, 'Acceptation interdite.');
  active(s, 'clients', clientId);
  ensure(!o.accepted, 409, 'Déjà accepté.');
  if (o.commercial) require('./commerce').onAccept(s, o);
  o.accepted = new Date().toISOString();
  update(s, o);
  return { accepted: o.accepted };
}
function issue(s, b) {
  const kind = v.choice(b.kind, ['renouvellement', 'devis', 'facture'], 'Document');
  const amount = price(b.amount) / 100;
  const ref = text(b.number, 'Numéro', 80, true);
  const clientId = active(s, 'clients', b.clientId).id;
  const doc = {
    kind,
    amount,
    description: text(b.description, 'Description', 3000, true),
    date: today(),
    shared: v.bool(b.shared),
    accepted: null,
  };
  let contractId = null;
  if (kind === 'renouvellement') {
    const old = active(s, 'contracts', b.contractId);
    ensure(old.clientId === clientId && old.version === b.version, 409, 'Contrat à recharger.');
    contractId = old.id;
    ensure(
      !s.db
        .prepare("SELECT 1 FROM gestion_docs WHERE contractId=? AND json_extract(data,'$.cancelled') IS NULL")
        .get(contractId),
      409,
      'Renouvellement déjà proposé.',
    );
    doc.start = day(b.start, true);
    doc.end = day(b.end, true);
    ensure(
      doc.start > old.end && doc.end >= doc.start && doc.end >= today(),
      400,
      'La nouvelle période doit suivre le contrat.',
    );
    doc.terms = {
      visits: old.visits,
      hourlyRate: old.hourlyRate || 0,
      automatic: !!old.automatic,
      visitTime: old.visitTime,
      visitDuration: old.visitDuration,
    };
    doc.previousEnd = old.end;
    doc.description = `${old.number} · du ${doc.start} au ${doc.end} · ${old.visits} visite(s) par an · ${doc.terms.hourlyRate} €/h HT\n${doc.description}`;
  }
  ensure(!/^((FA)|(AV))-\d{4}-\d{6,}$/i.test(ref), 409, 'Numéro réservé à la facturation interne.');
  ensure(!s.db.prepare('SELECT 1 FROM gestion_docs WHERE number=?').get(ref), 409, 'Numéro déjà utilisé.');
  const id = randomUUID();
  s.db
    .prepare('INSERT INTO gestion_docs VALUES(?,?,?,?,?)')
    .run(id, clientId, contractId, ref, JSON.stringify(doc));
  return { id };
}
function renew(s, actor, b) {
  const o = find(s, b.id);
  ensure(
    o.kind === 'renouvellement' && o.accepted && !o.renewed && !o.cancelled,
    409,
    'Accord préalable requis ou opération déjà effectuée.',
  );
  const old = active(s, 'contracts', o.contractId);
  if (o.commercial)
    ensure(o.expires > today(), 409, 'La durée de conservation de cette proposition est dépassée.');
  ensure(old.end === o.previousEnd && old.clientId === o.clientId, 409, 'Le contrat a changé.');
  ensure(
    !s.db.prepare('SELECT 1 FROM contracts WHERE number=lower(?)').get(o.number),
    409,
    'Numéro de contrat indisponible.',
  );
  const result = mutate(s, actor, 'contracts', 'POST', null, {
    ...o.terms,
    clientId: o.clientId,
    number: o.number,
    amount: o.amount,
    start: o.start,
    end: o.end,
    firstVisit: o.start,
    paid: false,
    notes: '',
  });
  o.renewed = result.id;
  update(s, o);
  return result;
}
function cost(s, b) {
  const job = active(s, 'jobs', b.id);
  ensure(job.status === 'done', 409, 'Clôturez la visite avant de calculer son coût.');
  const data = {
    minutes: number(b.minutes, 0, 10080, 'Temps de travail'),
    drive: number(b.drive, 0, 10080, 'Trajet'),
    km: number(b.km, 0, 50000, 'Distance', false),
    hour: price(b.hour),
    perKm: price(b.perKm),
    parts: price(b.parts),
    extra: v.bool(b.extra),
  };
  s.db.prepare('INSERT OR REPLACE INTO gestion_costs VALUES(?,?)').run(job.id, JSON.stringify(data));
  return { id: job.id };
}
// Le règlement est dû par le client qui paie : le courriel du site (souvent
// l’occupant) ne sert qu’en repli, quand la fiche client n’en a pas.
function payer(s, c) {
  const site = s.get('clients', c.clientId);
  const account = site && s.get('customers', site.customerId);
  return [account?.email, site?.email].find((value) => address(value)) || '';
}
const days = (left, right) => Math.round((Date.parse(left) - Date.parse(right)) / 86400000);
function snapshot(s, mail) {
  const date = today();
  const docs = s.db.prepare('SELECT * FROM gestion_docs ORDER BY rowid DESC').all().map(load);
  const costs = new Map(
    s.db
      .prepare('SELECT * FROM gestion_costs')
      .all()
      .map((r) => [r.id, JSON.parse(r.data)]),
  );
  const jobs = s
    .list('jobs')
    .filter((j) => j.status === 'done' && !j.archivedOn)
    .map((j) => {
      const d = costs.get(j.id),
        measured = j.timer?.elapsedMs ? Math.round(j.timer.elapsedMs / 60000) : null;
      const parts = s.stockCosts?.(s, j.id);
      return {
        id: j.id,
        clientId: j.clientId,
        contractId: j.contractId,
        measured,
        estimate: j.duration,
        day: j.date,
        amount: j.timer?.amountCents || 0,
        parts,
        detail: d || null,
        cost: d ? Math.round(((d.drive + d.minutes) * d.hour) / 60 + d.km * d.perKm) + d.parts : null,
      };
    });
  const groups = new Map();
  for (const j of jobs) {
    if (!groups.has(j.contractId)) groups.set(j.contractId, []);
    groups.get(j.contractId).push(j);
  }
  const contracts = s
    .list('contracts')
    .filter(currentOwner)
    .map((c) => {
      const remaining = days(c.end, date),
        visits = groups.get(c.id) || [];
      const incomplete = visits.filter((j) => !j.detail).length;
      const revenue =
        Math.round(c.amount * 100) + visits.reduce((n, j) => n + (j.detail?.extra ? j.amount : 0), 0);
      const costs = visits.reduce((n, j) => n + (j.cost ?? 0), 0);
      const last = JSON.parse(s.setting('relance.' + c.id) || 'null');
      return {
        id: c.id,
        remaining,
        alert:
          remaining < 0
            ? 'Échu'
            : remaining <= 30
              ? 'J−30'
              : remaining <= 60
                ? 'J−60'
                : remaining <= 90
                  ? 'J−90'
                  : '',
        revenue,
        costs,
        incomplete,
        margin: incomplete ? null : revenue - costs,
        last,
        recipient: payer(s, c),
      };
    })
    .sort((a, b) => a.remaining - b.remaining);
  return { docs, jobs, contracts, mail: !!mail };
}
function action(s, actor, verb, b) {
  if (verb === 'document') return issue(s, b);
  if (verb === 'cost') return cost(s, b);
  if (verb === 'renew') return renew(s, actor, b);
  const doc = find(s, b.id);
  ensure(!doc.cancelled, 409, 'Document retiré.');
  if (verb === 'cancel') {
    ensure(!doc.accepted, 409, 'Accord déjà enregistré.');
    doc.cancelled = today();
    doc.shared = false;
  } else if (verb === 'agreement') {
    ensure(doc.kind !== 'facture' && !doc.accepted, 409, 'Accord déjà enregistré ou non applicable.');
    doc.proof = text(b.proof, 'Référence du justificatif', 160, true);
    if (doc.commercial) require('./commerce').onAccept(s, doc);
    doc.accepted = new Date().toISOString();
  } else if (verb === 'share') {
    if (b.shared && doc.commercial && !doc.accepted)
      ensure(doc.validUntil >= today(), 409, 'La proposition a expiré.');
    doc.shared = v.bool(b.shared);
  } else ensure(false, 404, 'Action inconnue.');
  update(s, doc);
  return { id: doc.id };
}
function service({ database: s, signedIn, security, demo, mail }) {
  init(s);
  const pending = new Set();
  const relay = !demo && mail;
  return async (req, res, path) => {
    const actor = signedIn(req);
    ensure(actor.role === 'admin', 403, 'Réservé au responsable.');
    const verb = path.slice('/api/gestion/'.length);
    if (req.method === 'GET' && verb === 'state') return json(res, snapshot(s, relay));
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = await readJson(req);
    const current = signedIn(req);
    ensure(current.id === actor.id && current.role === 'admin', 403, 'Session expirée.');
    if (verb === 'remind') {
      const c = active(s, 'contracts', b.id);
      active(s, 'clients', c.clientId);
      const to = payer(s, c);
      ensure(
        relay && to && b.confirm === to && b.version === c.version && !c.paid && c.amount > 0,
        409,
        'Vérifiez le contrat et le courriel.',
      );
      const key = 'relance.' + c.id;
      ensure(
        !pending.has(c.id) && JSON.parse(s.setting(key) || 'null') !== today(),
        409,
        'Relance en cours ou déjà envoyée aujourd’hui.',
      );
      pending.add(c.id);
      try {
        const reply = await relay.transport.sendMail({
          from: relay.from,
          to: [{ address: to }],
          subject: 'Règlement de votre contrat de maintenance',
          text: `Bonjour,\n\nSauf erreur, le règlement du contrat ${c.number} de ${c.amount.toFixed(2)} € HT reste en attente. Merci de vérifier votre situation ou de nous contacter.\n\n${s.setting('company')}`,
        });
        if (!reply?.accepted?.length) throw Error();
        s.set(key, JSON.stringify(today()));
        security.log(actor, 'relance', 'contracts', c.id);
      } catch {
        ensure(false, 502, 'Remise non confirmée. Vérifiez le relais avant tout nouvel envoi.');
      } finally {
        pending.delete(c.id);
      }
      return json(res, { ok: true });
    }
    ensure(
      ['document', 'cost', 'renew', 'agreement', 'share', 'cancel'].includes(verb),
      404,
      'Action inconnue.',
    );
    const out = s.atomic(() => {
      const r = action(s, current, verb, b);
      security.log(
        current,
        'gestion-' + verb,
        verb === 'cost' ? 'jobs' : verb === 'renew' ? 'contracts' : 'documents',
        r.id,
      );
      for (const id of r.scheduled || []) security.log(current, 'plan', 'jobs', id);
      return r;
    });
    return json(res, out);
  };
}
module.exports = { service, published, accept, init, snapshot, action };
