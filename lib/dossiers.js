// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID } = require('node:crypto');
const { ensure, object, identifier, number } = require('./validation');
const { localDay, plus } = require('./conservation');
const present = (s) =>
  !!s.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='extension_records' AND type='table'").get();
function init(s) {
  s.db.exec(`CREATE TABLE IF NOT EXISTS extension_records(
 id TEXT PRIMARY KEY, domain TEXT NOT NULL, kind TEXT NOT NULL, clientId TEXT REFERENCES clients(id) ON DELETE CASCADE,
 data TEXT NOT NULL CHECK(json_valid(data)), version INTEGER NOT NULL DEFAULT 1, expires TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS extension_kind ON extension_records(domain,kind,clientId);
 CREATE INDEX IF NOT EXISTS extension_expiry ON extension_records(expires);
 CREATE TRIGGER IF NOT EXISTS extension_visit AFTER DELETE ON jobs BEGIN
 DELETE FROM extension_records WHERE domain='parc' AND json_extract(data,'$.jobId')=OLD.id; END;
 CREATE TRIGGER IF NOT EXISTS extension_unlink AFTER UPDATE OF data ON clients
 WHEN NEW.customerId IS NOT OLD.customerId OR json_extract(NEW.data,'$.archivedOn') IS NOT NULL
 BEGIN DELETE FROM extension_records WHERE clientId=NEW.id; END;`);
}
function records(s, domain) {
  identifier(domain);
  if (!present(s)) init(s);
  const pack = (data) => {
    const { id, version, expires, clientId, ...content } = object(data);
    const json = JSON.stringify(content);
    ensure(Buffer.byteLength(json) <= 3 * 1024 * 1024, 413, 'Dossier trop volumineux.');
    return json;
  };
  const unpack = (row) =>
    row
      ? {
          ...JSON.parse(row.data),
          id: row.id,
          version: row.version,
          expires: row.expires,
          clientId: row.clientId || '',
        }
      : null;
  const expiration = (days) => plus(localDay(), 0, number(days ?? 365, 1, 3650, 'Durée de conservation'));
  function list(kind, clientId) {
    const args = [domain, identifier(kind), localDay()];
    if (clientId !== undefined) args.push(identifier(clientId));
    return s.db
      .prepare(
        'SELECT * FROM extension_records WHERE domain=? AND kind=? AND expires>?' +
          (clientId !== undefined ? ' AND clientId=?' : '') +
          ' ORDER BY rowid',
      )
      .all(...args)
      .map(unpack);
  }
  function get(kind, id) {
    return unpack(
      s.db
        .prepare('SELECT * FROM extension_records WHERE domain=? AND kind=? AND id=? AND expires>?')
        .get(domain, identifier(kind), identifier(id), localDay()),
    );
  }
  function insert(kind, data, { clientId = '', days } = {}) {
    const id = randomUUID();
    if (clientId) {
      const c = s.get('clients', identifier(clientId));
      ensure(c && !c.archivedOn, 409, 'Site fermé ou absent.');
    }
    s.db
      .prepare('INSERT INTO extension_records(id,domain,kind,clientId,data,expires) VALUES (?,?,?,?,?,?)')
      .run(id, domain, identifier(kind), clientId || null, pack(data), expiration(days));
    return id;
  }
  function change(kind, id, version, values) {
    const sql = values
      ? 'UPDATE extension_records SET data=?,expires=?,version=version+1'
      : 'DELETE FROM extension_records';
    const r = s.db
      .prepare(sql + ' WHERE domain=? AND kind=? AND id=? AND version=? AND expires>?')
      .run(
        ...(values || []),
        domain,
        identifier(kind),
        identifier(id),
        number(version, 1, 2147483647, 'Version'),
        localDay(),
      );
    ensure(r.changes === 1, 409, 'Dossier modifié ou expiré. Rechargez la page.');
    return id;
  }
  return {
    get,
    list,
    insert,
    update: (kind, id, version, data, { days } = {}) =>
      change(kind, id, version, [pack(data), expiration(days)]),
    remove: (kind, id, version) => change(kind, id, version),
  };
}
module.exports = { records, init, present };
