// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { ensure, identifier, object, text, number, choice } = require('./validation');
const { readJson, json } = require('./http');
const { createPdf, address } = require('./rapports');
const { today, mutate } = require('./business');
const { available } = require('./periode');
const { decode } = require('./photos');
const { currentOwner } = require('./sites');
const dayMs = 86400000;
const invalid = 'Ce lien est invalide, révoqué ou expiré. Demandez un nouvel accès à votre installateur.';
const changed = 'Cette fiche a changé. Actualisez la page.';
const unavailable = 'Ce créneau n’est plus disponible. Demandez un autre horaire.';
const clients = require('./portail');
const relation = require('./relation');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const schema = `
 CREATE TABLE IF NOT EXISTS espace_links(
  id TEXT PRIMARY KEY, clientId TEXT UNIQUE NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  proof TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, created INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS espace_requests(
  id TEXT PRIMARY KEY, clientId TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  subject TEXT NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL, response TEXT NOT NULL,
  at INTEGER NOT NULL, updated INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS espace_site ON espace_requests(clientId,at);
 CREATE TABLE IF NOT EXISTS espace_photos(
  id TEXT PRIMARY KEY, requestId TEXT NOT NULL REFERENCES espace_requests(id) ON DELETE CASCADE, jpeg BLOB NOT NULL
 );
 CREATE INDEX IF NOT EXISTS espace_photos_demande ON espace_photos(requestId);
 CREATE TABLE IF NOT EXISTS espace_visits(
  id TEXT PRIMARY KEY, clientId TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  jobId TEXT UNIQUE NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, version INTEGER NOT NULL, status TEXT NOT NULL,
  date TEXT NOT NULL, time TEXT NOT NULL, at INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS espace_rdv ON espace_visits(clientId);
 CREATE TRIGGER IF NOT EXISTS espace_site_archive AFTER UPDATE OF data ON clients
 WHEN coalesce(json_extract(NEW.data,'$.archivedOn'),'')<>'' OR json_extract(NEW.data,'$.customerId') IS NOT json_extract(OLD.data,'$.customerId')
 BEGIN
 DELETE FROM espace_links WHERE clientId=NEW.id;
 DELETE FROM espace_visits WHERE clientId=NEW.id;
 DELETE FROM espace_requests WHERE clientId=NEW.id;
 END;
 CREATE TRIGGER IF NOT EXISTS espace_contact AFTER UPDATE OF data ON clients
 WHEN json_extract(NEW.data,'$.email') IS NOT json_extract(OLD.data,'$.email')
 BEGIN DELETE FROM espace_links WHERE clientId=NEW.id; END;
 CREATE TRIGGER IF NOT EXISTS espace_mobile AFTER UPDATE OF data ON clients
 WHEN json_extract(NEW.data,'$.phone') IS NOT json_extract(OLD.data,'$.phone')
 BEGIN DELETE FROM espace_links WHERE clientId=NEW.id; END;
 CREATE TRIGGER IF NOT EXISTS espace_compte AFTER UPDATE OF data ON customers
 WHEN coalesce(json_extract(NEW.data,'$.archivedOn'),'')<>'' OR json_extract(NEW.data,'$.email') IS NOT json_extract(OLD.data,'$.email')
 BEGIN DELETE FROM espace_links WHERE clientId IN (SELECT id FROM clients WHERE json_extract(data,'$.customerId')=NEW.id); END;
 CREATE TRIGGER IF NOT EXISTS espace_rdv_modifie AFTER UPDATE OF data ON jobs
 WHEN NEW.day IS NOT OLD.day OR NEW.userId IS NOT OLD.userId OR NEW.clientId IS NOT OLD.clientId
 OR json_extract(NEW.data,'$.time') IS NOT json_extract(OLD.data,'$.time')
 OR json_extract(NEW.data,'$.duration') IS NOT json_extract(OLD.data,'$.duration')
 OR json_extract(NEW.data,'$.type') IS NOT json_extract(OLD.data,'$.type')
 OR json_extract(NEW.data,'$.status')<>'planned' OR coalesce(json_extract(NEW.data,'$.archivedOn'),'')<>''
 BEGIN DELETE FROM espace_visits WHERE jobId=NEW.id; END;
 `;
