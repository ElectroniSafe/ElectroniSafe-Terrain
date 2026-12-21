// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Échange local facultatif. Aucun appel réseau, identifiant d’accès ou prix d’abonnement.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ensure, object, identifier, number, text, choice } = require('./validation');
const { records } = require('./dossiers');
const { json, readJson } = require('./http');
const { currentOwner } = require('./sites');
const { today } = require('./business');
const dayMs = 86400000;
const types = {
  batterie: 'Batterie',
  liaison: 'Communication',
  secteur: 'Secteur',
  disque: 'Disque',
  video: 'Vidéo',
  enregistrement: 'Enregistrement',
  firmware: 'Mise à jour',
};
function channel(env) {
  const dir = env.TERRAIN_DOSSIER_ECHANGES,
    code = env.TERRAIN_CODE_AGENCE;
  if (!dir && !code) return null;
  const hosted = env.TERRAIN_HOSTED === '1';
  const outside = path.relative(path.resolve(__dirname, '..'), path.resolve(dir || '.'));
  ensure(
    /^[a-z][a-z0-9-]{1,39}$/.test(code || '') &&
      (!hosted || env.TERRAIN_SLUG === code) &&
      dir &&
      path.isAbsolute(dir) &&
      path.basename(dir) === code &&
      (outside.startsWith('..' + path.sep) || path.isAbsolute(outside)) &&
      fs.realpathSync(dir) === path.resolve(dir) &&
      fs.lstatSync(dir).isDirectory(),
    400,
    'Dossier externe ou code agence incorrect.',
  );
  return { dir, code };
}
function verify(box) {
  ensure(
    fs.realpathSync(box.dir) === path.resolve(box.dir) && !fs.lstatSync(box.dir).isSymbolicLink(),
    409,
    'Dossier d’échange déplacé.',
  );
}
function publish(box, body) {
  verify(box);
  const target = path.join(box.dir, 'terrain-etat.json'),
    tmp = path.join(box.dir, '.nouveau-' + randomUUID());
  try {
    fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, target);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
function receive(box, file, now, maxAge = dayMs) {
  verify(box);
  const target = path.join(box.dir, file);
  if (!fs.existsSync(target)) return null;
  const st = fs.lstatSync(target);
  ensure(st.isFile() && st.nlink === 1 && st.size <= 2 * 1024 * 1024, 409, 'Échange invalide.');
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  let envelope;
  try {
    const stable = () => {
      const info = fs.fstatSync(fd);
      ensure(
        info.isFile() &&
          info.nlink === 1 &&
          info.ino === st.ino &&
          info.dev === st.dev &&
          info.size === st.size &&
          info.mtimeMs === st.mtimeMs &&
          info.ctimeMs === st.ctimeMs,
        409,
        'Échange modifié en cours de lecture.',
      );
    };
    stable();
    const bytes = Buffer.alloc(st.size);
    let offset = 0;
    while (offset < bytes.length) {
      const size = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      ensure(size > 0, 409, 'Fichier incomplet.');
      offset += size;
    }
    stable();
    envelope = object(JSON.parse(bytes.toString('utf8')));
  } finally {
    fs.closeSync(fd);
  }
  ensure(
    envelope.code === box.code &&
      envelope.version === 1 &&
      Number.isSafeInteger(envelope.at) &&
      envelope.at <= now + 60000,
    409,
    'Espace ou version incorrect.',
  );
  if (envelope.at <= now - maxAge) return null;
  return envelope;
}
function metrics(s, now) {
  const jobs = s.list('jobs').filter(currentOwner),
    day = today();
  const bills = s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='billing_docs' AND type='table'").get()
    ? require('./facturation').summary(s)
    : [];
  const amounts = bills.filter((b) => !b.credit && !b.original && b.due < day && b.balance > 0);
  return {
    sites: s.list('clients').filter(currentOwner).length,
    pending: jobs.filter((j) => !j.userId && j.status === 'planned').length,
    late: jobs.filter((j) => j.status !== 'done' && j.date < day).length,
    done: jobs.filter((j) => j.status === 'done' && j.date === day).length,
    overdue: amounts.length,
    cents: amounts.reduce((sum, b) => sum + b.balance, 0),
    alerts: signals(s, now).filter((o) => o.fault).length,
  };
}
function signals(s, now = Date.now(), clientId) {
  if (!s.extensions || !require('./dossiers').present(s)) return [];
  const list = records(s, 'liaison')
    .list('signal', clientId)
    .filter((o) => o.at > now - dayMs && o.at <= now + 60000);
  return list
    .filter((o) => {
      const e = s.get('equipment', o.equipmentId);
      return e && !e.retiredOn && !e.archivedOn && e.clientId === o.clientId;
    })
    .map((o) => ({
      ...o,
      label:
        types[o.kind] +
        (o.kind === 'batterie' ? ' · ' + o.value + ' %' : o.value ? ' · À vérifier' : ' · Normal'),
      fault: o.kind === 'batterie' ? o.value <= 20 : o.value,
    }));
}
function apply(s, envelope, now) {
  const entries = envelope.events;
  ensure(Array.isArray(entries) && entries.length <= 500, 400, 'Lot invalide.');
  const r = records(s, 'liaison'),
    latest = new Map(r.list('signal').map((x) => [x.equipmentId + '/' + x.kind, x]));
  let count = 0;
  for (const raw of entries) {
    const input = object(raw),
      equipmentId = identifier(input.equipmentId);
    const kind = choice(input.kind, Object.keys(types), 'Signal');
    ensure(Number.isSafeInteger(input.at) && input.at <= now + 60000, 400, 'Date de relevé invalide.');
    if (input.at <= now - dayMs) continue;
    if (kind === 'batterie') number(input.value, 0, 100, 'Charge', false);
    else ensure(typeof input.value === 'boolean', 400, 'État incorrect.');
    const e = s.get('equipment', equipmentId);
    if (!e || e.archivedOn || e.retiredOn || !currentOwner(s.get('clients', e.clientId))) continue;
    const key = equipmentId + '/' + kind,
      old = latest.get(key);
    if (old && old.at >= input.at) continue;
    const data = { equipmentId, kind, at: input.at, value: input.value };
    const id = old
      ? r.update('signal', old.id, old.version, data, { days: 2 })
      : r.insert('signal', data, { days: 2, clientId: e.clientId });
    latest.set(key, r.get('signal', id));
    count++;
  }
  return count;
}
function appearance(s) {
  if (!s.extensions) return null;
  const item = records(s, 'liaison').list('accueil')[0];
  return item ? { title: item.title, message: item.message, hours: item.hours, color: item.color } : null;
}
function service({
  database: s,
  signedIn,
  security,
  demo,
  suspended,
  env = {},
  clock = Date.now,
  schedule = true,
}) {
  const r = records(s, 'liaison');
  const box = !demo && !suspended ? channel(env) : null;
  function clearSignals() {
    s.db.prepare("DELETE FROM extension_records WHERE domain='liaison' AND kind='signal'").run();
  }
  if (!box && !demo && !suspended && schedule) clearSignals();
  let problem = false,
    last = 0,
    timer;
  function tick() {
    if (!box) return;
    try {
      const now = clock();
      // Purge absolue à chaque relève, sans reconduire la durée au rejeu.
      s.db
        .prepare(
          "DELETE FROM extension_records WHERE domain='liaison' AND kind='signal' AND json_extract(data,'$.at')<=?",
        )
        .run(now - dayMs);
      const input = receive(box, 'service-signaux.json', now);
      if (!input) clearSignals();
      else
        s.atomic(() => {
          const added = apply(s, input, now);
          const reported = new Set(input.events.map((e) => e.equipmentId + '/' + e.kind));
          for (const row of r.list('signal'))
            if (!reported.has(row.equipmentId + '/' + row.kind)) r.remove('signal', row.id, row.version);
          if (added) security.log({ id: 'system' }, 'liaison-signaux', 'liaison', 'reception');
        });
      publish(box, { code: box.code, version: 1, at: now, metrics: metrics(s, now) });
      last = now;
      problem = false;
    } catch {
      problem = true;
      try {
        clearSignals();
      } catch {}
    }
  }
  if (box && schedule) {
    tick();
    timer = setInterval(tick, 15 * 60 * 1000);
    timer.unref();
  }
  function bulletins() {
    if (!box) return [];
    const msg = receive(box, 'service-support.json', clock());
    if (!msg) return [];
    const provider = identifier(msg.provider),
      source = text(msg.source, 'Source', 80, true);
    ensure(Array.isArray(msg.items) && msg.items.length <= 1000, 400, 'Liste invalide.');
    const models = s.list('catalog').filter((x) => x.library?.active !== false);
    const local = records(s, 'patrimoine').list('model');
    return msg.items.map((item) => {
      const { model, reference, end, campaign } = object(item);
      ensure(typeof campaign === 'boolean', 400, 'Décision indisponible.');
      const value = text(model, 'Modèle', 180, true);
      const matches = models.filter(
        (x) => x.model === value && x.brand?.trim().toLowerCase() === provider.toLowerCase(),
      );
      const record = matches.length === 1 && local.find((x) => x.catalogId === matches[0].id);
      return {
        provider,
        source,
        model: value,
        reference: text(reference, 'Référence', 80, true),
        campaign,
        end: require('./validation').day(end, true),
        local: record?.support || '',
        matched: matches.length === 1,
      };
    });
  }
  function info() {
    let pack = null,
      report = null;
    if (box)
      try {
        const file = receive(box, 'service-catalogue.json', clock(), dayMs);
        if (file) {
          const { supplier, revision, items } = object(file.catalogue);
          number(revision, 1, 2147483647, 'Révision');
          require('./bibliotheque').preview(s, { supplier, items });
          pack = { supplier, revision, items };
        }
        const period = receive(box, 'service-bilan.json', clock(), 31 * dayMs);
        if (period) {
          const data = object(period.metrics);
          report = { at: period.at };
          for (const k of ['sites', 'pending', 'late', 'done', 'overdue', 'cents', 'alerts'])
            report[k] = number(data[k], 0, Number.MAX_SAFE_INTEGER, k);
        }
      } catch {
        problem = true;
      }
    let support = [];
    if (s.suite)
      try {
        support = bulletins();
      } catch {
        problem = true;
      }
    const card = r.list('accueil')[0];
    return {
      active: !!box,
      ...(s.suite ? { support } : {}),
      code: box?.code || '',
      last,
      problem,
      pack,
      report,
      events: signals(s, clock()),
      appearance: appearance(s),
      version: card?.version || 0,
      cardId: card?.id || '',
    };
  }
  function admin(req) {
    const user = signedIn(req);
    ensure(!suspended && user?.role === 'admin', 403, 'Accès réservé au responsable.');
    return user;
  }
  function agenda(user) {
    ensure(!suspended && user?.active, 403, 'Session inactive.');
    const pending = s
      .where(
        "SELECT * FROM jobs WHERE userId=? AND day>=? AND day<date(?,'+7 day') ORDER BY id",
        user.id,
        today(),
        today(),
      )
      .filter((j) => currentOwner(j) && j.status !== 'done' && require('./equipe').allowed(s, user, j.date));

    return {
      owner: user.id,
      count: pending.length,
      revision: require('node:crypto')
        .createHash('sha256')
        .update(JSON.stringify(pending.map((j) => [j.id, j.version])))
        .digest('hex'),
    };
  }
  async function route(req, res, path) {
    if (path === '/api/liaison/notifications' && req.method === 'GET')
      return json(res, agenda(signedIn(req)));
    if (path === '/api/liaison/fond') {
      ensure(s.suite && req.method === 'POST', 404, 'Commande inconnue.');
      const before = signedIn(req),
        b = object(await readJson(req, 1024)),
        user = signedIn(req);
      ensure(
        !suspended &&
          user?.active &&
          before.id === user.id &&
          require('./equipe').allowed(s, user) &&
          !require('./equipe').limit(s, user.id),
        403,
        'Session inactive.',
      );
      return json(
        res,
        s.atomic(() => {
          const revision = agenda(user).revision;
          if (b.action === 'activer') {
            ensure(
              b.consent === true && r.list('fond').filter((d) => d.owner === user.id).length < 10,
              409,
              'Retirez un appareil ou vérifiez votre accord.',
            );
            const id = r.insert('fond', { owner: user.id, revision }, { days: 30 });
            security.log(user, 'alertes-activer', 'liaison', id);
            return { id, expires: r.get('fond', id).expires };
          }
          const item = r.get('fond', b.id);
          ensure(item?.owner === user.id, 403, 'Autorisation expirée.');
          if (b.action === 'arreter') {
            r.remove('fond', item.id, item.version);
            security.log(user, 'alertes-retirer', 'liaison', item.id);
            return { ok: true };
          }
          ensure(b.action === 'verifier', 400, 'Commande inconnue.');
          const changed = item.revision !== revision;
          // Ne pas prolonger la durée d’autorisation en lisant les changements.
          if (changed)
            s.db
              .prepare(
                "UPDATE extension_records SET data=json_set(data,'$.revision',?),version=version+1 WHERE id=? AND domain='liaison' AND kind='fond'",
              )
              .run(revision, item.id);
          return { changed };
        }),
      );
    }
    const actor = admin(req);
    if (req.method === 'GET' && path === '/api/liaison/state') return json(res, info());
    ensure(req.method === 'POST', 405, 'Utilisez POST.');
    const b = object(await readJson(req));
    ensure(admin(req).id === actor.id, 403, 'Session modifiée.');
    if (path === '/api/liaison/refresh') {
      ensure(box, 409, 'Échanges désactivés.');
      tick();
      return json(res, info());
    }
    ensure(path === '/api/liaison/appearance', 404, 'Commande inconnue.');
    s.atomic(() => {
      const old = r.list('accueil')[0];
      ensure(
        (old?.version || 0) === b.version && (old?.id || '') === b.cardId,
        409,
        'Personnalisation modifiée, rechargez la page.',
      );
      if (b.clear === true) {
        if (old) r.remove('accueil', old.id, old.version);
      } else {
        const data = {
          title: text(b.title, 'Accueil', 80, true),
          message: text(b.message, 'Message', 500),
          hours: text(b.hours, 'Horaires', 120),
          color: text(b.color, 'Couleur', 7, true),
        };
        ensure(/^#[0-9a-f]{6}$/i.test(data.color), 400, 'Choisissez une couleur.');
        if (old) r.update('accueil', old.id, old.version, data, { days: 365 });
        else r.insert('accueil', data, { days: 365 });
      }
      security.log(actor, 'accueil-client', 'liaison', 'apparence');
    });
    return json(res, { ok: true });
  }
  return { route, tick, stop: () => clearInterval(timer) };
}
module.exports = { service, apply, appearance, signals, metrics, channel };
