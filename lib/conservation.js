// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const v = require('./validation');
const { ensure } = v;
const { json, readJson } = require('./http');
const vault = require('./coffre');
const defaults = Object.freeze({
  clientMonths: 36,
  photoMonths: 36,
  reportYears: 10,
  yearEndMonth: 12,
  automatic: true,
  // Pointages des intervenants (décompte du temps de travail), réglable de 1 à 10 ans.
  serviceYears: 5,
});
// Traces de pointage du journal, effacées avec les pointages qu’elles décrivent.
const serviceActions = ['service-start', 'service-pause', 'service-resume', 'service-finish'];
const refusalReasons = ['manuel', 'verification', 'obligation'];
const reasons = ['litige', 'obligation', 'suivi', 'correction'];
const resources = {
  customer: 'customers',
  site: 'clients',
  photos: 'photos',
  report: 'jobs',
  invoice: 'factures',
  contract: 'contracts',
};
const localDay = (date = new Date()) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
const maxDate = (...dates) => dates.filter(Boolean).sort().at(-1);
function plus(day, months = 0, days = 0) {
  const d = new Date(day + 'T00:00:00Z');
  const n = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
  d.setUTCDate(Math.min(n, d.getUTCDate()) + days);
  return d.toISOString().slice(0, 10);
}
function deadline(day, yearEndMonth, years) {
  const endYear = Number(day.slice(0, 4)) + (Number(day.slice(5, 7)) > yearEndMonth ? 1 : 0);
  return new Date(Date.UTC(endYear + years, yearEndMonth, 1)).toISOString().slice(0, 10);
}
function closed(job) {
  const stamp = job.snapshot?.closedAt;
  const recorded = stamp && Number.isFinite(Date.parse(stamp)) ? localDay(new Date(stamp)) : '';
  return maxDate(job.date, recorded);
}
function validate(policy) {
  return {
    clientMonths: v.number(policy.clientMonths, 1, 600, 'Durée client'),
    photoMonths: v.number(policy.photoMonths, 1, 600, 'Durée des photos'),
    reportYears: v.number(policy.reportYears, 10, 100, 'Durée des rapports (10 ans minimum)'),
    yearEndMonth: v.number(policy.yearEndMonth ?? 12, 1, 12, 'Mois de clôture'),
    automatic: v.bool(policy.automatic),
    serviceYears: v.number(
      policy.serviceYears ?? defaults.serviceYears,
      1,
      10,
      'Durée des pointages (1 à 10 ans)',
    ),
  };
}
const key = (type, id) => type + '/' + id;
function conservation({
  database: s,
  security,
  signedIn,
  reports,
  clock = () => new Date(),
  schedule = true,
}) {
  const { db } = s;
  const read = (name, otherwise) => JSON.parse(s.setting('retention.' + name) || 'null') ?? otherwise;
  const write = (name, value) => s.set('retention.' + name, JSON.stringify(value));
  const today = () => localDay(clock());
  // Figer la décision avant le premier passage quotidien. Une base sans marqueur est ancienne.
  const manual = { ...defaults, automatic: false };
  s.atomic(() => {
    const fresh = s.setting('retention.new') === '1' && !s.setting('retention.origin');
    const day = today();
    if (!s.setting('retention.origin')) write('origin', day);
    if (!s.setting('retention.policy')) {
      write('policy', fresh ? defaults : manual);
      if (fresh) write('notBefore', plus(day, 0, 30));
    }
    if (s.setting('retention.new')) db.exec("DELETE FROM settings WHERE key='retention.new'");
  });
  const origin = read('origin');
  const policy = () => {
    const rules = read('policy', manual);
    // Une politique enregistrée avant le réglage des pointages reçoit la durée par défaut.
    return rules.serviceYears ? rules : { ...rules, serviceYears: defaults.serviceYears };
  };
  const exists = (name) =>
    !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  // Échéance des pointages : jour de départ antérieur à cette date.
  const hoursLimit = (now, rules = policy()) => plus(now, -12 * rules.serviceYears);
  const needsDecision = (rules) => !rules.automatic && read('refused', false) !== true;
  const automaticActor = { id: 'system' };
  let timer, vacuumTimer;
  db.exec('PRAGMA secure_delete=ON');
  function plan(now = today()) {
    const rules = policy();
    const before = rules.automatic ? read('notBefore', '') : '';
    const holds = read('holds', {});
    const horizon = plus(now, 0, 30);
    const entries = [];
    const sites = new Map(
      s.list('clients').map((c) => [c.id, { site: c, last: c.createdOn, blocked: false }]),
    );
    const owners = new Set();
    const links = new Map();
    const busy = new Set();
    const add = (type, id, label, date, minDay = '', blocked = false) => {
      const held = holds[key(type, id)];
      const heldUntil = held?.until > now ? held.until : '';
      const day = maxDate(date, before, heldUntil);
      const entry = {
        type,
        id,
        label,
        day,
        minDay,
        heldUntil,
        reason: heldUntil ? held.reason : '',
        canRenew: !!heldUntil && heldUntil <= horizon,
        canEraseNow: !blocked && !heldUntil && (!minDay || minDay <= now),
        blocked,
      };
      if (day <= horizon || heldUntil) entries.push(entry);
      return entry;
    };
    const documents = (type, id, label, date, minimum, blocked = false) => {
      const minDay = maxDate(deadline(date, rules.yearEndMonth, 10), minimum);
      return add(
        type,
        id,
        label,
        maxDate(minDay, deadline(date, rules.yearEndMonth, rules.reportYears)),
        minDay,
        blocked,
      );
    };
    for (const job of s.list('jobs')) {
      const site = sites.get(job.clientId);
      if (!site) continue;
      if (job.status !== 'done') {
        site.blocked = true;
        if (job.contractId) busy.add(job.contractId);
        continue;
      }
      const date = closed(job);
      site.last = maxDate(site.last, date);
      const label = [job.snapshot?.client.name || site.site.name, job.type, job.date].join(' · ');
      const sending = !!reports?.busy?.(job.id);
      if (sending) site.blocked = true;
      const pictures = job.lines.some((l) => l.photos.length);
      const term = deadline(date, rules.yearEndMonth, rules.reportYears);
      const photos =
        pictures &&
        add('photos', job.id, label, [plus(date, rules.photoMonths), term].sort()[0], '', sending);
      const record = documents(
        'report',
        job.id,
        label,
        date,
        photos?.heldUntil,
        sending || !!photos?.heldUntil,
      );
      if (job.contractId) {
        links.set(job.contractId, maxDate(links.get(job.contractId), record.day));
        if (sending || record.heldUntil || photos?.heldUntil) busy.add(job.contractId);
      }
    }
    if (require('./facturation').available(s)) {
      // Tous les avoirs, y compris les corrections partielles, suivent la facture d’origine.
      for (const row of db
        .prepare(
          `SELECT b.id,b.number,b.day,a.day AS creditDay,
 (SELECT MAX(p.day) FROM billing_payments p WHERE p.billId=b.id) AS paidOn
 FROM billing_docs b LEFT JOIN (
 SELECT COALESCE(original,json_extract(data,'$.original')) AS parent,MAX(day) AS day FROM billing_docs GROUP BY parent
 ) a ON a.parent=b.id
 WHERE b.original IS NULL AND json_extract(b.data,'$.original') IS NULL`,
        )
        .all()) {
        documents('invoice', row.id, row.number, maxDate(row.day, row.creditDay, row.paidOn));
      }
    }
    for (const c of s.list('contracts')) {
      const site = sites.get(c.clientId);
      if (!site) continue;
      site.last = maxDate(site.last, c.end, c.paidOn);
      if (c.end >= now) {
        site.blocked = true;
        continue;
      }
      const bill = documents(
        'contract',
        c.id,
        c.number,
        maxDate(c.end, c.paidOn),
        links.get(c.id),
        busy.has(c.id),
      );
      bill.linkedReports = links.has(c.id);
    }
    for (const e of s.list('equipment')) {
      const site = sites.get(e.clientId);
      if (site) site.last = maxDate(site.last, e.installed, e.battery, e.accumulator);
    }
    for (const { site, last, blocked } of sites.values()) {
      if (site.archivedOn) continue;
      owners.add(site.customerId);
      if (!blocked)
        add('site', site.id, site.name, plus(maxDate(last, site.lastActivity) || origin, rules.clientMonths));
    }
    for (const c of s.list('customers'))
      if (!owners.has(c.id)) add('customer', c.id, c.name, plus(c.createdOn || origin, rules.clientMonths));
    return {
      today: now,
      policy: rules,
      hours: { years: rules.serviceYears, before: hoursLimit(now, rules) },
      needsDecision: needsDecision(rules),
      due: entries.sort((a, b) => a.day.localeCompare(b.day) || a.type.localeCompare(b.type)),
    };
  }
  function update(actor, body) {
    const previous = policy();
    const rules = validate({ automatic: previous.automatic, serviceYears: previous.serviceYears, ...body });
    if (JSON.stringify(rules) !== JSON.stringify(previous)) {
      write('policy', rules);
      write('notBefore', rules.automatic ? plus(today(), 0, 30) : '');
      const changed = rules.automatic !== previous.automatic;
      if (changed) write('refused', false);
      const event = changed
        ? rules.automatic
          ? 'retention-enabled'
          : 'retention-disabled'
        : 'retention-settings';
      security.log(actor, event, 'retention', 'policy');
    }
  }
  function decide(actor, operation, body) {
    const rules = policy();
    ensure(needsDecision(rules), 409, 'Une décision a déjà été enregistrée. Actualisez la page.');
    if (operation === 'activate') return update(actor, { ...rules, automatic: true });
    const reason = v.choice(body.reason, refusalReasons, 'Motif de refus');
    // Le motif reste dans le journal uniquement, soumis à sa propre durée de conservation.
    write('refused', true);
    security.log(actor, 'retention-refuse-' + reason, 'retention', 'policy');
  }
  function match(body) {
    const id = v.identifier(body.id);
    const entry = plan().due.find((r) => r.type === body.type && r.id === id);
    ensure(entry, 409, 'Échéance modifiée ou indisponible. Actualisez la page.');
    return entry;
  }
  function keep(actor, body) {
    const item = match(body);
    const reason = v.choice(body.reason, reasons, 'Motif de conservation');
    ensure(!item.heldUntil || item.canRenew, 409, 'Conservation déjà prolongée.');
    const holds = read('holds', {});
    holds[key(item.type, item.id)] = { until: plus(maxDate(item.day, today()), 12), reason };
    write('holds', holds);
    security.log(actor, 'keep-' + reason, resources[item.type], item.id);
  }
  function protectActivity(clientId, day) {
    const c = s.get('clients', clientId);
    if (c && !c.archivedOn && (!c.lastActivity || day > c.lastActivity))
      s.update('clients', clientId, { ...c, lastActivity: day });
  }
  function photos(job, day, pending) {
    const rows = db.prepare('SELECT id,length(jpeg) AS size FROM photos WHERE jobId=?').all(job.id);
    for (const row of rows) if (!row.size) pending.push(row.id);
    db.prepare('DELETE FROM photos WHERE jobId=?').run(job.id);
    for (const line of job.lines) {
      if (!line.photos.length) continue;
      line.removedPhotos = { count: line.photos.length, day };
      line.photos = [];
    }
  }
  function cleanSite(id) {
    const c = s.get('clients', id);
    if (!c?.archivedOn) return;
    db.prepare(
      'DELETE FROM equipment WHERE clientId=? AND NOT EXISTS(SELECT 1 FROM photos p WHERE p.equipmentId=equipment.id)',
    ).run(id);
    if (
      !db
        .prepare(
          'SELECT 1 FROM jobs WHERE clientId=? UNION ALL SELECT 1 FROM contracts WHERE clientId=? LIMIT 1',
        )
        .get(id, id)
    )
      s.remove('clients', id);
  }
  function archiveSite(id, day, actor) {
    require('./periode').removeRule(s, 'clients', id);
    const c = s.get('clients', id);
    const customer = s.get('customers', c.customerId);
    for (const job of s.where('SELECT * FROM jobs WHERE clientId=?', id)) {
      ensure(
        job.status === 'done' && !reports?.busy?.(job.id),
        409,
        'Intervention ouverte ou envoi en cours.',
      );
      // Conserver les lignes figées du rapport et la signature, retirer les consignes et le destinataire.
      for (const item of job.snapshot?.equipment || []) {
        delete item.sim;
        delete item.sim2;
      }
      s.update('jobs', job.id, { ...job, notes: '', archivedOn: day });
      db.prepare(
        "UPDATE receipts SET recipient='', delivery=CASE WHEN delivery='queued' THEN 'manual' ELSE delivery END WHERE id=?",
      ).run(job.id);
    }
    for (const contract of s.where('SELECT * FROM contracts WHERE clientId=?', id)) {
      const { number, start, end, amount, paid, paidOn, clientId } = contract;
      s.update('contracts', contract.id, {
        number,
        start,
        end,
        amount,
        paid,
        paidOn,
        clientId,
        archivedOn: day,
        billingName: contract.billingName || customer?.name || c.name,
      });
    }
    for (const e of s.where('SELECT * FROM equipment WHERE clientId=?', id))
      s.update('equipment', e.id, { clientId: id, archivedOn: day });
    s.update('clients', id, { archivedOn: day });
    cleanSite(id);
    if (
      customer &&
      !db.prepare('SELECT 1 FROM clients WHERE customerId=? LIMIT 1').get(customer.id) &&
      !(read('holds', {})[key('customer', customer.id)]?.until > day)
    ) {
      s.remove('customers', customer.id);
      security.log(actor, 'erase', 'customers', customer.id);
    }
  }
  function erase(items, actor, day) {
    const order = ['photos', 'report', 'invoice', 'contract', 'site', 'customer'];
    const holds = read('holds', {}),
      pending = read('pending', []);
    let count = 0;
    for (const item of items.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))) {
      const { id, type } = item;
      if (type === 'photos' || type === 'report') {
        const job = s.get('jobs', id);
        photos(job, day, pending);
        if (type === 'photos') s.update('jobs', id, job);
        else {
          protectActivity(job.clientId, closed(job));
          s.remove('jobs', id);
          delete holds[key('photos', id)];
        }
        cleanSite(job.clientId);
      } else if (type === 'invoice') {
        db.prepare(
          "DELETE FROM billing_docs WHERE COALESCE(original,json_extract(data,'$.original'))=? OR id=?",
        ).run(id, id);
      } else if (type === 'contract') {
        if (db.prepare('SELECT 1 FROM jobs WHERE contractId=?').get(id)) continue;
        const c = s.get('contracts', id);
        protectActivity(c.clientId, maxDate(c.end, c.paidOn));
        s.remove('contracts', id);
        cleanSite(c.clientId);
      } else if (type === 'site') archiveSite(id, day, actor);
      else s.remove('customers', id);
      security.log(actor, 'erase', resources[type], id);
      delete holds[key(type, id)];
      count++;
    }
    if (count) {
      write('holds', holds);
      write('pending', pending);
      write('vacuum', true);
    }
    return count;
  }
  // Les références de fichiers à retirer sont validées dans la même transaction
  // que la suppression. Après un arrêt brutal, la reprise est idempotente.
  function finish() {
    const pending = read('pending', []);
    if (pending.length) {
      const failed = pending.filter((id) => {
        try {
          vault.eraseDetached(db, id);
          return false;
        } catch {
          return true;
        }
      });
      write('pending', failed);
      if (failed.length) console.warn('Conservation : des fichiers sont en attente de retrait.');
    }
    if (read('vacuum', false) && !vacuumTimer) {
      vacuumTimer = setTimeout(() => {
        vacuumTimer = null;
        try {
          db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
          write('vacuum', false);
        } catch {
          console.warn('Compactage reporté au prochain passage.');
        }
      }, 1000);
      vacuumTimer.unref();
    }
  }
  // Les pointages et leurs traces de journal suivent leur propre durée, y compris en mode
  // manuel : ils ne relèvent pas de la décision sur les documents de l’entreprise.
  function trimHours(day) {
    if (!exists('service_hours')) return 0;
    const limit = hoursLimit(day);
    const { changes } = db.prepare('DELETE FROM service_hours WHERE day < ?').run(limit);
    if (exists('audit_log'))
      db.prepare(
        `DELETE FROM audit_log WHERE at < ? AND resource='users' AND action IN (${serviceActions.map(() => '?').join(',')})`,
      ).run(new Date(limit + 'T00:00:00').getTime(), ...serviceActions);
    if (changes) {
      write('vacuum', true);
      security.log(automaticActor, 'erase-pointages', 'retention', 'policy');
    }
    return changes;
  }
  function run() {
    const day = today();
    if (!s.suite) return processDue(day);
    const report = (ok, count) =>
      require('./gouvernance').registerPurge(s, day, { ok, count, at: clock().getTime() });
    try {
      const count = processDue(day);
      report(!read('pending', []).length, count);
      return count;
    } catch (error) {
      try {
        report(false, 0);
      } catch {
        /* Le stockage peut être indisponible. */
      }
      throw error;
    }
  }
  function processDue(day) {
    const count = s.atomic(() => {
      trimHours(day);
      const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
      if (table.get('extension_records')) {
        if (s.suite && table.get('mobile_tickets'))
          db.prepare('DELETE FROM mobile_tickets WHERE issued<=?').run(clock().getTime() - 30 * 86400000);
        require('./gouvernance').keepOpen(s, day);
        const expired = db
          .prepare(
            "DELETE FROM extension_records WHERE expires<=? OR (domain='liaison' AND kind='signal' AND json_extract(data,'$.at')<=?) OR (domain='simplicite' AND kind='demande' AND json_extract(data,'$.until')<=?)",
          )
          .run(day, clock().getTime() - 86400000, clock().getTime() - 86400000).changes;
        const staff = require('./retrait').trimStaff(s, day);
        const contacts = require('./portail').purge(s, clock().getTime());
        if (expired || staff || contacts) {
          write('vacuum', true);
          security.log(automaticActor, 'purge-dossiers', 'retention', 'policy');
        }
      }
      if (
        table.get('gestion_docs') &&
        db.prepare("SELECT 1 FROM gestion_docs WHERE json_extract(data,'$.commercial')=1 LIMIT 1").get()
      )
        require('./commerce').purge(s, day);

      if (!policy().automatic || read('last') === day) return 0;
      const items = plan(day).due.filter((e) => e.day <= day && e.canEraseNow);
      const n = erase(items, automaticActor, day);
      write('last', day);
      return n;
    });
    finish();
    return count;
  }
  function tick() {
    try {
      run();
    } catch {
      console.warn('Vérifier le traitement quotidien de conservation.');
    }
    const now = clock(),
      next = new Date(now);
    next.setHours(3, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    timer = setTimeout(tick, Math.min(2147483647, next - now));
    timer.unref();
  }
  function execute(actor, operation, body) {
    ensure(actor.role === 'admin', 403, 'Accès réservé au responsable.');
    s.atomic(() => {
      if (operation === 'policy') return update(actor, body);
      if (operation === 'activate' || operation === 'refuse') return decide(actor, operation, body);
      if (operation === 'keep') return keep(actor, body);
      ensure(operation === 'erase', 404, 'Commande inconnue.');
      const item = match(body);
      ensure(
        item.day === body.day && item.canEraseNow,
        409,
        'Échéance modifiée ou conservation encore obligatoire.',
      );
      if (item.type === 'contract')
        ensure(
          !db.prepare('SELECT 1 FROM jobs WHERE contractId=?').get(item.id),
          409,
          'Conservez ce contrat jusqu’à l’effacement des rapports associés.',
        );
      erase([item], actor, today());
    });
    finish();
  }
  async function route(req, res, path) {
    const actor = signedIn(req);
    ensure(actor.role === 'admin', 403, 'Accès réservé au responsable.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const data = await readJson(req);
    ensure(signedIn(req).id === actor.id, 403, 'Session modifiée.');
    execute(actor, path.slice('/api/retention/'.length), data);
    json(res, { ok: true });
  }
  function stop() {
    clearTimeout(timer);
    clearTimeout(vacuumTimer);
  }
  if (schedule) tick();
  return { plan, execute, run, route, stop };
}
module.exports = { conservation, deadline, plus, defaults, localDay };
