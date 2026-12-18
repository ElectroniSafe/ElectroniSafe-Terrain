'use strict';
const { randomUUID } = require('node:crypto');
const { calendar, amountCents } = require('../public/temps');
const { ensure, identifier, day, number, bool, choice } = require('./validation');

const changedRules = new WeakSet();

// Conversion transactionnelle à l’ouverture. json_insert garde un tarif horaire déjà
// renseigné. Les versions, les durées et les montants des rapports restent inchangés.
function migrate(db) {
  for (const table of ['contracts', 'jobs']) {
    db.exec(`UPDATE ${table}
      SET data = json_remove(
        json_insert(data, '$.hourlyRate', round(json_extract(data, '$.minuteRate') * 60, 2)),
        '$.minuteRate')
      WHERE json_type(data, '$.minuteRate') IS NOT NULL`);
  }
}

function rate(value) {
  const n = number(value, 0, 6_000_000, 'Tarif horaire HT', false);
  const cents = Math.round(n * 100);
  ensure(Math.abs(n * 100 - cents) < 1e-7, 400, 'Précisez le tarif au centime près.');
  return cents / 100;
}

// Une modification de paiement ou de tarifs seule ne recrée pas une visite
// délibérément supprimée. Le marqueur reste local à la transaction.
function contract(record, body, existing) {
  record.hourlyRate = rate(body.hourlyRate ?? existing?.hourlyRate ?? 0);
  record.automatic = bool(body.automatic, existing?.automatic ?? false);
  if (!record.automatic) return;
  ensure(record.visits >= 1, 400, 'Prévoyez au moins une visite annuelle.');
  record.firstVisit = day(body.firstVisit ?? existing?.firstVisit ?? record.start, true);
  ensure(
    record.firstVisit >= record.start && record.firstVisit <= record.end,
    400,
    'La première visite doit tomber pendant le contrat.',
  );
  record.visitUserId = identifier(body.visitUserId ?? existing?.visitUserId);
  record.visitTime = body.visitTime ?? existing?.visitTime ?? '09:00';
  ensure(
    typeof record.visitTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(record.visitTime),
    400,
    'Heure de visite invalide.',
  );
  record.visitDuration = number(
    body.visitDuration ?? existing?.visitDuration ?? 60,
    1,
    1440,
    'Durée de visite',
  );
  if (
    ['automatic', 'start', 'end', 'visits', 'firstVisit', 'visitUserId', 'visitTime', 'visitDuration'].some(
      (key) => record[key] !== existing?.[key],
    )
  )
    changedRules.add(record);
}

// Appel obligatoire dans la même transaction SQLite que la création du
// contrat. Si une seule visite est en conflit, toutes les écritures échouent.
function plan(store, id, record, checkSchedule, today) {
  if (!record.automatic || !changedRules.has(record)) return [];
  const user = store.get('users', record.visitUserId);
  ensure(user?.active, 400, 'Choisissez un intervenant actif pour les visites.');
  const linked = store.where('SELECT * FROM jobs WHERE contractId=?', id);
  const { dates, error } = calendar(record, linked, today);
  ensure(!error, 400, error);
  return dates.map((date) => {
    const ref = randomUUID();
    const job = {
      clientId: record.clientId,
      userId: user.id,
      contractId: id,
      type: 'Maintenance',
      status: 'planned',
      date,
      time: record.visitTime,
      duration: record.visitDuration,
      hourlyRate: record.hourlyRate,
      notes: '',
      summary: '',
      lines: [],
      next: '',
    };
    try {
      checkSchedule(store, job, ref);
    } catch (e) {
      if (e.status !== 409) throw e;
      ensure(
        false,
        409,
        `Conflit le ${date.split('-').reverse().join('/')} à ${job.time}. Modifiez le créneau ou le technicien. Aucune visite ajoutée.`,
      );
    }
    store.insert('jobs', job, ref);
    return ref;
  });
}

