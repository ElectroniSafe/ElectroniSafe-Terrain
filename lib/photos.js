// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const vault = require('./coffre');
const { randomUUID } = require('node:crypto');
const { ensure } = require('./validation');

const prefix = '/api/photos/';
const dataUrl = 'data:image/jpeg;base64,';
const byteLimit = 2 * 1024 * 1024;

// Les clichés sont réencodés par le navigateur. Retirer aussi les blocs
// de métadonnées (EXIF, XMP, commentaires) avant le premier flux de pixels.
function decode(photo) {
  const invalid = 'Image JPEG invalide.';
  ensure(typeof photo === 'string' && photo.startsWith(dataUrl), 400, invalid);
  const bytes = Buffer.from(photo.slice(dataUrl.length), 'base64');
  ensure(bytes.length <= byteLimit, 413, 'Photo trop lourde (2 Mio maximum).');
  ensure(
    bytes.length >= 12 && bytes.readUInt16BE() === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9,
    400,
    invalid,
  );

  const parts = [bytes.subarray(0, 2)];
  let frame = false;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    ensure(bytes[offset] === 255, 400, invalid);
    const marker = bytes[offset + 1];
    const size = bytes.readUInt16BE(offset + 2);
    const end = offset + size + 2;
    ensure(size >= 2 && end <= bytes.length, 400, invalid);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      ensure(
        size >= 8 && bytes.readUInt16BE(offset + 5) * bytes.readUInt16BE(offset + 7) <= 24_000_000,
        400,
        'Définition de la photo trop élevée.',
      );
      frame = true;
    }
    if (marker === 0xda && frame) {
      parts.push(bytes.subarray(offset));
      return Buffer.concat(parts);
    }
    if (marker !== 0xfe && !(marker >= 0xe1 && marker <= 0xef)) {
      parts.push(bytes.subarray(offset, end));
    }
    offset = end;
  }
  ensure(false, 400, invalid);
}

function savePhotos(db, jobId, lines) {
  const existing = new Map(
    db
      .prepare('SELECT id,equipmentId FROM photos WHERE jobId=?')
      .all(jobId)
      .map((row) => [prefix + row.id, row]),
  );
  const save = db.prepare('INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,?,?,?)');
  for (const line of lines) {
    line.photos = line.photos.map((photo) => {
      if (existing.has(photo)) {
        ensure(
          existing.get(photo).equipmentId === line.equipmentId,
          403,
          'Mauvais matériel pour cette photo.',
        );
        existing.delete(photo);
        return photo;
      }
      const jpeg = decode(photo);
      const id = randomUUID();
      save.run(id, jobId, line.equipmentId, vault.writePhoto(db, id, jpeg));
      return prefix + id;
    });
  }
  for (const { id } of existing.values()) {
    db.prepare('DELETE FROM photos WHERE id=?').run(id);
    vault.markRemoved(db, id);
  }
}

// Même dans un rapport autorisé, une référence ne peut pas importer la photo
// d’une autre visite ou d’une autre ligne de matériel.
function jobPhoto(db, id, jobId, equipmentId) {
  const row = db.prepare('SELECT jobId,equipmentId,jpeg FROM photos WHERE id=?').get(id);
  ensure(row, 404, 'Photo introuvable.');
  ensure(row.jobId === jobId && row.equipmentId === equipmentId, 403, 'Accès refusé.');
  return vault.photoBytes(db, id, row.jpeg);
}

function readPhoto(store, user, id) {
  const ref = store.db.prepare('SELECT jobId,equipmentId FROM photos WHERE id=?').get(id);
  const job = ref && store.get('jobs', ref.jobId);
  ensure(job, 404, 'Photo introuvable.');
  const site = store.get('clients', job.clientId);
  ensure(
    user?.active !== false && (user?.role === 'admin' || (user?.role === 'tech' && site && !site.archivedOn)),
    403,
    'Accès refusé.',
  );
  // La lecture du planning d’équipe ne donne pas accès aux clichés en cours.
  const allowed =
    job.status === 'done'
      ? require('./droits').canReadJob(store, user, job)
      : user.role === 'admin' || (user.role === 'tech' && !job.archivedOn && user.id === job.userId);
  ensure(allowed, 403, 'Accès refusé.');
  return jobPhoto(store.db, id, job.id, ref.equipmentId);
}

module.exports = { readPhoto, jobPhoto, savePhotos, decode };