const clean = (value) =>
  String(value || '')
    .split('\n')
    .filter((line) => !/\b(?:sim|iccid)\b/i.test(line))
    .join('\n')
    .replace(/(?:\d[ -]?){10,}/g, '[masqué]');
// Construire le document à partir des seuls champs destinés au client.
function clientReport(job) {
  const snap = job.snapshot;
  const source = snap.client;
  return {
    id: job.id,
    type: job.type,
    date: job.date,
    time: job.time,
    duration: job.duration,
    contractId: !!job.contractId,
    summary: clean(job.summary),
    next: job.next,
    snapshot: {
      company: snap.company,
      ...(snap.brand ? { brand: snap.brand } : {}),
      user: { name: 'Équipe technique' },
      client: { name: source.name, address: source.address, zip: source.zip, city: source.city },
      contractNumber: snap.contractNumber,
      customerName: snap.customerName,
      equipment: (snap.equipment || []).map((e) => ({
        id: e.id,
        name: clean(e.name),
        brand: clean(e.brand),
        model: clean(e.model),
      })),
    },
    lines: (job.lines || []).map((line) => ({
      equipmentId: line.equipmentId,
      action: clean(line.action),
      checks: (line.checks || []).map((t) => ({
        label: clean(t.label),
        state: t.state,
        note: clean(t.note),
        resolved: t.resolved,
      })),
      photos: [],
      battery: !!line.battery,
      changes: (line.changes || []).map(({ kind, ref, qty }) => ({ kind, ref: clean(ref), qty })),
      ...(line.replacement ? { replacement: { description: clean(line.replacement.description) } } : {}),
    })),
  };
}
function future(j) {
  const d = new Date();
  const now = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return (
    j.status === 'planned' &&
    j.userId &&
    !j.archivedOn &&
    (j.date > today() || (j.date === today() && j.time > now))
  );
}
function slots(s, j) {
  const contract = j.contractId && s.get('contracts', j.contractId);
  if (j.contractId && (!contract || contract.archivedOn || contract.clientId !== j.clientId)) return [];
  const result = [];
  const ref = Date.parse(j.date + 'T12:00:00Z');
  const max = Date.parse(today() + 'T12:00:00Z');
  const explicit = s.setting('contraintes.v1.worker.' + j.userId);
  for (let i = 0; i < 15 && result.length < 9; i++) {
    const stamp = ref + i * dayMs;
    if (stamp <= max) continue;
    const date = new Date(stamp).toISOString().slice(0, 10);
    if (contract && (date < contract.start || date > contract.end)) continue;
    if (!explicit && [0, 6].includes(new Date(stamp).getUTCDay())) continue;
    const fixes = s
      .where(
        'SELECT * FROM jobs WHERE clientId=? AND id<>? AND day=? AND userId IS NOT NULL',
        j.clientId,
        j.id,
        date,
      )
      .filter((row) => !row.archivedOn);
    for (const hour of [9, 11, 14, 16]) {
      const time = String(hour).padStart(2, '0') + ':00';
      if (hour * 60 + j.duration > 17 * 60 + 30 || (!explicit && hour < 12 && hour * 60 + j.duration > 720))
        continue;
      if (j.date === date && j.time === time) continue;
      const start = hour * 60;
      if (
        fixes.some((row) => {
          const at = +row.time.slice(0, 2) * 60 + +row.time.slice(3);
          return at < start + j.duration && at + row.duration > start;
        })
      )
        continue;
      const change = { ...j, date, time };
      if (available(s, change) && require('./periode').fitsDay(s, change)) result.push({ date, time });
      if (result.length >= 9) break;
    }
  }
  return result;
}
function support(s, site, actor, b, security, now) {
  const { db } = s;
  const recent = db
    .prepare('SELECT count(*) n FROM espace_requests WHERE clientId=? AND at>?')
    .get(site.id, now - dayMs).n;
  ensure(recent < 5, 429, 'Cinq demandes par site et par jour au maximum. Contactez votre installateur.');
  const open = db
    .prepare("SELECT count(*) n FROM espace_requests WHERE clientId=? AND status<>'closed'")
    .get(site.id).n;
  ensure(open < 12, 429, 'Trop de demandes en cours. Contactez votre installateur.');
  const subject = text(b.subject, 'Objet', 120, true),
    detail = text(b.detail, 'Description', 3000, true);
  const id = randomUUID(),
    photos = b.photos || [];
  ensure(Array.isArray(photos) && photos.length <= 3, 400, 'Trois photos au maximum.');
  db.prepare(
    "INSERT INTO espace_requests(id,clientId,subject,detail,status,response,at,updated) VALUES(?,?,?,?,'new','',?,?)",
  ).run(id, site.id, subject, detail, now, now);
  for (const jpeg of photos) {
    const photo = decode(jpeg);
    ensure(photo.length <= 1024 * 1024, 413, 'Limitez chaque photo à 1 Mio.');
    db.prepare('INSERT INTO espace_photos(id,requestId,jpeg) VALUES(?,?,?)').run(randomUUID(), id, photo);
  }
  security.log(actor, 'espace-sav', 'espace', id);
  return { id };
}
// Les transferts de site antérieurs au marqueur formerOwner (déclencheur
// site_owner_history) n’ont rien marqué : l’espace du nouveau client montrerait
// les rapports et contrats de l’ancien. Rattrapage unique, déduit du nom du client
// figé dans chaque rapport clôturé. Dans le doute (client simplement renommé),
// l’historique est masqué plutôt qu’exposé ; le responsable le garde.
const caught = 'migration.anciens_titulaires';
const plain = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
function formerOwners(s, security) {
  if (s.setting(caught)) return;
  const { db } = s;
  const job = db.prepare(
    "UPDATE jobs SET data=json_set(data,'$.formerOwner',json('true')),version=version+1 WHERE id=?",
  );
  const contract = db.prepare(
    "UPDATE contracts SET data=json_set(data,'$.formerOwner',json('true'),'$.billingName',coalesce(json_extract(data,'$.billingName'),?)),version=version+1 WHERE id=?",
  );
  for (const site of s.where('SELECT * FROM clients')) {
    const owner = plain(s.get('customers', site.customerId)?.name);
    if (!owner) continue;
    const done = s
      .where("SELECT * FROM jobs WHERE clientId=? AND json_extract(data,'$.status')='done'", site.id)
      .filter(currentOwner);
    const foreign = done.filter(
      (j) => plain(j.snapshot?.customerName) && plain(j.snapshot.customerName) !== owner,
    );
    if (!foreign.length) continue;
    // Tout rapport antérieur au dernier rapport d’un autre client date d’avant le transfert.
    const last = foreign.reduce((a, j) => (j.date > a.date ? j : a));
    for (const j of done) if (foreign.includes(j) || j.date < last.date) job.run(j.id);
    // Contrats terminés commencés avant le transfert : pièces de l’ancien client.
    // Un contrat encore en cours reste utilisable en interne ; l’espace client le masque.
    for (const c of s.where('SELECT * FROM contracts WHERE clientId=?', site.id).filter(currentOwner)) {
      if (c.start > last.date || c.end >= today()) continue;
      const named = foreign.find((j) => j.contractId === c.id) || last;
      contract.run(named.snapshot.customerName, c.id);
    }
    security?.log({ id: 'migration' }, 'espace-rattrapage', 'clients', site.id);
  }
  s.set(caught, '1');
}
function service({
  database: s,
  signedIn,
  security,
  demo,
  mail,
  publicOrigin,
  portail,
  management,
  sms,
  clock = Date.now,
}) {
  const { db } = s;
  db.exec(schema);
  s.atomic(() => formerOwners(s, security));
  const docs = () => management || require('./gestion');
  const enabled = !!(!demo && mail && publicOrigin?.protocol === 'https:');
  const customer = (site) => s.get('customers', site.customerId);
  const recipient = (site) => site.email || customer(site)?.email || '';
  const bySite = (id) => {
    const site = s.get('clients', identifier(id));
    ensure(site && !site.archivedOn && !customer(site)?.archivedOn, 404, 'Site introuvable.');
    return site;
  };
  const log = (actor, action, resource, id) => security.log(actor, action, resource, id);
  const manager = (req) => {
    const user = signedIn(req);
    ensure(user?.role === 'admin', 403, 'Accès réservé au responsable.');
    return user;
  };
  const linkFor = (id) =>
    db.prepare('SELECT id,created,expires FROM espace_links WHERE clientId=? AND expires>?').get(id, clock());
  const access = (req) => {
    if (portail && req.headers.authorization?.startsWith('Client ')) return portail.access(req);
    const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '');
    const link =
      bearer &&
      db
        .prepare('SELECT id,clientId,expires FROM espace_links WHERE proof=? AND expires>?')
        .get(digest(bearer[1]), clock());
    ensure(link, 403, invalid);
    if (portail)
      ensure(!require('./dossiers').records(s, 'portail').list('droit', link.clientId).length, 403, invalid);
    const site = s.get('clients', link.clientId);
    ensure(site && !site.archivedOn && !customer(site)?.archivedOn, 403, invalid);
    return { site, link, actor: { id: 'espace-' + link.id } };
  };
  const own = (site, id) => {
    const j = s.get('jobs', identifier(id));
    ensure(currentOwner(j) && j.clientId === site.id, 404, 'Intervention introuvable.');
    return j;
  };
  const visit = (site, b) => {
    const job = own(site, b.id);
    ensure(future(job) && job.version === b.version, 409, changed);
    return job;
  };
  function current(site, j) {
    return (
      db
        .prepare('SELECT status,at,date,time FROM espace_visits WHERE jobId=? AND clientId=?')
        .get(j.id, site.id) || null
    );
  }
  function put(j, status, date, time) {
    db.prepare(
      'INSERT OR REPLACE INTO espace_visits(id,clientId,jobId,version,status,date,time,at) VALUES(?,?,?,?,?,?,?,?)',
    ).run(randomUUID(), j.clientId, j.id, j.version, status, date, time, clock());
  }
  function tickets(site, admin) {
    const rows = db
      .prepare(
        'SELECT id,subject,detail,status,response,at,updated FROM espace_requests WHERE clientId=? ORDER BY at DESC',
      )
      .all(site.id);
    return rows.map((item) => {
      const ids = db
        .prepare('SELECT id FROM espace_photos WHERE requestId=?')
        .all(item.id)
        .map((a) => a.id);
      return {
        ...item,
        ...(s.suite ? { messages: clients.thread(s, site.id, item.id, admin) } : {}),
        photos: ids.length,
        ...(admin ? { images: ids } : {}),
      };
    });
  }
  // Date de la dernière intervention d’un ancien titulaire : un contrat commencé
  // avant appartient à l’ancien client, même s’il court encore.
  const previousOwner = (site) =>
    db
      .prepare(
        "SELECT max(day) day FROM jobs WHERE clientId=? AND json_extract(data,'$.formerOwner') IS NOT NULL",
      )
      .get(site.id).day;
  const history = (site) => {
    const transfer = previousOwner(site);
    return s
      .where('SELECT * FROM jobs WHERE clientId=? ORDER BY day DESC', site.id)
      .filter((j) => currentOwner(j) && !(transfer && j.status === 'done' && j.date < transfer));
  };
  function appointments(site, list) {
    return list
      .filter(future)
      .map((j) => ({
        id: j.id,
        version: j.version,
        date: j.date,
        time: j.time,
        duration: j.duration,
        type: j.type,
        answer: current(site, j),
      }))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }
  function documents(site) {
    return docs()
      .published(s, site.id)
      .map(({ id, kind, number, date, amount, description, accepted }) => {
        const row = { id, kind, number, date, amount, description, accepted };
        return { ...row, stamp: digest(JSON.stringify(row)) };
      });
  }
  function view(context) {
    const { site, link } = context;
    const list = history(site);
    const transfer = previousOwner(site);
    const brand = require('./marque').snapshot(s);
    const logo = require('./marque').logo(db, brand);
    const data = {
      company: s.setting('company'),
      ...(s.extensions ? { welcome: require('./liaison').appearance(s) } : {}),
      ...(brand ? { color: brand.color, logo: logo?.toString('base64') } : {}),
      site: { name: site.name, address: site.address, zip: site.zip, city: site.city },
      expires: link.expires,
      sms: sms?.preferences(site),
      visits: appointments(site, list),
      tickets: tickets(site, false),
      reports: list
        .filter((j) => j.status === 'done' && j.snapshot?.client)
        .map((j) => ({
          id: j.id,
          type: j.type,
          date: j.date,
          time: j.time,
          summary: clean(j.summary),
          next: j.next,
        })),
      contracts: s
        .where('SELECT * FROM contracts WHERE clientId=?', site.id)
        .filter((c) => currentOwner(c) && !(transfer && c.start <= transfer))
        .map(({ number, start, end, amount, paid, visits, hourlyRate }) => ({
          number,
          start,
          end,
          amount,
          paid,
          visits,
          hourlyRate,
        })),
      documents: documents(site),
      invoices: require('./facturation').published(s, site),
    };
    if (s.suite) data.receipts = require('./chantiers').published(s, site, list);
    return s.suite ? relation.decorate(s, clients.cleanView(s, context, data), context.assistance) : data;
  }
  function prune() {
    db.prepare('DELETE FROM espace_links WHERE expires<=?').run(clock());
    db.prepare('DELETE FROM espace_requests WHERE updated<=?').run(clock() - 180 * dayMs);
    db.prepare('DELETE FROM espace_visits WHERE jobId IN (SELECT id FROM jobs WHERE day<?)').run(today());
  }
  s.atomic(prune);
  function customerAction(context, path, b) {
    const { site, actor } = context;
    if (path === 'leave' && context.leave) {
      context.leave();
      return { ok: true };
    }
    if (path === 'view') return view(context);
    if (s.suite) {
      const response = clients.customer(s, context, path, b, security, clock(), support);
      if (response) return response;
    }
    if (path === 'sms' && sms) {
      // Le détenteur du lien n’est pas forcément le titulaire du mobile : seul le
      // responsable enregistre un accord, avec son origine (écrit ou appel enregistré).
      // Le retrait, lui, reste possible ici à tout moment.
      ensure(
        b.consent === false,
        403,
        'L’accord SMS est enregistré par votre installateur. Vous pouvez seulement le retirer ici.',
      );
      return sms.portal(site, actor, b);
    }
    if (path === 'devis') return support(s, site, actor, relation.quote(s, b), security, clock());
    if (path === 'sav') return support(s, site, actor, b, security, clock());
    if (path === 'accept') {
      const item = documents(site).find((row) => row.id === b.id);
      ensure(item && ['devis', 'renouvellement'].includes(item.kind), 404, 'Proposition introuvable.');
      ensure(
        b.consent === true && !item.accepted && item.stamp === b.stamp,
        409,
        'Vérifiez la proposition avant de confirmer votre accord.',
      );
      docs().accept(s, site.id, item.id);
      log(actor, 'espace-acceptation', 'gestion', item.id);
      return { ok: true };
    }
    ensure(['slots', 'confirm', 'change'].includes(path), 404, 'Commande inconnue.');
    const j = visit(site, b);
    if (s.suite && path === 'slots')
      return { slots: clients.reserve(s, j, null, slots, clock()), temporary: true };
    if (s.suite && path === 'change') {
      const until = clients.reserve(s, j, b, slots, clock());
      put(j, 'pending', b.date, b.time);
      log(actor, 'espace-rdv', 'jobs', j.id);
      return { ok: true, until };
    }
    if (path === 'confirm' && relation.active(s)) {
      // Un autre interlocuteur a pu demander un déplacement depuis l’affichage.
      const last = current(site, j);
      if (['approved', 'confirmed'].includes(last?.status)) return { ok: true };
      if (last?.status === 'pending') ensure(b.pendingAt === last.at, 409, changed);
      else ensure(b.pendingAt === undefined, 409, changed);
    }
    if (s.suite && path === 'confirm') clients.option(s, j, clock());
    if (path === 'slots') return { slots: slots(s, j) };
    if (path === 'confirm') put(j, 'confirmed', j.date, j.time);
    else {
      ensure(
        slots(s, j).some((o) => o.date === b.date && o.time === b.time),
        409,
        unavailable,
      );
      put(j, 'pending', b.date, b.time);
    }
    log(actor, 'espace-rdv', 'jobs', j.id);
    return { ok: true };
  }
  async function pdf(req, res, context, b) {
    const { site, link } = context;
    const j = own(site, b.id);
    ensure(j.status === 'done' && j.snapshot?.client, 404, 'Rapport introuvable.');
    const data = await createPdf(db, clientReport(j), null, demo);
    const current = access(req);
    if (s.suite) clients.restrict(current, 'pdf');
    ensure(
      current.site.id === site.id && current.link.id === link.id && own(site, j.id).version === j.version,
      409,
      changed,
    );
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="Rapport-${j.id.slice(0, 8)}.pdf"`,
    });
    res.end(data);
  }
  function dashboard() {
    const count = (table, where) =>
      db.prepare(`SELECT clientId,count(*) n FROM ${table} WHERE ${where} GROUP BY clientId`).all();
    return {
      requests: count('espace_requests', "status<>'closed'"),
      pending: count('espace_visits', "status='pending'"),
    };
  }
  function adminAction(actor, path, b) {
    if (path === 'inbox') return dashboard();
    const site = bySite(b.clientId);
    const link = linkFor(site.id);
    if (path === 'status')
      return {
        link: link || null,
        mail: enabled && address(recipient(site)),
        sms: sms?.preferences(site),
        recipient: recipient(site),
        tickets: tickets(site, true),
        visits: appointments(site, history(site)).map((v) => {
          const j = s.get('jobs', v.id),
            hold = s.suite && v.answer?.status === 'pending' ? clients.held(s, j, clock()) : null;
          if (hold && hold.userId !== j.userId) {
            const name = (id) => s.get('users', id)?.name || 'Intervenant retiré';
            v.answer.worker = { from: name(j.userId), to: name(hold.userId), id: hold.userId };
          }
          return v;
        }),
      };
    if (path === 'issue' || path === 'revoke') {
      ensure((link?.id || null) === b.previous, 409, changed);
      if (link) {
        db.prepare('DELETE FROM espace_links WHERE clientId=?').run(site.id);
        log(actor, 'espace-revocation', 'clients', site.id);
      }
      if (path === 'revoke') return { ok: true };
      if (s.suite)
        ensure(
          !require('./dossiers').records(s, 'portail').list('droit', site.id).length,
          409,
          'Ce site utilise des délégations nominatives.',
        );
      const token = randomBytes(32).toString('base64url'),
        now = clock();
      const expires = now + dayMs * number(b.days, 1, 30, 'Durée');
      const id = randomUUID();
      db.prepare('INSERT INTO espace_links(id,clientId,proof,expires,created) VALUES(?,?,?,?,?)').run(
        id,
        site.id,
        digest(token),
        expires,
        now,
      );
      log(actor, 'espace-acces', 'clients', site.id);
      return { id, token, expires };
    }
    if (path === 'decide') {
      const j = visit(site, b),
        answer = current(site, j);
      ensure(
        answer?.status === 'pending' &&
          b.date === answer.date &&
          b.time === answer.time &&
          answer.at === b.at,
        409,
        changed,
      );
      choice(b.decision, ['approve', 'decline'], 'Décision');
      const held = s.suite ? clients.option(s, j, clock()) : null;
      const next = held ? { ...j, userId: held.userId } : j;
      // Le changement d’intervenant affiché au responsable doit être celui appliqué.
      ensure(next.userId === (b.userId || j.userId), 409, changed);
      if (b.decision === 'approve') {
        ensure(
          next.userId === j.userId || clients.substitute(s, s.get('users', next.userId), j),
          409,
          unavailable,
        );
        ensure(
          slots(s, next).some((v) => v.date === answer.date && v.time === answer.time),
          409,
          unavailable,
        );
        mutate(s, actor, 'jobs', 'PUT', j.id, { ...next, date: answer.date, time: answer.time });
        const saved = s.get('jobs', j.id);
        put(saved, 'approved', saved.date, saved.time);
      } else put(j, 'declined', answer.date, answer.time);
      log(actor, 'espace-creneau', 'jobs', j.id);
      return { ok: true };
    }
    if (path === 'respond') {
      const reply = text(b.response, 'Réponse', 3000, true);
      const status = choice(b.status, ['working', 'closed'], 'État');
      if (s.suite) {
        clients.discussion(s, site, b.id, 'entreprise', reply, clock());
        clients.seen(s, site.id, b.id, 'entreprise');
      }
      const updated = db
        .prepare(
          'UPDATE espace_requests SET status=?,response=?,updated=? WHERE id=? AND clientId=? AND updated=?',
        )
        .run(
          status,
          reply,
          Math.max(clock(), number(b.updated, 1, Number.MAX_SAFE_INTEGER, 'Version') + 1),
          identifier(b.id),
          site.id,
          b.updated,
        );
      ensure(updated.changes, 409, changed);
      log(actor, 'espace-sav', 'espace', b.id);
      return { ok: true };
    }
    if (path === 'photo') {
      const photo = db
        .prepare(
          'SELECT p.jpeg FROM espace_photos p JOIN espace_requests r ON r.id=p.requestId WHERE p.id=? AND r.clientId=?',
        )
        .get(identifier(b.id), site.id);
      ensure(photo, 404, 'Photo introuvable.');
      return { jpeg: 'data:image/jpeg;base64,' + Buffer.from(photo.jpeg).toString('base64') };
    }
    ensure(false, 404, 'Commande inconnue.');
  }
  const sending = new Set();
  async function invite(actor, b) {
    const site = bySite(b.clientId);
    const to = recipient(site);
    ensure(enabled && address(to) && to === b.recipient, 409, 'Envoi indisponible ou destinataire modifié.');
    ensure(!sending.has(site.id), 409, 'Envoi déjà en cours.');
    const link = linkFor(site.id);
    ensure(link?.id === b.linkId && link, 409, changed);
    const token = text(b.token, 'Lien', 43, true);
    ensure(
      db.prepare('SELECT id FROM espace_links WHERE id=? AND proof=?').get(link.id, digest(token)),
      409,
      changed,
    );
    const j = b.id && visit(site, b);
    const url = new URL('/espace.html', publicOrigin);
    url.hash = token;
    sending.add(site.id);
    try {
      const sent = await mail.transport.sendMail({
        from: { name: s.setting('company'), address: mail.from },
        to: { address: to },
        subject: j ? 'Votre rendez-vous à confirmer' : 'Votre espace client',
        text: [
          j
            ? `Votre intervention est prévue le ${j.date.split('-').reverse().join('/')} à ${j.time}. Confirmez ce rendez-vous depuis votre espace.`
            : 'Votre espace client est disponible.',
          url.href,
          `Lien personnel valable jusqu’au ${new Date(link.expires).toLocaleString('fr-FR')}. Ne le transférez pas.`,
        ].join('\n\n'),
      });
      ensure(sent?.accepted?.length && !sent.rejected?.length, 502, 'Courrier non accepté.');
    } catch {
      ensure(false, 502, 'Envoi non confirmé. Vérifiez le relais de messagerie.');
    } finally {
      sending.delete(site.id);
    }
    log(actor, 'espace-invitation', 'clients', site.id);
    return { ok: true };
  }
  return async function route(req, res, path) {
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const portal = path.startsWith('/api/espace/client/');
    const key = path.slice(portal ? '/api/espace/client/'.length : '/api/espace/'.length);
    const before = portal ? access(req) : manager(req);
    const body = object(await readJson(req, portal && key === 'sav' ? 4400000 : 65536));
    if (portal) {
      const ctx = access(req);
      ensure(ctx.link.id === before.link.id && ctx.site.id === before.site.id, 403, invalid);
      if (s.suite) clients.restrict(ctx, key);
      if (s.suite && ['rating', 'withdraw'].includes(key))
        ensure(
          history(ctx.site).some((j) => j.id === body.id && j.status === 'done'),
          403,
          invalid,
        );
      if (key === 'pdf') return pdf(req, res, ctx, body);
      if (key === 'invoice') return require('./facturation').download(s, res, body.id, ctx.site);
      return json(
        res,
        s.atomic(() => {
          prune();
          return customerAction(ctx, key, body);
        }),
      );
    }
    const actor = manager(req);
    ensure(actor.id === before.id, 403, 'Session modifiée.');
    if (key === 'invite') return json(res, await invite(actor, body));
    return json(
      res,
      s.atomic(() => {
        prune();
        return adminAction(actor, key, body);
      }),
    );
  };
}
module.exports = { service, clientReport };
