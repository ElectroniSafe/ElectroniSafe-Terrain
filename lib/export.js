// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { createCipheriv, randomBytes } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { setImmediate: yieldToServer } = require('node:timers/promises');
const { magic, frameSize, saltLength, derive, nonce } = require('../public/ouvrir-export');
const { readJson } = require('./http');
const { ensure, identifier } = require('./validation');
const { createPdf } = require('./rapports');
const vault = require('./coffre');

const notice = `ElectroniSafe Terrain • Export d’entreprise

Ces données sont confidentielles. Protégez le fichier TAR et toutes ses extractions.
Les fichiers JSON sont en UTF-8. Ils sont lisibles avec un éditeur de texte.
Ouvrez entreprise.json pour le nom de l’entreprise, la date et les réglages métier.

Dans fiches/, chaque fichier représente un enregistrement et contient un identifiant id.
Les sites (clients) sont reliés au client de facturation (customers) par customerId.
Le matériel (equipment), les contrats (contracts) et les interventions (jobs) utilisent
clientId pour le site. Les champs userId et contractId relient une intervention à son
intervenant (users) et à son contrat. Le catalogue des modèles est dans catalog.
Les montants des contrats sont en euros, les durées prévues en minutes.
Les numéros de carte SIM figurent dans les fiches du matériel.

rapports/<id>.pdf contient le rapport de l’intervention clôturée, avec la signature
lorsqu’elle existe. Les signatures et les informations de remise sont dans remises/.
photos/<id>.jpg correspond à /api/photos/<id> dans une ligne d’intervention.
Les images du catalogue sont dans catalogue/<id du modèle>.jpg.
Les photos des très gros rapports peuvent être livrées uniquement dans photos/.
Le dossier journal/ contient les traces d’activité conservées, avec la date at
en millisecondes depuis le 1er janvier 1970 UTC.

Les rubriques vides n’ont pas de dossier. Les éléments archivés encore conservés
sont inclus. Les données déjà effacées restent absentes. Aucune clé serveur,
aucune session ni information d’authentification n’est nécessaire à la lecture.
Cet export de portabilité ne remplace pas une sauvegarde technique de l’instance.
`;