function checkBusy(store, job, id) {
  const other = store.db
    .prepare(
      `SELECT 1 FROM jobs WHERE userId=? AND id<>?
      AND json_extract(data, '$.timer.state')='running' LIMIT 1`,
    )
    .get(job.userId, id || '');
  ensure(
    !other,
    409,
    'Un autre chronomètre est en marche pour cet intervenant. Mettez-le en pause avant de continuer.',
  );
}

// Le navigateur ne fournit ni durée, ni date de démarrage, ni montant.
// Toutes les bornes temporelles sont prises côté serveur.
function job(store, me, record, body, existing, linked) {
  const oldRate = existing?.hourlyRate ?? 0;
  if (me.role === 'tech')
    ensure(
      body.hourlyRate === undefined ||
        (existing &&
          body.hourlyRate === oldRate &&
          require('./droits').has(store, me, 'voir_tarifs_montants')),
      403,
      'Modification de tarif interdite.',
    );
  const defaultRate =
    existing && existing.contractId === record.contractId ? oldRate : (linked?.hourlyRate ?? 0);
  record.hourlyRate = rate(me.role === 'admin' ? (body.hourlyRate ?? defaultRate) : defaultRate);
  const prev = existing?.timer;
  const started = existing?.status === 'active';
  if (record.status === 'done' && record.hourlyRate) {
    ensure(prev, 409, 'Démarrez le chronomètre avant de clôturer cette intervention au tarif horaire.');
  }
  if (started) {
    ensure(record.status !== 'planned', 409, 'Impossible de replanifier une intervention en cours.');
    ensure(
      record.hourlyRate === oldRate && record.contractId === existing.contractId,
      409,
      'Le tarif et la prise en charge sont figés au démarrage.',
    );
    ensure(
      !prev?.runningSince || record.userId === existing.userId,
      409,
      'Mettez en pause le chronomètre avant de changer d’intervenant.',
    );
  }
  const action = body.timerAction;
  if (action !== undefined) {
    choice(action, ['pause', 'resume', 'start', 'stop'], 'Commande du chronomètre');
    ensure(started && record.status === 'active', 409, 'Cette commande nécessite une intervention en cours.');
    ensure(body.version === existing.version, 409, 'Rechargez la fiche avant de modifier le chronomètre.');
  }
  if (record.status === 'planned') return;
  const time = Date.now();
  const t = prev ? { ...prev } : { elapsedMs: 0, runningSince: null, state: 'idle' };
  if (action === 'pause') ensure(t.state === 'running', 409, 'Ce chronomètre ne tourne pas.');
  if (action === 'stop')
    ensure(['running', 'paused'].includes(t.state), 409, 'Ce chronomètre est déjà arrêté.');
  if (action === 'start') ensure(t.state === 'idle', 409, 'Ce chronomètre a déjà démarré.');
  if (action === 'resume') ensure(t.state === 'paused', 409, 'Ce chronomètre n’est pas en pause.');
  if (record.status === 'active' && (!started || action === 'resume' || action === 'start')) {
    checkBusy(store, record, existing?.id);
    t.state = 'running';
    t.runningSince = time;
  }
  if (t.state === 'running' && time < t.runningSince)
    ensure(false, 409, 'Vérifiez l’heure du serveur avant de reprendre le décompte.');
  if (action === 'pause' || action === 'stop' || record.status === 'done') {
    if (t.state === 'running') t.elapsedMs += time - t.runningSince;
    t.runningSince = null;
    t.state = action === 'pause' ? 'paused' : 'stopped';
  }
  if (t.state === 'idle' || (!prev && record.status === 'done')) return;
  const ms = t.elapsedMs + (t.state === 'running' ? time - t.runningSince : 0);
  t.billedMinutes = record.hourlyRate ? Math.ceil(ms / 60000) : 0;
  t.amountCents = amountCents(record.hourlyRate, t.billedMinutes);
  ensure(Number.isSafeInteger(t.amountCents), 400, 'Montant du décompte trop élevé.');
  record.timer = t;
}

function redact(job) {
  delete job.hourlyRate;
  delete job.minuteRate;
  if (job.timer) delete job.timer.amountCents;
}
module.exports = { migrate, contract, plan, job, redact };
