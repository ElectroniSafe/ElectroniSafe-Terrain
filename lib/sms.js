// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { object, ensure, identifier, choice } = require('./validation');
const { readJson, json } = require('./http');
const { allowed } = require('./equipe');
const hour = 3600000;
const obsolete = 'Les coordonnées, le consentement ou le rendez-vous ont changé. Actualisez la fiche.';
const disabled = 'SMS désactivés. Vérifiez la configuration du serveur.';
const duplicate = 'Cet envoi est déjà enregistré. Vérifiez son état avant de contacter le client.';
const failure = 'Envoi non confirmé. Consultez la passerelle avant toute autre démarche.';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const actions = { invitation: 'sms-invitation', confirmation: 'sms-confirmation', reminder: 'sms-rappel' };
// Durée de conservation des traces d’envoi, reprise dans l’information du client.
const keepDays = 90;
// États de l’Espace économique européen : pas de transfert à encadrer (RGPD, chapitre V).
const eee = new Set(
  'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(' '),
);
const transfers = {
  adequation: 'une décision d’adéquation de la Commission européenne',
  clauses: 'les clauses contractuelles types de la Commission européenne',
};
// Prestataire de la passerelle, sous-traitant de l’entreprise. Sans nom, pays valide et,
// hors EEE, garantie de transfert déclarée, le canal reste fermé : le client doit être informé.
function supplier(env) {
  const name = String(env.TERRAIN_SMS_PROVIDER || '')
    .replace(/\s+/g, ' ')
    .trim();
  const country = String(env.TERRAIN_SMS_COUNTRY || '')
    .trim()
    .toUpperCase();
  if (name.length < 2 || name.length > 80 || /[\p{Cc}<>]/u.test(name) || !/^[A-Z]{2}$/.test(country))
    return null;
  const label = new Intl.DisplayNames(['fr'], { type: 'region', fallback: 'none' }).of(country);
  if (!label) return null;
  const transfer = eee.has(country) ? '' : String(env.TERRAIN_SMS_TRANSFER || '').trim();
  if (transfer && !Object.prototype.hasOwnProperty.call(transfers, transfer)) return null;
  if (!eee.has(country) && !transfer) return null;
  return { name, country, label, transfer };
}
function notice(provider, company) {
  if (!provider) return '';
  return [
    'Prestataire SMS : ' + provider.name + ', ' + provider.label + '.',
    provider.transfer
      ? 'Ce pays est situé hors de l’Espace économique européen. Le transfert est encadré par ' +
        transfers[provider.transfer] +
        '.'
      : '',
    'Il agit pour le compte de ' +
      company +
      ' et reçoit le numéro et le texte de chaque message, pour leur seul acheminement.',
    'L’accord vaut jusqu’à son retrait ou jusqu’au changement du numéro, du contact ou du site.',
    'Les traces d’envoi, sans numéro ni texte, sont effacées ' +
      keepDays +
      ' jours après la visite ou l’invitation.',
    'Vous pouvez retirer cet accord à tout moment et exercer vos droits d’accès, de rectification, d’effacement, de limitation et d’opposition auprès de ' +
      company +
      ', ou adresser une réclamation à l’autorité de protection des données.',
  ]
    .filter(Boolean)
    .join(' ');
}
const schema = `
 CREATE TABLE IF NOT EXISTS sms_optins(
 clientId TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
 revision TEXT NOT NULL, consented INTEGER NOT NULL CHECK(consented IN (0,1)),
 method TEXT NOT NULL, changed INTEGER NOT NULL, hours INTEGER NOT NULL DEFAULT 0 CHECK(hours IN (0,24,48,72))
 );
 CREATE TABLE IF NOT EXISTS sms_deliveries(
 id TEXT PRIMARY KEY, clientId TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 jobId TEXT REFERENCES jobs(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, automatic INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS sms_site ON sms_deliveries(clientId,created);
 CREATE INDEX IF NOT EXISTS sms_job ON sms_deliveries(jobId);
 CREATE INDEX IF NOT EXISTS sms_cleanup ON sms_deliveries(expires);
 CREATE TRIGGER IF NOT EXISTS sms_new_contact AFTER UPDATE OF data ON clients
 WHEN json_extract(NEW.data,'$.phone') IS NOT json_extract(OLD.data,'$.phone')
 OR json_extract(NEW.data,'$.contact') IS NOT json_extract(OLD.data,'$.contact')
 OR json_extract(NEW.data,'$.country') IS NOT json_extract(OLD.data,'$.country')
 OR json_extract(NEW.data,'$.customerId') IS NOT json_extract(OLD.data,'$.customerId')
 OR coalesce(json_extract(NEW.data,'$.archivedOn'),'')<>''
 BEGIN DELETE FROM sms_optins WHERE clientId=NEW.id; END;
 CREATE TRIGGER IF NOT EXISTS sms_archived_site AFTER UPDATE OF data ON clients
 WHEN coalesce(json_extract(NEW.data,'$.archivedOn'),'')<>'' OR json_extract(NEW.data,'$.customerId') IS NOT json_extract(OLD.data,'$.customerId')
 BEGIN DELETE FROM sms_deliveries WHERE clientId=NEW.id; END;
 CREATE TRIGGER IF NOT EXISTS sms_archived_account AFTER UPDATE OF data ON customers
 WHEN coalesce(json_extract(NEW.data,'$.archivedOn'),'')<>''
 BEGIN DELETE FROM sms_optins WHERE clientId IN (SELECT id FROM clients WHERE customerId=NEW.id); END;
 CREATE TRIGGER IF NOT EXISTS sms_archived_job AFTER UPDATE OF data ON jobs
 WHEN coalesce(json_extract(NEW.data,'$.archivedOn'),'')<>'' OR NEW.clientId IS NOT OLD.clientId
 BEGIN DELETE FROM sms_deliveries WHERE jobId=NEW.id; END;
 `;