function validatePhrase(phrase) {
  ensure(
    typeof phrase === 'string' &&
      phrase.trim().length >= 16 &&
      phrase.length <= 256 &&
      !/[\p{Cc}\u2028\u2029]/u.test(phrase),
    400,
    'Choisissez une phrase de 16 à 256 caractères sur une ligne.',
  );
}
// Format ustar. Les noms sont internes et les identifiants sont vérifiés avant
// d’être utilisés. Une donnée libre, comme le nom d’un client, ne devient jamais un chemin.
function* file(name, content) {
  const data = Buffer.isBuffer(content)
    ? content
    : Buffer.from(typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
  ensure(Buffer.byteLength(name) <= 100, 500, 'Nom de fichier trop long.');
  const header = Buffer.alloc(512);
  const octal = (value, n) => value.toString(8).padStart(n, '0') + '\0';
  header.write(name);
  header.write(octal(0o600, 7), 100);
  header.write(octal(0, 7), 108);
  header.write(octal(0, 7), 116);
  header.write(octal(data.length, 11), 124);
  header.write(octal(Math.floor(Date.now() / 1000), 11), 136);
  header.write('        0', 148);
  header.write('ustar\0' + '00', 257);
  header.write(
    octal(
      header.reduce((a, b) => a + b, 0),
      6,
    ) + ' ',
    148,
  );
  yield header;
  yield data;
  if (data.length % 512) yield Buffer.alloc(512 - (data.length % 512));
}
// Requêtes préparées sans itérateur SQLite maintenu pendant un await.
function* rows(db, table, columns) {
  const next = db.prepare(
    `SELECT rowid AS cursor,${columns} FROM ${table} WHERE rowid>? ORDER BY rowid LIMIT 1`,
  );
  let cursor = 0;
  for (;;) {
    const entry = next.get(cursor);
    if (!entry) break;
    cursor = entry.cursor;
    delete entry.cursor;
    yield entry;
  }
}
function settings(db) {
  const value = db.prepare('SELECT value FROM settings WHERE key=?');
  const read = (key) => value.get(key)?.value;
  const options = {};
  for (const name of [
    'droits.v1',
    'controls.templates',
    'report.brand',
    'billing.settings',
    'billing.next',
    'tournees.v1',
    'retention.policy',
    'retention.holds',
    'retention.notBefore',
    'retention.origin',
    'retention.refused',
  ]) {
    const raw = read(name);
    if (raw) options[name] = JSON.parse(raw);
  }
  for (const row of db
    .prepare(
      "SELECT key,value FROM settings WHERE key GLOB 'contraintes.v1.worker.*' OR key GLOB 'contraintes.v1.site.*' OR key GLOB 'mission.externe.*' OR key GLOB 'relance.*'",
    )
    .iterate()) {
    options[row.key] = JSON.parse(row.value);
  }
  return { company: read('company'), exportedAt: new Date().toISOString(), options };
}
async function pdf(db, job, ink, demo) {
  try {
    return await createPdf(db, job, ink, demo);
  } catch (error) {
    if (error.status !== 413) throw error;
    // La limite d'intégration des JPEG du générateur reste en vigueur. Les clichés
    // sont fournis intégralement, séparément, sans tronquer le texte de la visite.
    const lines = job.lines.map((line) => ({ ...line, photos: [] }));
    return createPdf(
      db,
      {
        ...job,
        lines,
        summary: [job.summary, 'Photographies jointes séparément dans le dossier photos de l’export.']
          .filter(Boolean)
          .join('\n'),
      },
      ink,
      demo,
    );
  }
}
async function* archive({ database, filename, demo = false, guard }) {
  const separate = filename && filename !== ':memory:';
  const db = separate ? vault.open(filename, { readOnly: true }) : database.db;
  try {
    // La connexion indépendante conserve une vue cohérente sans bloquer la connexion du serveur.
    if (separate) db.exec('BEGIN');
    const company = settings(db);
    yield* file('LIRE-MOI.txt', notice);
    yield* file('entreprise.json', company);
    const receipt = db.prepare('SELECT id,ink,recipient,sentAt,delivery FROM receipts WHERE id=?');
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='manufacturer_readings'").get())
      for (const row of rows(db, 'manufacturer_readings', 'equipmentId,data'))
        yield* file('releves/' + identifier(row.equipmentId) + '.json', JSON.parse(row.data));
    let count = 0;
    // Champ par champ, pour ne jamais embarquer de lien d’accès ou d’empreinte de session.
    const extra = {
      extension_records:
        "id,domain,kind,clientId,CASE WHEN domain='portail' AND kind='compte' THEN json_remove(data,'$.hash') ELSE data END AS data,version,expires",
      gestion_docs: 'id,clientId,contractId,number,data',
      billing_docs: 'id,clientId,customerId,day,number,reference,original,data,pdf,shared',
      billing_payments: 'id,billId,day,method,cents,ref',
      gestion_costs: 'id,data',
      service_hours: 'id,userId,day,start,end,pause,paused',
      service_cases: 'id,originId,equipmentId,checkId,workId,version,data',
      stock_terms: 'id,itemId,at,day,supplier,supplierRef,cost,sale,warranty',
      stock_returns: 'id,equipmentId,at,day,data',
      stock_items: 'id,kind,ref,supplier,supplierRef,cost,sale,warranty,minDepot,minVan',
      stock_balances: 'id,itemId,userId,qty',
      stock_reservations: 'id,jobId,itemId,qty',
      stock_movements: 'id,at,action,qty,itemId,source,destination,jobId',
      stock_usage: 'id,jobId,cents,unknown',
      stock_installations: 'id,jobId,equipmentId',
      stock_loads: 'id,userId,day,data',
      sim_subscriptions: 'id,clientId,equipmentId,slot,last4,data,version,detachedAt',
      sim_history: 'id,subscriptionId,at,action,data',
      espace_requests: 'id,clientId,subject,detail,status,response,at,updated',
      espace_visits: 'id,clientId,jobId,version,status,date,time,at',
      espace_photos: 'id,requestId,jpeg',
      sms_deliveries: 'id,clientId,jobId,kind,status,created,expires,automatic',
      report_logos: 'id,jpeg',
      site_plans: 'siteId,points,jpeg',
      plan_access: 'siteId,userId',
    };
    const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
    for (const [table, cols] of Object.entries(extra)) {
      if (!exists.get(table)) continue;
      let index = 0;
      for (const row of rows(db, table, cols)) {
        if (++count % 64 === 0 || row.jpeg || row.pdf) {
          await yieldToServer();
          guard();
        }
        const path = 'outils/' + table + '/' + ++index;
        if (row.pdf) {
          row.document = path + '.pdf';
          yield* file(row.document, Buffer.from(row.pdf));
          delete row.pdf;
        }
        if (row.jpeg) {
          row.image = path + '.jpg';
          yield* file(row.image, Buffer.from(row.jpeg, typeof row.jpeg === 'string' ? 'base64' : undefined));
          delete row.jpeg;
        }
        if (row.points) row.points = JSON.parse(row.points);
        if (row.data) row.data = JSON.parse(row.data);
        yield* file(path + '.json', row);
      }
    }
    for (const table of ['users', 'customers', 'clients', 'catalog', 'equipment', 'contracts', 'jobs']) {
      for (const row of rows(db, table, 'id,data,version')) {
        if (++count % 64 === 0) {
          await yieldToServer();
          guard();
        }
        const id = identifier(row.id);
        let value = JSON.parse(row.data);
        if (table === 'users') {
          const { name, email, phone, role, active } = value;
          value = { name, email, phone, role, active };
        }
        const item = { ...value, id, version: row.version };
        yield* file(`fiches/${table}/${id}.json`, item);
        if (table === 'jobs' && item.status === 'done') {
          guard();
          const delivery = receipt.get(id);
          const ink = delivery?.ink ? JSON.parse(delivery.ink) : null;
          if (delivery) yield* file(`remises/${id}.json`, { ...delivery, ink });
          const report = await pdf(db, item, ink, demo);
          guard();
          yield* file(`rapports/${id}.pdf`, report);
          await yieldToServer();
        }
      }
    }
    for (const [table, folder] of [
      ['photos', 'photos'],
      ['catalog_images', 'catalogue'],
    ]) {
      for (const row of rows(db, table, table === 'photos' ? 'id,jpeg' : 'id,catalogId,jpeg')) {
        guard();
        const name = identifier(row.catalogId || row.id);
        yield* file(`${folder}/${name}.jpg`, vault.photoBytes(db, row.id, row.jpeg));
        await yieldToServer();
      }
    }
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='audit_log'").get()) {
      for (const row of rows(db, 'audit_log', 'id,at,actor,action,resource,target')) {
        if (++count % 64 === 0) {
          await yieldToServer();
          guard();
        }
        yield* file(`journal/${row.id}.json`, row);
      }
    }
    yield Buffer.alloc(1024);
  } finally {
    if (separate) db.close();
  }
}

