// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { gzipSync, gunzipSync } = require('node:zlib');
const lifetime = 30 * 24 * 3600000;
function cache(db, clock = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS route_cache (
   pair TEXT PRIMARY KEY, source TEXT NOT NULL, expires INTEGER NOT NULL, path BLOB NOT NULL
 );
 CREATE INDEX IF NOT EXISTS route_expiry ON route_cache(expires)`);
  const drop = db.prepare('DELETE FROM route_cache WHERE expires<=?');
  const load = db.prepare('SELECT path FROM route_cache WHERE pair=? AND source=? AND expires>?');
  const store = db.prepare('INSERT OR REPLACE INTO route_cache(pair,source,expires,path) VALUES(?,?,?,?)');
  const purge = () => drop.run(clock());
  purge();
  const timer = setInterval(() => {
    try {
      purge();
    } catch {
      /* Une entrée expirée reste illisible même si la base est occupée. */
    }
  }, 3600000);
  timer.unref();
  const pending = new Map();
  return {
    // Les consultations simultanées d'une même paire partagent le calcul, jamais la session.
    share(key, calculate) {
      if (!pending.has(key))
        pending.set(
          key,
          calculate().finally(() => pending.delete(key)),
        );
      return pending.get(key);
    },
    purge,
    stop: () => clearInterval(timer),
    get(pair, source) {
      const row = load.get(pair, source, clock());
      if (!row) return;
      try {
        return JSON.parse(gunzipSync(row.path, { maxOutputLength: 8 * 1024 * 1024 }));
      } catch {
        return;
      }
    },
    set(pair, source, leg) {
      if (leg.path && !leg.estimated)
        store.run(pair, source, clock() + lifetime, gzipSync(JSON.stringify(leg)));
    },
  };
}
module.exports = { cache, lifetime };
