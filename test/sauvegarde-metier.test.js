// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync, readFileSync, existsSync } = require('node:fs');
const { join, dirname, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
const { store } = require('../lib/store');
const { createServer } = require('../server');
const { exclusive, snapshot, restore } = require('../donnees');
const { tableNames } = require('../lib/transfert');
const vault = require('../lib/coffre');
const date = '2099-02-02';
const bytes = Buffer.from('ffd8ffc00008080001000101ffda0002ffd9', 'hex');
const temporary = [
  'sessions',
  'password_resets',
  'mobile_tickets',
  'espace_links',
  'route_cache',
  'sms_optins',
];
const business = [
  'extension_records',
  'manufacturer_readings',
  'billing_docs',
  'billing_payments',
  'sms_deliveries',
  'report_logos',
  'service_hours',
  'service_cases',
  'site_plans',
  'plan_access',
  'sim_subscriptions',
  'sim_history',
  'espace_visits',
  'espace_requests',
  'espace_photos',
  'stock_items',
  'stock_terms',
  'stock_returns',
  'stock_balances',
  'stock_usage',
  'stock_movements',
  'stock_reservations',
  'stock_loads',
  'stock_installations',
  'gestion_docs',
  'gestion_costs',
];

function workingDirectory(t) {
  const parent = resolve(tmpdir());
  const folder = mkdtempSync(join(parent, 'terrain-sauvegarde-'));
  t.after(() => {
    assert.equal(dirname(folder), parent);
    rmSync(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  });
  return folder;
}
function seed() {
  return {
    company: 'Entreprise fictive',
    users: [
      { id: 'u0', name: 'Direction', active: true, role: 'admin' },
      { id: 'u1', name: 'Équipe', active: true, role: 'tech' },
    ],
    customers: [{ id: 'organisation', name: 'Entreprise test' }],
    clients: [
      {
        id: 'site',
        customerId: 'organisation',
        name: 'Site test',
        address: 'Adresse test',
        city: 'Ville test',
        country: 'FR',
      },
    ],
    equipment: [
      { id: 'element', clientId: 'site', name: 'Équipement', kind: 'Détecteur', serial: 'SERIE-TEST' },
    ],
    catalog: [{ id: 'reference', kind: 'Détecteur', name: 'Test' }],
    jobs: [
      {
        id: 'visite',
        clientId: 'site',
        userId: 'u1',
        type: 'Maintenance',
        status: 'planned',
        date,
        time: '09:00',
        duration: 45,
        lines: [],
      },
    ],
  };
}
// L'initialisation réelle des modules n'exige ni écoute HTTP ni connexion réseau.
async function initialize(filename) {
  const server = createServer({ filename, demo: true, mapEnv: {}, hostingEnv: {}, mapFetch: null });
  assert.equal(server.listening, false);
  const closed = once(server, 'close');
  server.close();
  await closed;
}
function populate(s) {
  const { db } = s;
  // Certaines tables sont créées seulement au premier usage du module.
  for (const name of ['abonnements', 'plans', 'equipe', 'marque'])
    require('../lib/' + name).service({ database: s });
  require('../lib/tournee').prepare(s, s.get('users', 'u1'), date);
  require('../lib/dossiers')
    .records(s, 'parc')
    .insert('cycle', { ref: 'Fictif' }, { clientId: 'site', days: 30 });
  const photo = randomUUID(),
    catalog = randomUUID(),
    now = Date.now();
  s.atomic(() => {
    s.set('contraintes.v1.site.site', JSON.stringify({ skills: ['alarme'] }));
    s.set('report.brand', JSON.stringify({ version: 1, brand: { logoId: 'logo' } }));
    db.prepare("INSERT INTO report_logos(id,jpeg) VALUES('logo',?)").run(bytes.toString('base64'));
    db.prepare("INSERT INTO route_cache(pair,source,expires,path) VALUES('trajet','test',?,?)").run(
      now + 600000,
      Buffer.alloc(10),
    );
    db.prepare("INSERT INTO sessions(id,userId,expires) VALUES(hex(randomblob(32)),'u0',?)").run(now + 60000);
    db.prepare(
      "INSERT INTO password_resets(userId,request,proof,expires,tries) VALUES('u0','test',hex(randomblob(32)),?,0)",
    ).run(now + 60000);
    db.prepare(
      "INSERT INTO espace_links(id,clientId,proof,expires,created) VALUES('lien','site',hex(randomblob(32)),?,?)",
    ).run(now + 60000, now);
    db.prepare(
      "INSERT INTO espace_visits(id,clientId,jobId,version,status,date,time,at) VALUES('horaire','site','visite',1,'confirmed',?,'09:00',?)",
    ).run(date, now);
    db.prepare(
      "INSERT INTO espace_requests(id,clientId,subject,detail,status,response,at,updated) VALUES('sav','site','Diagnostic','Test','new','',?,?)",
    ).run(now, now);
    db.prepare("INSERT INTO espace_photos(id,requestId,jpeg) VALUES('piece','sav',?)").run(bytes);
    db.prepare("INSERT INTO site_plans(siteId,rev,jpeg,points) VALUES('site','rev',?,'[]')").run(bytes);
    db.prepare("INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,'visite','element',?)").run(
      photo,
      vault.writePhoto(db, photo, bytes),
    );
    db.prepare("INSERT INTO catalog_images(id,catalogId,jpeg) VALUES(?,'reference',?)").run(
      catalog,
      vault.writePhoto(db, catalog, bytes),
    );
    db.prepare("INSERT INTO service_hours(id,userId,day,start,end) VALUES('heure','u1',?,?,?)").run(
      date,
      now,
      now + 60000,
    );
    db.exec(`
 INSERT INTO sms_deliveries VALUES('rappel','site','visite','reminder','sent',1000,unixepoch()*1000+86400000,1);
 INSERT INTO sms_optins VALUES('site','revision',1,'direct',1000,24);
 INSERT INTO billing_docs VALUES('facture','site','organisation','2099-01-02','FA-TEST',NULL,NULL,'{"total":1000}',x'255044462d',0);
 INSERT INTO billing_payments VALUES('encaissement','facture','2099-01-02','Carte',300,'');
 INSERT INTO plan_access(siteId,userId) VALUES('site','u1');
 INSERT INTO manufacturer_readings(equipmentId,data) VALUES('element','{}');
 INSERT INTO sim_subscriptions(id,clientId,equipmentId,slot,fingerprint,last4,data) VALUES('abonnement','site','element','sim',hex(randomblob(32)),'0000','{}');
 INSERT INTO sim_history(id,subscriptionId,at,action,data) VALUES('suivi','abonnement','2099-01-01','ajout','{}');
 INSERT INTO service_cases(id,originId,equipmentId,checkId,data) VALUES('controle','visite','element','test','{}');
 INSERT INTO stock_items(id,kind,ref,norm,supplier,supplierRef,cost,sale,warranty,minDepot,minVan) VALUES('article','pile','TEST','pile:TEST','','',100,200,0,5,1);
 INSERT INTO stock_terms(id,itemId,supplier,supplierRef,cost,sale,warranty) VALUES('tarif','article','','',100,200,0);
 INSERT INTO stock_returns(id,equipmentId,at,day,data) VALUES('retour','element','2099-01-02','2099-01-02','{}');
 INSERT INTO stock_balances(id,itemId,userId,qty) VALUES('stock','article','u1',7);
 INSERT INTO stock_reservations(id,jobId,itemId,qty) VALUES('reservation','visite','article',2);
 INSERT INTO stock_movements(id,at,action,qty,itemId,destination,jobId) VALUES('entree','2099-01-01','entree',7,'article','u1','visite');
 INSERT INTO stock_usage(id,jobId,cents,unknown) VALUES('usage','visite',200,0);
 INSERT INTO stock_installations(id,jobId,equipmentId) VALUES('pose','visite','element');
 INSERT INTO stock_loads(id,userId,day,data) VALUES('charge','u1','2099-02-02','{}');
 INSERT INTO gestion_docs(id,clientId,number,data) VALUES('document','site','D-TEST','{"kind":"devis","amount":65,"shared":true}');
 INSERT INTO gestion_costs(id,data) VALUES('visite','{"parts":200}');
 `);
  });
  return { photo, catalog };
}

const count = (db, table) => db.prepare('SELECT count(*) n FROM ' + table).get().n;
function rows(db) {
  return Object.fromEntries(
    business.map((name) => [name, db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all()]),
  );
}
function verifyCopy(file, expected, { photo, catalog }) {
  const db = exclusive(file, 'demo');
  try {
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
    for (const table of temporary) assert.equal(count(db, table), 0, table);
    assert.deepEqual(rows(db), expected);
    assert.deepEqual(require('../lib/marque').logo(db, { logoId: 'logo' }), bytes);
    assert.equal(
      JSON.parse(db.prepare("SELECT value FROM settings WHERE key='contraintes.v1.site.site'").get().value)
        .skills[0],
      'alarme',
    );
    for (const id of [photo, catalog])
      assert.deepEqual(readFileSync(join(file + '.photos', id + '.photo')), bytes);
  } finally {
    db.close();
  }
}

test('Sauvegarde et restauration métier hors réseau, pièces et données préservées, accès temporaires révoqués', async (t) => {
  if (Object.hasOwn(process.env, 'TERRAIN_DB_KEY_FILE'))
    return t.skip('Cet essai de démonstration isolé ne doit utiliser aucune clé de production.');
  const folder = workingDirectory(t);
  const file = join(folder, 'demo.sqlite'),
    backup = join(folder, 'copie.sqlite'),
    target = join(folder, 'restauration');
  const first = store(file, seed);
  first.db.close();
  await initialize(file);
  const s = store(file, seed);
  let expected, images;
  try {
    images = populate(s);
    const included = tableNames(s.db);
    for (const name of business) {
      assert.ok(included.includes(name), name);
      assert.equal(count(s.db, name), 1, name);
    }
    expected = rows(s.db);
  } finally {
    s.db.close();
  }
  const live = exclusive(file, 'demo');
  try {
    snapshot(live, backup, 'demo');
    for (const table of temporary) assert.equal(count(live, table), 1, table);
    assert.throws(() => snapshot(live, backup, 'demo'), /EEXIST/);
  } finally {
    live.close();
  }
  verifyCopy(backup, expected, images);
  restore(backup, target, 'demo');
  const copy = join(target, 'demo.sqlite');
  verifyCopy(copy, expected, images);
  await initialize(copy);
  verifyCopy(copy, expected, images);
});
test('Une deuxième photo manquante annule la sauvegarde et ne laisse ni base ni image partielles', (t) => {
  if (Object.hasOwn(process.env, 'TERRAIN_DB_KEY_FILE'))
    return t.skip('Cet essai de démonstration isolé ne doit utiliser aucune clé de production.');
  const folder = workingDirectory(t),
    file = join(folder, 'demo.sqlite'),
    backup = join(folder, 'partielle.sqlite');
  const catalog = randomUUID();
  const s = store(file, seed);
  try {
    s.db
      .prepare("INSERT INTO sessions(id,userId,expires) VALUES(hex(randomblob(32)),'u0',?)")
      .run(Date.now() + 60000);
    // La miniature est copiée avant la photo d’intervention absente.
    s.atomic(() =>
      s.db
        .prepare("INSERT INTO catalog_images(id,catalogId,jpeg) VALUES(?,'reference',?)")
        .run(catalog, vault.writePhoto(s.db, catalog, bytes)),
    );
    s.db
      .prepare("INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,'visite','element',x'')")
      .run(randomUUID());
  } finally {
    s.db.close();
  }
  const live = exclusive(file, 'demo');
  try {
    assert.throws(() => snapshot(live, backup, 'demo'), /ENOENT|photo/i);
    assert.equal(count(live, 'sessions'), 1);
    assert.equal(count(live, 'photos'), 1);
  } finally {
    live.close();
  }
  assert.deepEqual(readFileSync(join(file + '.photos', catalog + '.photo')), bytes);
  assert.equal(existsSync(backup), false);
  assert.equal(existsSync(join(backup + '.photos', catalog + '.photo')), false);
});

test('Une table métier non déclarée est détectée avant de certifier la compatibilité', (t) => {
  const s = store(':memory:', seed);
  t.after(() => s.db.close());
  s.db.exec('CREATE TABLE module_fictif(id TEXT PRIMARY KEY)');
  assert.throws(() => tableNames(s.db), /Table inconnue/);
});