function mobile(site) {
  let value = String(site.phone || '')
    .replace(/[ .()-]/g, '')
    .replace(/^00/, '+');
  if ((site.country || 'FR') === 'FR') value = value.replace(/^0([67]\d{8})$/, '+33$1');
  if (value.startsWith('+33')) return /^\+33[67]\d{8}$/.test(value) ? value : null;
  return /^\+[1-9]\d{7,14}$/.test(value) ? value : null;
}
function credential(file) {
  if (!file || !path.isAbsolute(file)) return null;
  const resolved = fs.realpathSync(file);
  const rel = path.relative(path.resolve(__dirname, '..'), resolved);
  if (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)) return null;
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size > 4096) return null;
  return fs.readFileSync(resolved, 'utf8').trim();
}
// La cible et l'identifiant de la passerelle relèvent uniquement du serveur.
// Aucun en-tête ou corps de réponse fournisseur ne revient au navigateur.
function gateway(env, fetcher = globalThis.fetch, read = credential) {
  if (env.TERRAIN_SMS_ENABLED !== '1') return null;
  try {
    const url = new URL(env.TERRAIN_SMS_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    const token = () => {
      const value = read(env.TERRAIN_SMS_TOKEN_FILE);
      if (typeof value !== 'string' || !/^[A-Za-z0-9._~+/-]{16,4096}=*$/.test(value)) throw Error(disabled);
      return value;
    };
    token();
    return async ({ id, to, text }) => {
      const res = await fetcher(url.href, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        headers: {
          Authorization: 'Bearer ' + token(),
          'Content-Type': 'application/json',
          'Idempotency-Key': id,
        },
        body: JSON.stringify({ to, text }),
        signal: AbortSignal.timeout(10000),
      });
      await res.body?.cancel().catch(() => {});
      return res.status === 202;
    };
  } catch {
    return null;
  }
}
function scheduled(s, j, now) {
  return !!(
    j &&
    j.userId &&
    allowed(s, s.get('users', j.userId), j.date) &&
    !j.archivedOn &&
    j.status === 'planned' &&
    Date.parse(j.date + 'T' + j.time + ':00') > now
  );
}
function due(j, hours, now) {
  const at = Date.parse(j.date + 'T' + j.time + ':00') - hours * hour;
  return hours > 0 && now >= at && now < at + hour;
}
function service({
  database: s,
  signedIn,
  security,
  demo = false,
  suspended = false,
  publicOrigin,
  env = process.env,
  transport,
  clock = Date.now,
  schedule = true,
}) {
  const { db } = s;
  db.exec(schema);
  const send =
    !demo && !suspended && publicOrigin?.protocol === 'https:' && env.TERRAIN_SMS_ENABLED === '1'
      ? transport || gateway(env)
      : null;
  const provider = supplier(env);
  if (send && !provider)
    console.warn(
      'SMS désactivés : renseignez le prestataire, son pays et, hors EEE, la garantie de transfert.',
    );
  const configured = !!(send && provider);
  const information = () =>
    notice(
      provider,
      String(s.setting('company') || 'l’entreprise')
        .replace(/\s+/g, ' ')
        .slice(0, 80),
    );
  const robot = { id: 'service-sms' };
  const log = (actor, action, siteId, jobId) =>
    security.log(actor, action, jobId ? 'jobs' : 'clients', jobId || siteId);
  const admin = (req) => {
    const actor = signedIn(req);
    ensure(actor?.role === 'admin', 403, 'SMS réservés au responsable.');
    return actor;
  };
  function siteOf(id) {
    const site = s.get('clients', identifier(id));
    ensure(
      site && !site.archivedOn && !s.get('customers', site.customerId)?.archivedOn,
      404,
      'Site introuvable.',
    );
    return site;
  }
  const preference = (id) => db.prepare('SELECT * FROM sms_optins WHERE clientId=?').get(id);
  function preferences(site) {
    const number = mobile(site);
    const row = preference(site.id);
    return {
      configured,
      masked: number ? '•••• ' + number.slice(-4) : '',
      siteVersion: site.version,
      revision: row?.revision || null,
      consented: !!(number && row?.consented),
      provider: provider ? { name: provider.name, country: provider.label } : null,
      notice: information(),
    };
  }
  function check(site, b) {
    const previous = preferences(site);
    ensure(previous.revision === b.revision && previous.siteVersion === b.siteVersion, 409, obsolete);
    return previous;
  }
  function consent(site, actor, b, portal = false) {
    const current = check(site, b);
    ensure(b.confirm === true && typeof b.consent === 'boolean', 400, 'Confirmez votre choix pour les SMS.');
    ensure(current.consented !== b.consent, 409, obsolete);
    const method = portal
      ? 'portal'
      : b.consent
        ? choice(b.method, ['written', 'recorded'], 'Origine de l’accord')
        : 'admin';
    if (b.consent) {
      ensure(configured, 409, disabled);
      ensure(mobile(site), 409, 'Vérifiez le téléphone mobile du site.');
    }
    db.prepare(
      'INSERT OR REPLACE INTO sms_optins(clientId,revision,consented,method,changed,hours) VALUES(?,?,?,?,?,0)',
    ).run(site.id, randomUUID(), Number(b.consent), method, clock());
    log(actor, b.consent ? 'sms-consentement' : 'sms-retrait', site.id);
    return { ok: true };
  }
  function program(site, actor, b) {
    const current = check(site, b);
    ensure(b.confirm === true && [0, 24, 48, 72].includes(b.hours), 400, 'Confirmez le délai de rappel.');
    ensure(current.consented, 409, 'Accord SMS manquant.');
    ensure(!b.hours || configured, 409, disabled);
    db.prepare('UPDATE sms_optins SET hours=?,revision=? WHERE clientId=?').run(
      b.hours,
      randomUUID(),
      site.id,
    );
    log(actor, 'sms-programmation', site.id);
    return { ok: true };
  }
  const identifierFor = (clientId, kind, job, linkId) =>
    digest(
      JSON.stringify([publicOrigin?.origin, clientId, kind, linkId || null, job?.id, job?.date, job?.time]),
    );
  const outcome = (id) =>
    db.prepare('SELECT status,created,automatic FROM sms_deliveries WHERE id=?').get(id) || null;
  const linked = () => db.prepare("SELECT 1 FROM sqlite_schema WHERE name='espace_visits'").get();
  const pending = (job) =>
    !!(
      linked() &&
      db
        .prepare("SELECT 1 FROM espace_visits WHERE clientId=? AND jobId=? AND status='pending'")
        .get(job.clientId, job.id)
    );
  function status(site) {
    const row = preference(site.id);
    const visits = s
      .where(
        "SELECT * FROM jobs WHERE clientId=? AND userId IS NOT NULL AND day>=date(?,'unixepoch','-1 day') ORDER BY day,json_extract(data,'$.time')",
        site.id,
        Math.floor(clock() / 1000),
      )
      .filter((j) => scheduled(s, j, clock()))
      .map((j) => ({
        id: j.id,
        version: j.version,
        date: j.date,
        time: j.time,
        type: j.type,
        pending: pending(j),
        confirmation: outcome(identifierFor(site.id, 'confirmation', j)),
        reminder: outcome(identifierFor(site.id, 'reminder', j)),
      }));
    const recent = db
      .prepare(
        'SELECT kind,status,created,automatic FROM sms_deliveries WHERE clientId=? ORDER BY created DESC LIMIT 10',
      )
      .all(site.id);
    return {
      ...preferences(site),
      method: row?.method,
      changed: row?.changed,
      hours: row?.hours || 0,
      visits,
      recent,
    };
  }
  let stopped = false;
  const active = new Set();
  function reserve(actor, b, automatic) {
    ensure(!stopped && configured, 409, disabled);
    const site = siteOf(b.clientId);
    const current = check(site, b);
    const to = mobile(site);
    ensure(current.consented && to, 409, 'Accord SMS manquant ou téléphone invalide.');
    ensure(automatic || b.confirm === true, 400, 'Confirmez l’envoi.');
    const kind = choice(b.kind, Object.keys(actions), 'Type de SMS');
    let job, linkId, content;
    const now = clock();
    if (kind === 'invitation') {
      ensure(!automatic && publicOrigin && linked(), 409, disabled);
      linkId = identifier(b.linkId);
      ensure(typeof b.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(b.token), 409, obsolete);
      const valid = db
        .prepare('SELECT id FROM espace_links WHERE id=? AND clientId=? AND proof=? AND expires>?')
        .get(linkId, site.id, digest(b.token), now);
      ensure(valid, 409, 'Lien invalide ou expiré.');
      const url = new URL('/espace.html', publicOrigin);
      url.hash = b.token;
      content = 'Lien personnel à garder confidentiel. ' + url.href;
    } else {
      job = s.get('jobs', identifier(b.id));
      ensure(job?.clientId === site.id && scheduled(s, job, now) && job.version === b.version, 409, obsolete);
      ensure(!pending(job), 409, 'Traitez la demande de changement de rendez-vous en premier.');
      if (automatic) ensure(kind === 'reminder' && due(job, preference(site.id).hours, now), 409, obsolete);
      content =
        (kind === 'confirmation' ? 'Rendez-vous confirmé le ' : 'Rappel de votre rendez-vous le ') +
        job.date.split('-').reverse().join('/') +
        ' à ' +
        job.time.replace(':', 'h') +
        '.';
    }
    const id = identifierFor(site.id, kind, job, linkId);
    ensure(!outcome(id), 409, duplicate);
    const company = String(s.setting('company') || 'Terrain')
      .replace(/\s+/g, ' ')
      .slice(0, 40);
    const text = company + ' - ' + content;
    const expiry = (job ? Date.parse(job.date + 'T' + job.time + ':00') : now) + keepDays * 24 * hour;
    db.prepare(
      "INSERT INTO sms_deliveries(id,clientId,jobId,kind,status,created,expires,automatic) VALUES(?,?,?,?,'sending',?,?,?)",
    ).run(id, site.id, job?.id || null, kind, now, expiry, Number(automatic));
    return { id, to, text };
  }
  async function deliver(actor, b, automatic) {
    const packet = s.atomic(() => reserve(actor, b, automatic));
    let accepted = false;
    try {
      accepted = (await send(packet)) === true;
    } catch {
      /* Ne pas conserver les erreurs du fournisseur. */
    }
    s.atomic(() => {
      const result = db
        .prepare("UPDATE sms_deliveries SET status=? WHERE id=? AND status='sending'")
        .run(accepted ? 'accepted' : 'uncertain', packet.id);
      if (result.changes)
        log(
          actor,
          accepted ? actions[b.kind] : 'sms-echec',
          b.clientId,
          b.kind === 'invitation' ? null : b.id,
        );
    });
    ensure(accepted, 502, failure);
    return { accepted: true };
  }
  function dispatch(actor, b, automatic = false) {
    const task = deliver(actor, b, automatic);
    active.add(task);
    task.then(
      () => active.delete(task),
      () => active.delete(task),
    );
    return task;
  }
  const prune = () => db.prepare('DELETE FROM sms_deliveries WHERE expires<=?').run(clock());
  s.atomic(() => {
    prune();
    const interrupted = db.prepare("SELECT clientId,jobId FROM sms_deliveries WHERE status='sending'").all();
    db.exec("UPDATE sms_deliveries SET status='uncertain' WHERE status='sending'");
    for (const row of interrupted) log(robot, 'sms-echec', row.clientId, row.jobId);
  });
  async function tick() {
    if (!configured || stopped) return;
    prune();
    const rows = db
      .prepare(
        `SELECT j.id,j.version,j.clientId,c.version siteVersion,j.day,json_extract(j.data,'$.time') time,p.revision,p.hours
 FROM sms_optins p JOIN clients c ON c.id=p.clientId JOIN jobs j ON j.clientId=p.clientId
 WHERE p.hours>0 AND p.consented=1 AND j.userId IS NOT NULL AND json_extract(j.data,'$.status')='planned'
 AND j.day BETWEEN date(?,'unixepoch') AND date(?,'unixepoch','+4 days') ORDER BY j.day,time`,
      )
      .all(Math.floor(clock() / 1000), Math.floor(clock() / 1000));
    for (const row of rows) {
      if (stopped) return;
      const item = { ...row, date: row.day, kind: 'reminder' };
      if (!due(item, item.hours, clock()) || outcome(identifierFor(item.clientId, item.kind, item))) continue;
      try {
        await dispatch(robot, item, true);
      } catch (error) {
        if (!error.status) throw error;
      }
    }
  }
  let running;
  function pump() {
    if (!running && !stopped)
      running = tick().finally(() => {
        running = null;
      });
    return running;
  }
  const timer =
    configured && schedule
      ? setInterval(() => pump()?.catch(() => console.warn('Vérifiez la file de rappels SMS.')), 60000)
      : null;
  timer?.unref();
  function stop() {
    stopped = true;
    clearInterval(timer);
    const pending = [...active];
    if (running) pending.push(running);
    return pending.length ? Promise.allSettled(pending) : null;
  }
  async function route(req, res, path) {
    const initial = admin(req);
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req, 4096));
    const actor = admin(req);
    ensure(initial.id === actor.id, 403, 'Session modifiée.');
    const site = siteOf(b.clientId);
    if (path === '/api/sms/status') return json(res, status(site));
    if (path === '/api/sms/send') return json(res, await dispatch(actor, b));
    if (path === '/api/sms/consent')
      return json(
        res,
        s.atomic(() => consent(site, actor, b)),
      );
    if (path === '/api/sms/schedule')
      return json(
        res,
        s.atomic(() => program(site, actor, b)),
      );
    ensure(false, 404, 'Commande inconnue.');
  }
  return { route, pump, stop, preferences, portal: (site, actor, b) => consent(site, actor, b, true) };
}
module.exports = { service, gateway, mobile, supplier, notice };