async function* encrypt(options) {
  const { phrase, guard } = options;
  validatePhrase(phrase);
  const salt = randomBytes(saltLength);
  const header = Buffer.concat([magic, salt]);
  const key = await derive(phrase, salt);
  let index = 0;
  // Chaque bloc a son propre nonce. Sa taille, sa position et l’en-tête sont
  // authentifiés. Le dernier bloc vide empêche d’accepter un fichier tronqué.
  function frame(data) {
    guard();
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const cipher = createCipheriv('aes-256-gcm', key, nonce(index++));
    cipher.setAAD(Buffer.concat([header, length]));
    return Buffer.concat([length, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  }
  const buffer = Buffer.alloc(frameSize);
  try {
    guard();
    yield header;
    let used = 0;
    for await (const data of archive(options)) {
      for (let pos = 0; pos < data.length;) {
        const n = data.copy(buffer, used, pos);
        pos += n;
        used += n;
        if (used === frameSize) {
          yield frame(buffer);
          used = 0;
        }
      }
    }
    if (used) yield frame(buffer.subarray(0, used));
    yield frame(Buffer.alloc(0));
  } finally {
    buffer.fill(0);
    key.fill(0);
  }
}
async function writeArchive({ database, filename, phrase, output, demo = false, guard = () => {} }) {
  await pipeline(encrypt({ database, filename, phrase, demo, guard }), output);
}

function service({ database, filename, demo, signedIn, security }) {
  let busy = false;
  return async function enterpriseExport(req, res) {
    const actor = signedIn(req);
    const guard = () => {
      const me = signedIn(req);
      ensure(
        !res.destroyed && me.id === actor.id && me.role === 'admin',
        403,
        'Export réservé au responsable.',
      );
    };
    guard();
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const { phrase } = await readJson(req, 4096);
    guard();
    validatePhrase(phrase);
    ensure(!busy, 429, 'Un export est déjà en cours.');
    const log = (action) => security.log(actor, action, 'entreprise', 'export');
    log('export-debut');
    busy = true;
    try {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="Entreprise.terrain"');
      await writeArchive({ database, filename, phrase, output: res, demo, guard });
      log('export-fin');
    } catch {
      // Ne jamais terminer avec un fragment JSON interprété comme un téléchargement valide.
      if (!res.destroyed) res.destroy();
      try {
        log('export-echec');
      } catch {
        console.error('Journal indisponible après interruption de l’export.');
      }
    } finally {
      busy = false;
    }
  };
}
module.exports = { service, writeArchive };
