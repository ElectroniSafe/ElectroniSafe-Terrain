'use strict';
const { ensure, text, identifier, client, number } = require('./validation');
// Compatibilité v0.1 : clients est la table des sites, customerId lie au donneur d’ordre.
function migrate(db) {
  if (
    !db
      .prepare('PRAGMA table_xinfo(clients)')
      .all()
      .some((col) => col.name === 'customerId')
  ) {
    db.exec(
      `ALTER TABLE clients ADD COLUMN customerId TEXT GENERATED ALWAYS AS (json_extract(data,'$.customerId')) VIRTUAL REFERENCES customers(id)`,
    );
  }
  db.exec(`CREATE INDEX IF NOT EXISTS sites_customer ON clients(customerId)`);
  const rows = db
    .prepare(
      "SELECT id,data FROM clients WHERE customerId IS NULL AND json_extract(data,'$.archivedOn') IS NULL",
    )
    .all();
  const add = db.prepare('INSERT INTO customers(id,data) VALUES(?,?)');
  const link = db.prepare(`UPDATE clients SET data=json_set(data,'$.customerId',?) WHERE id=?`);
  for (const row of rows) {
    const id = require('node:crypto').randomUUID();
    add.run(
      id,
      JSON.stringify({
        name: JSON.parse(row.data).name,
        contact: '',
        email: '',
        phone: '',
        address: '',
        zip: '',
        city: '',
      }),
    );
    link.run(id, row.id);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS site_parent_required BEFORE INSERT ON clients
 WHEN json_extract(NEW.data,'$.customerId') IS NULL BEGIN SELECT RAISE(ABORT,'Client requis'); END;`);
}
function account(body) {
  const c = client({ ...body, address: body.address || '-', city: body.city || '-' });
  delete c.notes;
  c.address = text(body.address, 'Adresse', 350);
  c.city = text(body.city, 'Ville', 120);
  return c;
}
function site(store, body, existing, actor) {
  const item = client(body);
  const fields = {
    maintenanceMinutes: [1, 1440],
    installationMinutes: [1, 1440],
    lat: [-90, 90],
    lng: [-180, 180],
  };
  const moved = existing && ['address', 'city', 'zip'].some((k) => item[k] !== existing[k]);
  for (const [k, [min, max]] of Object.entries(fields)) {
    const gps = k === 'lat' || k === 'lng';
    let value = body[k] === undefined ? existing?.[k] : body[k];
    if (actor?.role !== 'admin')
      ensure(
        (value ?? null) === (existing?.[k] ?? null),
        403,
        'Les paramètres de tournée sont réservés au responsable.',
      );
    if (gps && moved && body.lat === existing.lat && body.lng === existing.lng) value = null;
    if (gps && moved && body[k] === undefined) value = null;
    if (value != null) item[k] = number(value, min, max, gps ? 'Coordonnée GPS' : 'Durée en minutes', !gps);
  }
  ensure((item.lat === undefined) === (item.lng === undefined), 400, 'Indiquez les deux coordonnées GPS.');
  // Seules les échéances encore libres et sans dérogation suivent la nouvelle durée du site.
  if (existing && item.maintenanceMinutes && existing.maintenanceMinutes !== item.maintenanceMinutes) {
    for (const j of store.where('SELECT * FROM jobs WHERE clientId=? AND userId IS NULL', existing.id)) {
      if (
        j.status === 'planned' &&
        j.type === 'Maintenance' &&
        !j.archivedOn &&
        (!existing.maintenanceMinutes || j.duration === existing.maintenanceMinutes)
      )
        store.update('jobs', j.id, { ...j, duration: item.maintenanceMinutes });
    }
  }
  item.autoReport = require('./validation').bool(body.autoReport, existing?.autoReport || false);
  if (item.autoReport) {
    ensure(
      item.email && require('./rapports').address(item.email),
      400,
      'Renseignez l’adresse e-mail du site pour l’envoi automatique.',
    );
    if (!existing?.autoReport || existing.email !== item.email)
      ensure(
        store.allowAutomatic?.(),
        409,
        'L’envoi automatique nécessite une licence et un relais configurés.',
      );
  }
  const parent = body.customerId || existing?.customerId;
  if (parent) {
    ensure(store.get('customers', identifier(parent)), 400, 'Client de rattachement introuvable.');
    item.customerId = parent;
  } else {
    const name = text(body.customerName, 'Nom du client') || item.name;
    item.customerId = store.insert('customers', account({ name }));
  }
  return item;
}
module.exports = { migrate, account, site };
