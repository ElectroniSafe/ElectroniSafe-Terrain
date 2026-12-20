// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const v = require('./validation');
const { ensure } = v;
const { randomUUID } = require('node:crypto');
const vault = require('./coffre');
const { decode } = require('./photos');

const normalize = (s) => s.normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
const unitKey = (row) => row.kind + ':' + normalize(row.ref);

// Une même référence peut être utilisée sur plusieurs matériels, une seule fois
// par type et par ligne. Le navigateur n’envoie ni sous-total ni alerte.
function units(value, plan = false) {
  if (value === undefined) return [];
  ensure(
    Array.isArray(value) && value.length <= 8,
    400,
    'Indiquez au maximum huit références par équipement.',
  );
  const seen = new Set();
  return value.map((row) => {
    v.object(row);
    const unit = {
      kind: v.choice(row.kind, ['pile', 'batterie'], 'Type d’alimentation'),
      ref: v.text(row.ref, 'Référence', 80, true).replace(/\s+/g, ' '),
      qty: v.number(row.qty, 1, 99, 'Quantité'),
    };
    if (plan) {
      unit.months = v.number(row.months === undefined ? 0 : row.months, 0, 240, 'Durée en mois');
      for (const field of ['autonomyMonths', 'replacementMonths']) {
        if (row[field] !== undefined) {
          const n = v.number(row[field], 0, 240, 'Durée du constructeur en mois');
          if (n) unit[field] = n;
        }
      }
      if (row.source !== undefined || unit.autonomyMonths || unit.replacementMonths) {
        const source = v.text(
          row.source,
          'Source documentaire de la référence',
          500,
          !!(unit.autonomyMonths || unit.replacementMonths),
        );
        if (source) {
          ensure(
            /[\p{L}\d]/u.test(source) && !/[\p{Cc}\p{Cf}]/u.test(source),
            400,
            'Source documentaire invalide.',
          );
          unit.source = source;
        }
      }
    }
    const key = unitKey(unit);
    ensure(!seen.has(key), 400, 'Regroupez les quantités de la même référence sur une seule ligne.');
    seen.add(key);
    return unit;
  });
}
function sheetFields(value) {
  const sheet = v.object(value);
  const description = v.text(sheet.description, 'Descriptif technique', 5000);
  const url = v.text(sheet.url, 'Lien constructeur', 1000);
  if (url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {}
    ensure(
      /^https:\/\/[^/?#\\@]+(?:[/?#]|$)/i.test(url) &&
        !/[\p{Cc}\p{Cf}\\\s]/u.test(url) &&
        parsed?.protocol === 'https:' &&
        parsed.hostname &&
        !parsed.username &&
        !parsed.password,
      400,
      'Indiquez un lien HTTPS sans identifiants.',
    );
  }
  return { description, url };
}
function modelFields(body, existing) {
  const entry = {
    kind: v.choice(body.kind, ['Alarme', 'Vidéo', 'Autre'], 'Famille'),
    name: v.text(body.name, 'Nom du matériel', 180, true),
    brand: v.text(body.brand, 'Marque'),
    model: v.text(body.model, 'Référence du modèle'),
    power: units(body.power ?? existing?.power, true),
    photo: existing?.photo || '',
  };
  const sheet = body.sheet === undefined ? existing?.sheet : body.sheet;
  if (sheet !== undefined) entry.sheet = sheetFields(sheet);
  return entry;
}
function catalogEntry(store, body, existing) {
  ensure(
    !existing?.library && body.library === undefined,
    403,
    'Les modèles fournisseur sont gérés par le responsable dans les bibliothèques.',
  );
  const entry = modelFields(body, existing);
  if (entry.model) {
    const duplicate = store
      .list('catalog')
      .some(
        (o) =>
          o.id !== existing?.id &&
          normalize(o.brand) === normalize(entry.brand) &&
          normalize(o.model) === normalize(entry.model),
      );
    ensure(!duplicate, 409, 'Cette marque et cette référence figurent déjà dans le catalogue.');
  }
  return entry;
}
function replacePhoto(db, id, previous, photo) {
  const old = db.prepare('SELECT id FROM catalog_images WHERE catalogId=?').get(id);
  if (old) {
    db.prepare('DELETE FROM catalog_images WHERE id=?').run(old.id);
    vault.markRemoved(db, old.id);
  }
  if (!photo) return '';
  const jpeg = decode(photo);
  ensure(jpeg.length <= 220 * 1024, 413, 'La miniature dépasse 220 Kio.');
  const key = randomUUID();
  db.prepare('INSERT INTO catalog_images (id,catalogId,jpeg) VALUES (?,?,?)').run(
    key,
    id,
    vault.writePhoto(db, key, jpeg),
  );
  return '/api/catalog/' + id + '/photo?v=' + ((previous?.version || 0) + 1);
}
function catalog(store, body, id, existing) {
  const model = catalogEntry(store, body, existing);
  if (body.photo !== undefined && body.photo !== model.photo) {
    ensure(typeof body.photo === 'string', 400, 'Photo de modèle invalide.');
    model.photo = replacePhoto(store.db, id, existing, body.photo);
  }
  return model;
}
function readImage(db, id) {
  const row = db.prepare('SELECT id,jpeg FROM catalog_images WHERE catalogId=?').get(id);
  ensure(row, 404, 'Image du catalogue introuvable.');
  return vault.photoBytes(db, row.id, row.jpeg);
}
function remove(store, id) {
  ensure(!store.get('catalog', id)?.library, 403, 'Désactivez ce modèle dans la bibliothèque.');
  ensure(
    !store.db.prepare("SELECT 1 FROM equipment WHERE json_extract(data,'$.catalogId')=? LIMIT 1").get(id),
    409,
    'Ce modèle est utilisé par le parc installé ou son historique.',
  );
  ensure(
    !store.db
      .prepare(
        `SELECT 1 FROM jobs j, json_each(j.data,'$.lines') l
   WHERE json_extract(j.data,'$.status')<>'done' AND json_extract(l.value,'$.replacement.next.catalogId')=? LIMIT 1`,
      )
      .get(id),
    409,
    'Un remplacement en attente utilise ce modèle.',
  );
  replacePhoto(store.db, id, null, '');
}
function equipment(store, body, previous, today) {
  const raw = body.catalogId === undefined ? previous?.catalogId || '' : body.catalogId;
  const catalogId = raw === '' ? '' : v.identifier(raw);
  const model = catalogId && store.get('catalog', catalogId);
  ensure(!catalogId || model, 400, 'Modèle inconnu. Actualisez le catalogue.');
  const defaults = model
    ? { kind: model.kind, name: model.name, model: model.model, brand: model.brand }
    : {};
  const result = v.equipment({ ...defaults, ...body });
  const retained = previous && previous.catalogId === catalogId;
  ensure(
    retained || model?.library?.active !== false,
    409,
    'Ce modèle fournisseur est désactivé. Choisissez un autre modèle.',
  );
  if (model?.library)
    ensure(
      normalize(model.brand) === normalize(result.brand) &&
        normalize(model.model) === normalize(result.model) &&
        result.kind === model.kind,
      409,
      'Cette référence fournisseur ne correspond pas au matériel.',
    );
  result.power = units(
    body.power !== undefined ? body.power : retained ? previous.power : model?.power,
    true,
  );
  // La fiche installée garde les durées documentées constatées à la pose.
  // Le seuil local et la quantité restent propres à l'appareil.
  if (model?.library) {
    const origin = retained ? previous.power : model.power;
    for (const unit of result.power) {
      const source = origin?.find((u) => unitKey(u) === unitKey(unit));
      for (const k of ['source', 'autonomyMonths', 'replacementMonths']) {
        if (source?.[k]) unit[k] = source[k];
        else delete unit[k];
      }
    }
  }
  result.catalogId = catalogId;
  numbers(result, body, previous);
  if (previous?.replaces) result.replaces = previous.replaces;
  result.accumulator = v.day(body.accumulator === undefined ? previous?.accumulator : body.accumulator);
  if (body.battery === undefined && previous) result.battery = previous.battery || '';
  ensure(
    !result.battery || result.battery <= today,
    400,
    'La date de changement des piles ne peut pas être future.',
  );
  ensure(
    !result.accumulator || result.accumulator <= today,
    400,
    'La date de changement des batteries ne peut pas être future.',
  );
  if (result.serial && (!previous || normalize(previous.serial) !== normalize(result.serial))) {
    const duplicate = store
      .where('SELECT * FROM equipment WHERE clientId=?', result.clientId)
      .some((o) => o.id !== previous?.id && o.serial && normalize(o.serial) === normalize(result.serial));
    ensure(!duplicate, 409, 'Ce numéro de série existe déjà sur ce site. Vérifiez le matériel scanné.');
  }
  return result;
}
function attach(store, me, installJobId, item, id) {
  require('./droits').requireRight(store, me, 'ajouter_materiel_en_visite');
  const job = store.get('jobs', v.identifier(installJobId));
  ensure(
    job && job.clientId === item.clientId && (me.role === 'admin' || job.userId === me.id),
    403,
    'Intervention incompatible avec ce site ou ce compte.',
  );
  ensure(job.status === 'active', 409, 'Cette intervention n’est plus en cours.');
  ensure(job.lines.length < 500, 409, 'Limite de 500 lignes par intervention atteinte.');
  job.lines.push({
    equipmentId: id,
    action: 'Installation du matériel.',
    photos: [],
    battery: false,
    changes: [],
  });
  store.update('jobs', job.id, job);
  require('./stocks').installed(store, job.id, id);
  return job.id;
}
function parseLine(raw, line) {
  if (raw.changes === undefined) return;
  line.changes = units(raw.changes);
  if (line.changes.length || !line.battery) line.battery = line.changes.some((u) => u.kind === 'pile');
}
// Les dernières dates sont des repères. La quantité réellement consommée se
// trouve exclusivement dans les lignes archivées, y compris pour les reprises.
function record(store, job) {
  for (const line of job.lines) {
    if (!line.battery && !line.changes?.length) continue;
    const item = store.get('equipment', line.equipmentId);
    const dates = {};
    for (const [kind, column] of [
      ['pile', 'battery'],
      ['batterie', 'accumulator'],
    ]) {
      if (!(kind === 'pile' && line.battery) && !line.changes?.some((u) => u.kind === kind)) continue;
      const before = item[column];
      // La date générale n’est attribuable à une référence que s’il n’y en a qu’une.
      const refs = item.power?.filter((p) => p.kind === kind) || [];
      if (
        before &&
        before < job.date &&
        refs.length === 1 &&
        line.changes?.some((u) => unitKey(u) === unitKey(refs[0]))
      )
        dates[kind] = before;
      if (!before || before < job.date) item[column] = job.date;
    }
    if (Object.keys(dates).length) line.previousDates = dates;
    store.update('equipment', item.id, item);
  }
}

function describe(item) {
  return [item.name, item.brand, item.model, item.serial && 'n° ' + item.serial].filter(Boolean).join(' ');
}
function reserve(store, me, body, id) {
  require('./droits').requireRight(store, me, 'remplacer_materiel');
  if (body.sim || body.sim2) require('./droits').requireRight(store, me, 'modifier_cartes_sim');
  const job = store.get('jobs', v.identifier(body.replaceJobId));
  const old = store.get('equipment', v.identifier(body.replaceEquipmentId));
  ensure(
    job &&
      old &&
      job.clientId === old.clientId &&
      job.clientId === body.clientId &&
      (me.role === 'admin' || job.userId === me.id),
    403,
    'Intervention ou matériel inaccessible.',
  );
  ensure(
    !old.retiredOn &&
      job.status === 'active' &&
      job.version === body.jobVersion &&
      old.version === body.replaceVersion,
    409,
    'Le matériel ou la visite a changé. Rechargez la visite avant de continuer.',
  );
  const next = equipment(store, { ...body, installed: job.date }, null, job.date);
  ensure(next.serial, 400, 'Saisissez ou scannez le numéro de série du nouveau matériel.');
  const reason = v.text(body.replaceReason, 'Motif', 250, true);
  const conflict = store.db
    .prepare(
      `SELECT 1 FROM jobs j, json_each(j.data, '$.lines') l
   WHERE j.clientId=? AND json_extract(j.data, '$.status')<>'done'
   AND json_extract(l.value,'$.replacement') IS NOT NULL
   AND json_extract(l.value,'$.equipmentId')=? LIMIT 1`,
    )
    .get(job.clientId, old.id);
  ensure(!conflict, 409, 'Un remplacement est déjà prévu pour cet appareil.');
  ensure(
    !job.lines.some((l) => l.replacement && normalize(l.replacement.next.serial) === normalize(next.serial)),
    409,
    'Ce numéro de série a déjà été saisi pour un remplacement.',
  );
  let line = job.lines.find((l) => l.equipmentId === old.id);
  if (!line) {
    ensure(job.lines.length < 500, 409, 'Limite de 500 lignes par intervention atteinte.');
    line = { equipmentId: old.id, action: '', photos: [], changes: [], battery: false };
    job.lines.push(line);
  }
  const zone = old.location ? ' (' + old.location + ')' : '';
  const moved = next.location && old.location !== next.location ? ' (' + next.location + ')' : '';
  line.replacement = {
    next: { ...next, id },
    version: old.version,
    reason,
    description:
      'Remplacement de « ' +
      describe(old) +
      ' »' +
      zone +
      ' par « ' +
      describe(next) +
      ' »' +
      moved +
      '.\nMotif du retrait — ' +
      reason,
  };
  store.update('jobs', job.id, job);
  return { id, prepared: job.id };
}
// Conserver côté serveur le lien préparé. Les autres écritures sur le brouillon
// ne peuvent ni usurper un numéro de série ni retirer silencieusement le lien.
function restorePending(job, existing, body) {
  const pending = (existing?.lines || []).filter((l) => l.replacement);
  const cancel = body.cancelReplacement;
  if (cancel !== undefined)
    ensure(
      job.status === 'active' &&
        pending.some((l) => l.equipmentId === cancel) &&
        existing.version === body.version,
      409,
      'Remplacement introuvable ou brouillon modifié.',
    );
  for (const former of pending) {
    ensure(
      existing.clientId === job.clientId && job.status !== 'planned' && existing.date === job.date,
      409,
      'Annulez d’abord les remplacements pour déplacer cette visite.',
    );
    const line = job.lines.find((l) => l.equipmentId === former.equipmentId);
    if (cancel === former.equipmentId) {
      if (line && !line.action && !line.photos.length && !line.changes?.length && !line.battery)
        job.lines = job.lines.filter((l) => l !== line);
      continue;
    }
    ensure(line, 409, 'Rouvrez la visite pour vérifier les remplacements préparés.');
    line.replacement = former.replacement;
  }
}
function complete(store, job, jobId) {
  for (const line of job.lines) {
    const swap = line.replacement;
    if (!swap) continue;
    const old = store.get('equipment', line.equipmentId);
    ensure(
      old && !old.retiredOn && old.version === swap.version && old.clientId === job.clientId,
      409,
      'Équipement modifié. Annulez puis préparez à nouveau son remplacement.',
    );
    const conflict = store.db
      .prepare(
        `SELECT 1 FROM jobs j, json_each(j.data,'$.lines') l
      WHERE j.id<>? AND j.clientId=? AND json_extract(j.data,'$.status')<>'done'
      AND json_extract(l.value,'$.equipmentId')=? LIMIT 1`,
      )
      .get(jobId, job.clientId, old.id);
    ensure(
      !conflict,
      409,
      'Cet équipement figure sur une autre intervention ouverte. Finalisez-la ou retirez sa ligne avant de le remplacer.',
    );
    const next = equipment(store, swap.next, null, job.date);
    const id = swap.next.id;
    store.insert('equipment', { ...next, replaces: old.id }, id);
    swap.next = masked(swap.next);
    store.update('equipment', old.id, { ...old, retiredOn: job.date, retiredJob: jobId, replacedBy: id });
  }
}

function iccid(value) {
  const n = v.text(value, 'N° de carte SIM', 36).replace(/[\s-]/g, '');
  ensure(!n || /^\d{10,22}$/.test(n), 400, 'Le numéro imprimé sur la SIM doit comporter 10 à 22 chiffres.');
  return n;
}
function numbers(item, body, previous) {
  for (const key of ['sim', 'sim2']) item[key] = iccid(body[key] === undefined ? previous?.[key] : body[key]);
  ensure(!item.sim || item.sim !== item.sim2, 400, 'Les deux cartes SIM doivent être différentes.');
}
function masked(item) {
  const safe = { ...item };
  for (const key of ['sim', 'sim2']) if (safe[key]) safe[key] = '•••• ' + safe[key].slice(-4);
  return safe;
}
function changeSim(store, me, id, body) {
  require('./droits').requireRight(store, me, 'modifier_cartes_sim');
  const item = store.get('equipment', id);
  const job = store.get('jobs', v.identifier(body.jobId));
  ensure(
    job && item && job.clientId === item.clientId && (me.role === 'admin' || job.userId === me.id),
    403,
    'Intervention incompatible avec cet équipement.',
  );
  ensure(
    job.status === 'active' &&
      !item.retiredOn &&
      item.version === body.version &&
      job.version === body.jobVersion,
    409,
    'Équipement ou visite modifié. Rouvrez l’intervention.',
  );
  const changed = { ...item };
  numbers(changed, body, item);
  const notes = [];
  for (const key of ['sim', 'sim2']) {
    if (changed[key] === (item[key] || '')) continue;
    const label = key === 'sim' ? 'SIM 1' : 'SIM 2';
    notes.push(
      changed[key] ? label + ' enregistrée (fin ' + changed[key].slice(-4) + ').' : label + ' retirée.',
    );
  }
  ensure(notes.length, 400, 'Aucune carte SIM modifiée.');
  let line = job.lines.find((l) => l.equipmentId === id);
  if (!line) {
    ensure(job.lines.length < 500, 409, 'Limite de 500 lignes par intervention atteinte.');
    line = { equipmentId: id, action: '', photos: [], changes: [], battery: false };
    job.lines.push(line);
  }
  ensure(!line.replacement, 409, 'Renseignez la carte SIM sur l’appareil de remplacement.');
  line.action = v.text([line.action, ...notes].filter(Boolean).join('\n'), 'Action', 5000);
  store.update('equipment', id, changed);
  store.update('jobs', job.id, job);
}
module.exports = {
  modelFields,
  catalog,
  remove,
  readImage,
  equipment,
  attach,
  parseLine,
  record,
  reserve,
  restorePending,
  complete,
  masked,
  changeSim,
};
