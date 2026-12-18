// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { ensure, number, object, text } = require('./validation');

// Les fiches utilisateurs et les réglages partagés sont exportables. Garder les
// coordonnées personnelles à part, sans le texte de la recherche d'adresse.
const prefix = 'depart.v1.';
function position(input) {
  const b = object(input);
  const lat = number(b.lat, -90, 90, 'Latitude', false);
  const lng = number(b.lng, -180, 180, 'Longitude', false);
  const country = text(b.country ?? 'FR', 'Pays', 2, true).toUpperCase();
  ensure(/^[A-Z]{2}$/.test(country), 400, 'Pays invalide.');
  return { country, lat, lng };
}
function configured(s) {
  return s.db
    .prepare('SELECT key FROM settings WHERE key GLOB ?')
    .all(prefix + '*')
    .map(({ key }) => key.slice(prefix.length));
}
function read(s, id) {
  const value = s.setting(prefix + id);
  return value ? JSON.parse(value) : null;
}
function save(s, id, value) {
  const key = prefix + id;
  if (value === undefined) return;
  if (value === null) {
    if (s.db.prepare('DELETE FROM settings WHERE key=?').run(key).changes) return 'depart-retire';
    return;
  }
  const encoded = JSON.stringify(position(value));
  if (encoded === s.setting(key)) return;
  s.set(key, encoded);
  return 'depart-personnel';
}
module.exports = { position, configured, read, save };
