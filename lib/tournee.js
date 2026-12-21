// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, day } = require('./validation');
const { has } = require('./droits');
const { state } = require('./business');
const { notes } = require('./perimetre');
const tour = require('../public/mobile');
const v = require('./validation');
const { mutate, today } = require('./business');
const { readJson, json } = require('./http');
const { createHash, randomUUID } = require('node:crypto');
const stale = 'Dossier modifié depuis le téléchargement. Copie conservée, vérifiez le dossier en ligne.';
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function list(value = [], limit, label) {
  ensure(Array.isArray(value) && value.length <= limit, 400, 'Limite de ' + limit + ' ' + label + '.');
  return value;
}
function tickets(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS mobile_tickets(
    token TEXT PRIMARY KEY, actor TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, issued INTEGER NOT NULL,
    stamp TEXT NOT NULL, ack TEXT, intervals TEXT
  )`);
  db.prepare('DELETE FROM mobile_tickets WHERE issued<?').run(Date.now() - 30 * 86400000);
}
function stamp(store, job, site) {
  const items = store
    .where('SELECT * FROM equipment WHERE clientId=?', site.id)
    .filter((e) => !e.archivedOn && !e.retiredOn)
    .map((e) => [e.id, e.version])
    .sort();
  return digest([job.version, site.id, site.version, site.email, items]);
}
function mailable(store, user, site) {
  return !!(
    site.autoReport &&
    site.email &&
    store.allowAutomatic?.() &&
    has(store, user, 'envoyer_rapport_client')
  );
}

// La projection de tournée reste plus étroite que l'état en ligne, même pour
// un chef d'équipe habilité à consulter l'ensemble des sites et des tarifs.
function prepare(store, actor, date) {
  const user = actor?.role === 'tech' && store.get('users', actor.id);
  ensure(
    user?.active && user.role === 'tech' && has(store, user, 'tournee_hors_ligne'),
    403,
    'Accès aux tournées hors ligne refusé.',
  );
  const selectedDay = day(date, true);
  const scope = state(store, user, false);
  scope.demo = store.setting('mode') === 'demo';
  scope.me = {
    id: user.id,
    role: 'tech',
    rights: {
      tournee_hors_ligne: true,
      voir_coordonnees_client: has(store, user, 'voir_coordonnees_client'),
    },
  };
  ensure(
    tour.candidates(scope).some((j) => j.date === selectedDay),
    404,
    'Aucune intervention ouverte ce jour-là.',
  );
  const result = tour.prepare(scope, selectedDay);
  if (store.suite) {
    result.suite = true;
    result.procedures = require('./patrimoine').offline(store, user, result);
  }
  if (store.extensions) result.parcCodes = require('./parc').mobileCodes(store, result);
  const allowed = (name) => has(store, user, name);
  result.controls = require('./controles').templates(store);
  result.capabilities = {
    add: allowed('ajouter_materiel_en_visite'),
    replace: allowed('remplacer_materiel'),
    unsigned: allowed('cloturer_sans_signature'),
  };
  // Les références retirées restent consultables seulement pour les
  // équipements déjà posés dans cette tournée. Aucun fournisseur ni miniature.
  const installed = new Set(result.items.flatMap((item) => item.equipment.map((e) => e.catalogId)));
  const canInstall = result.capabilities.add || result.capabilities.replace;
  const sheets = (scope.catalogSheets || scope.catalog || [])
    .filter(
      (model) =>
        installed.has(model.id) ||
        (model.library?.active !== false &&
          (canInstall ||
            model.library ||
            model.sheet?.description ||
            model.sheet?.url ||
            model.power?.some((p) => p.source))),
    )
    .map(({ id, version, kind, name, model, brand, power, sheet, library }) => ({
      id,
      version,
      kind,
      name,
      model,
      brand,
      power,
      ...(sheet ? { sheet: { description: sheet.description, url: sheet.url } } : {}),
      ...(library ? { library: { active: library.active } } : {}),
    }));
  if (canInstall) result.catalog = sheets;
  else if (sheets.length) result.catalogSheets = sheets;
  tickets(store.db);
  const issue = store.db.prepare(
    'INSERT INTO mobile_tickets(token,actor,job,issued,stamp) VALUES(?,?,?,?,?)',
  );
  const checkPhoto = store.db.prepare('SELECT 1 FROM photos WHERE id=? AND jobId=? AND equipmentId=?');
  for (const item of result.items) {
    const { job } = item;
    const current = store.get('jobs', job.id);
    const site = store.get('clients', item.site.id);
    item.mailable = mailable(store, user, site);
    item.clock = tour.clock(current.timer, []);
    item.ticket = randomUUID();
    issue.run(digest(item.ticket), user.id, job.id, result.created, stamp(store, current, site));
    for (const line of job.lines) {
      line.action = notes(line.action, false);
      for (const ref of line.photos || []) {
        const match = /^\/api\/photos\/([A-Za-z0-9_-]{1,80})$/.exec(ref);
        ensure(
          match && checkPhoto.get(match[1], job.id, line.equipmentId),
          409,
          'Vérifiez les photos de cette intervention avant le téléchargement.',
        );
      }
      const old = current.lines.find((l) => l.equipmentId === line.equipmentId);
      const swap = old?.replacement;
      if (!swap) continue;
      if (
        !exchangeAllowed(store, user, swap) ||
        !swap.next?.id ||
        !swap.next.serial ||
        !swap.reason ||
        !swap.description
      ) {
        item.reviewBlocked = true;
        continue;
      }
      line.replacement = { description: swap.description, prepared: true };
    }
  }
  return result;
}

// Rejouer les commandes (jamais une durée fournie par le client). Le pointage
// hors connexion reste une déclaration, bornée par deux horodatages du serveur.
function timing(store, job, ticket, events, finish) {
  const end = finish ? finish.at : Date.now();
  ensure(
    Number.isSafeInteger(end) && end >= ticket.issued && end <= Date.now(),
    400,
    'Heure de clôture invalide.',
  );
  let clock = tour.clock(job.timer, []),
    last = ticket.issued;
  const intervals = [];
  for (const event of events) {
    const { at } = v.object(event);
    ensure(Number.isSafeInteger(at) && at >= last && at <= end, 400, 'Vérifiez les heures du chronomètre.');
    last = at;
    if (clock.state === 'running') intervals.push([clock.runningSince, at]);
    try {
      clock = tour.clock(clock, [event]);
    } catch (error) {
      ensure(false, 409, error.message);
    }
  }
  ensure(
    !(events.length || finish) || clock.state !== 'running',
    409,
    'Mettez en pause ou arrêtez le chronomètre avant de synchroniser.',
  );
  if (intervals.length) {
    const running = store.db
      .prepare("SELECT 1 FROM jobs WHERE userId=? AND id<>? AND json_extract(data,'$.timer.state')='running'")
      .get(job.userId, job.id);
    ensure(!running, 409, 'Un autre chronomètre est en marche.');
    const past = store.db
      .prepare('SELECT intervals FROM mobile_tickets WHERE actor=? AND intervals IS NOT NULL AND job<>?')
      .all(job.userId, job.id);
    for (const row of past)
      for (const [a, b] of JSON.parse(row.intervals))
        ensure(
          !intervals.some(([c, d]) => c < b && d > a),
          409,
          'Ces heures chevauchent un autre pointage hors ligne.',
        );
  }
  if (events.length) job.timer = { ...clock, source: 'offline' };
  return intervals;
}

function applyMaterial(store, user, job, pending, lines, log) {
  const ids = new Map();
  for (const raw of pending) {
    const { localId, oldId, catalogId, catalogVersion, kind, name, model, brand, location, serial, reason } =
      v.object(raw);
    v.identifier(localId);
    ensure(!ids.has(localId) && !store.get('equipment', localId), 400, 'Identifiant de matériel en double.');
    if (catalogId) {
      const current = store.get('catalog', v.identifier(catalogId));
      ensure(current && current.version === catalogVersion && current.library?.active !== false, 409, stale);
    }
    const fields = {
      clientId: job.clientId,
      location,
      serial,
      installed: job.date,
      ...(catalogId ? { catalogId } : { kind, name, model, brand }),
    };
    if (oldId) {
      const old = store.get('equipment', v.identifier(oldId));
      ensure(
        old &&
          old.clientId === job.clientId &&
          !old.retiredOn &&
          !old.archivedOn &&
          ![...ids.values()].includes(oldId),
        409,
        stale,
      );
      Object.assign(fields, {
        replaceJobId: job.id,
        replaceEquipmentId: oldId,
        replaceVersion: old.version,
        jobVersion: store.get('jobs', job.id).version,
        replaceReason: reason,
      });
    } else fields.installJobId = job.id;
    const { id } = mutate(store, user, 'equipment', 'POST', null, fields);
    ids.set(localId, id);
    if (!oldId) log('POST', 'equipment', id);
    ensure(
      lines.some((l) => l.equipmentId === (oldId || localId)),
      400,
      'Ligne manquante pour le matériel ajouté.',
    );
  }
  for (const line of lines) if (ids.has(line.equipmentId)) line.equipmentId = ids.get(line.equipmentId);
}

// L’affectation et les droits couvrent aussi le texte affiché à la signature.
// Les références de base, numéros SIM et données internes ne sont pas copiés.
function exchangeAllowed(store, user, swap) {
  return (
    has(store, user, 'remplacer_materiel') &&
    (!(swap.next?.sim || swap.next?.sim2) || has(store, user, 'modifier_cartes_sim'))
  );
}
function checkAttachments(store, user, job, lines, finish) {
  let protectedContent = false;
  for (const old of job.lines) {
    if (old.photos?.length) {
      const sent = lines.find((l) => l.equipmentId === old.equipmentId)?.photos;
      ensure(
        Array.isArray(sent) && old.photos.every((ref, index) => sent[index] === ref),
        409,
        'Les photos de cette visite doivent rester sur leur ligne d’origine.',
      );
      protectedContent = true;
    }
    if (old.replacement && finish) {
      ensure(
        exchangeAllowed(store, user, old.replacement),
        403,
        'Droits insuffisants pour valider le remplacement.',
      );
      ensure(
        lines.some((l) => l.equipmentId === old.equipmentId),
        409,
        stale,
      );
      protectedContent = true;
    }
  }
  if (finish && (protectedContent || finish.reviewed !== undefined))
    ensure(
      typeof finish.reviewed === 'string' && /^[a-f0-9]{64}$/.test(finish.reviewed),
      409,
      'Rouvrez la visite et faites vérifier les travaux et les photos avant la clôture.',
    );
}
function verifyReview(store, id, expected) {
  const done = store.get('jobs', id);
  const photos = [];
  const visible = [];
  for (const line of done.lines) {
    const action = notes(line.action, false);
    // Une note SIM masquée, sans travaux visibles, peut avoir été conservée
    // sur une ligne restée côté serveur. Elle n’est pas signée sur le mobile.
    if (
      !action &&
      notes(line.action, true) &&
      !line.replacement &&
      !line.battery &&
      !line.changes?.length &&
      !line.checks?.length &&
      !line.photos.length
    )
      continue;
    visible.push({ ...line, action });
    photos.push(
      line.photos.map((ref) => {
        const jpeg = require('./photos').jobPhoto(
          store.db,
          ref.slice('/api/photos/'.length),
          id,
          line.equipmentId,
        );
        return digest('data:image/jpeg;base64,' + Buffer.from(jpeg).toString('base64'));
      }),
    );
  }
  const view = tour.reviewContent(
    { ...done, lines: visible },
    done.snapshot.client,
    done.snapshot.equipment,
    done.timer?.elapsedMs,
    photos,
  );
  ensure(
    digest(view) === expected,
    409,
    'Les travaux, le remplacement ou les photos diffèrent de la relecture. Aucun envoi. Faites vérifier le rapport à nouveau.',
  );
}

function synchronize(store, actor, body, security) {
  return store.atomic(() => {
    const user = actor?.role === 'tech' && store.get('users', actor.id);
    ensure(
      user?.active && user.role === 'tech' && has(store, user, 'tournee_hors_ligne'),
      403,
      'Accès à la tournée refusé.',
    );
    const log = (...args) => security?.log(user, ...args);
    tickets(store.db);
    if (body.receipts !== undefined) {
      const match = store.db.prepare('SELECT 1 FROM mobile_tickets WHERE actor=? AND ack=?');
      const accepted = list(body.receipts, 500, 'clôtures').filter((ack) => {
        ensure(typeof ack === 'string' && /^[a-f0-9]{64}$/.test(ack), 400, 'Empreinte invalide.');
        return match.get(user.id, ack);
      });
      return { accepted };
    }
    const token = digest(v.identifier(body.ticket));
    const ticket = store.db.prepare('SELECT * FROM mobile_tickets WHERE token=?').get(token);
    ensure(
      ticket && ticket.actor === user.id && ticket.job === body.id,
      403,
      'Tournée expirée ou accès refusé.',
    );
    const ack = digest(body);
    if (ticket.ack) {
      ensure(ticket.ack === ack, 409, 'Une autre version a déjà été synchronisée.');
      return { ok: true, replayed: true };
    }
    const job = store.get('jobs', ticket.job);
    ensure(job?.userId === user.id, 403, 'Cette visite ne vous est plus attribuée.');
    const site = store.get('clients', job.clientId);
    ensure(
      site &&
        !site.archivedOn &&
        !job.archivedOn &&
        ['active', 'planned'].includes(job.status) &&
        ticket.stamp === stamp(store, job, site),
      409,
      stale,
    );
    const finish = body.finish == null ? null : v.object(body.finish);
    const pending = list(body.pending, 100, 'matériels');
    const events = list(body.events, 250, 'commandes');
    const lines = list(body.lines, 500, 'lignes').map((raw) => {
      const { equipmentId, action, photos, battery, changes, checks } = v.object(raw);
      return {
        equipmentId,
        action: notes(v.text(action, 'Action', 5000), false),
        photos,
        battery,
        changes,
        checks,
      };
    });
    checkAttachments(store, user, job, lines, finish);
    if (finish) {
      if (v.bool(finish.send)) {
        ensure(has(store, user, 'envoyer_rapport_client'), 403, 'Envoi de rapport non autorisé.');
        ensure(
          mailable(store, user, site),
          409,
          'Envoi automatique indisponible. Vérifiez la fiche en ligne.',
        );
      }
    }
    const periods = timing(store, job, ticket, events, finish);
    if (events.length || pending.length) {
      ensure(job.date <= today(), 400, 'Impossible de démarrer une visite future.');
      store.update('jobs', job.id, { ...job, status: 'active' });
      if (events.length) log('timer', 'jobs', job.id);
      applyMaterial(store, user, job, pending, lines, log);
    }
    // Présence commune d’une équipe de chantier : même résultat qu’un pointage en ligne.
    if (store.suite && store.extensions) require('./travaux').offline(store, job, periods);
    // Les notes SIM et les références d’échange ne sortent pas du serveur.
    const current = store.get('jobs', job.id);
    for (const old of current.lines) {
      const hidden = notes(old.action, true);
      if (!hidden && !old.replacement) continue;
      let line = lines.find((l) => l.equipmentId === old.equipmentId);
      if (!line) {
        line = { equipmentId: old.equipmentId };
        lines.push(line);
      }
      if (hidden && has(store, user, 'modifier_cartes_sim'))
        line.action = [line.action, hidden].filter(Boolean).join('\n');
    }
    const { version, clientId, userId, contractId, date, time, duration, type, status } = current;
    const result = mutate(store, user, 'jobs', 'PUT', job.id, {
      version,
      clientId,
      userId,
      contractId,
      date,
      time,
      duration,
      type,
      notes: current.notes,
      status: finish ? 'done' : status,
      summary: body.summary,
      next: body.next,
      lines,
      signature: finish?.signature,
      autoRecipient: finish?.send
        ? has(store, user, 'voir_coordonnees_client')
          ? site.email
          : true
        : undefined,
    });
    if (finish?.reviewed) verifyReview(store, job.id, finish.reviewed);
    log('PUT', 'jobs', job.id);
    for (const swap of result.swaps || []) {
      log('replace', 'equipment', swap.old);
      log('POST', 'equipment', swap.next);
    }
    if (result.followup) log('plan', 'jobs', result.followup);
    if (finish) log('close', 'jobs', job.id);
    if (
      finish &&
      lines.some((l) => Array.isArray(l.checks) && l.checks.some((c) => c.state === 'defaut' && !c.resolved))
    )
      log('sav', 'jobs', job.id);
    if (finish?.signature) {
      store.db
        .prepare("UPDATE receipts SET ink=json_set(ink,'$.at',?,'$.source','offline') WHERE id=?")
        .run(new Date(finish.at).toISOString(), job.id);
      log('signature', 'jobs', job.id);
    }
    store.db
      .prepare('UPDATE mobile_tickets SET ack=?,intervals=? WHERE token=?')
      .run(ack, periods.length ? JSON.stringify(periods) : null, token);
    return { ok: true };
  });
}
async function sync(req, res, store, signedIn, security) {
  ensure(req.method === 'POST', 405, 'Utilisez POST.');
  const before = signedIn(req);
  const body = await readJson(req, 15 * 1024 * 1024);
  const actor = signedIn(req);
  ensure(before.id === actor.id, 403, 'Session modifiée.');
  return json(res, synchronize(store, actor, v.object(body), security));
}
module.exports = { prepare, synchronize, sync };
