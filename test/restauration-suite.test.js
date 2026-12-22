// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, existsSync, readFileSync, rmSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { store } = require('../lib/store');
const { fingerprint } = require('../donnees');
const vault = require('../lib/coffre');
const { records } = require('../lib/dossiers');
const { security } = require('../lib/securite');
const { conservation, localDay, plus } = require('../lib/conservation');
const { state } = require('../lib/gouvernance');
const { prepare } = require('../lib/tournee');
const demo = () => ({ company: 'Entreprise fictive' });
const clientId = 'site',
  equipmentId = 'appareil',
  catalogId = 'modele',
  userId = 'interne';
const name = 'demo.sqlite';
const script = resolve(__dirname, '..', 'donnees.js');

// Le même parcours que l’installation hors ligne, jamais une clé du poste.
function environment(t) {
  const parent = resolve(tmpdir());
  const dir = mkdtempSync(join(parent, 'terrain-reprise-suite-'));
  const old = process.env.TERRAIN_DB_KEY_FILE;
  delete process.env.TERRAIN_DB_KEY_FILE;
  const key = join(dir, randomUUID() + '.key');
  t.after(() => {
    if (old === undefined) delete process.env.TERRAIN_DB_KEY_FILE;
    else process.env.TERRAIN_DB_KEY_FILE = old;
    assert.equal(dirname(dir), parent);
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  });
  function command(source, ...args) {
    const env = {
      TERRAIN_DATA_DIR: source,
      TERRAIN_DB_KEY_FILE: key,
      TERRAIN_EXTENSIONS: '1',
      TERRAIN_SUITE: '1',
    };
    for (const k of [
      'SYSTEMROOT',
      'WINDIR',
      'TEMP',
      'TMP',
      'TMPDIR',
      'HOME',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
    ])
      if (process.env[k]) env[k] = process.env[k];
    const result = spawnSync(process.execPath, [script, ...args, '--demo'], {
      env,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(result.status, 0, `Échec de donnees.js ${args[0]} · ${result.stderr}`);
  }
  return { dir, key, command };
}
function dossierRows(s) {
  return s.db
    .prepare('SELECT * FROM extension_records ORDER BY id')
    .all()
    .map((row) => ({ ...row }));
}
const count = (s, table) => s.db.prepare(`SELECT count(*) n FROM ${table}`).get().n;
const photoFile = (file, id) => join(file + '.photos', id + '.photo');
function open(file) {
  const s = store(file, demo);
  s.suite = true;
  s.extensions = true;
  return s;
}
function prepareSource(file, day) {
  const s = open(file);
  try {
    s.insert('users', { role: 'admin', active: true, name: 'Responsable' }, 'admin');
    s.insert('users', { role: 'tech', active: true, name: 'Technicien' }, userId);
    s.insert('customers', { name: 'Compte fictif' }, 'compte');
    s.insert('clients', { customerId: 'compte', name: 'Site fictif', createdOn: day }, clientId);
    const model = { name: 'Référence fictive', brand: 'Fictif', model: 'Exemple' };
    s.insert('catalog', model, catalogId);
    s.insert(
      'equipment',
      { ...model, clientId, catalogId, installed: plus(day, -40), serial: 'FICTIF', power: [] },
      equipmentId,
    );
    const job = { clientId, userId, type: 'Maintenance', time: '09:00', duration: 30 };
    s.insert('jobs', { ...job, status: 'planned', date: day, lines: [] }, 'visite');
    const photos = [];
    for (const [id, date] of [
      ['archive', plus(day, -37)],
      ['recente', day],
    ]) {
      const photo = randomUUID(),
        bytes = randomBytes(48);
      s.insert(
        'jobs',
        {
          ...job,
          date,
          status: 'done',
          lines: [{ equipmentId, action: 'Essai', photos: ['/api/photos/' + photo] }],
        },
        id,
      );
      s.atomic(() =>
        s.db
          .prepare('INSERT INTO photos(id,jobId,equipmentId,jpeg) VALUES(?,?,?,?)')
          .run(photo, id, equipmentId, vault.writePhoto(s.db, photo, bytes)),
      );
      photos.push({ id: photo, bytes });
    }
    const put = (domain, kind, data, days) => records(s, domain).insert(kind, data, { clientId, days });
    const chantier = put(
      'chantiers',
      'chantier',
      { title: 'Chantier fictif', equipment: [equipmentId] },
      365,
    );
    const incident = put('engagements', 'incident', { title: 'Intervention fictive', jobId: 'visite' }, 365);
    const document = put(
      'patrimoine',
      'document',
      { category: 'Notice', title: 'Notice fictive', revision: 1, body: 'Texte de test' },
      365,
    );
    const article = records(s, 'patrimoine').insert(
      'article',
      {
        catalogId,
        modelKey: JSON.stringify(['FICTIF', 'EXEMPLE']),
        title: 'Fiche de test',
        body: 'Procédure fictive',
        offline: true,
        validUntil: plus(day, 0, 90),
        revision: 1,
      },
      { days: 90 },
    );
    const grant = put('patrimoine', 'grant', { userId }, 90);
    const cycle = put(
      'parc',
      'cycle',
      { equipmentId, operation: 'Remplacer', component: 'Pièce fictive', months: 6, base: day },
      365,
    );
    const pending = put(
      'patrimoine',
      'pending',
      { jobId: 'visite', cycleId: cycle, userId, original: 1, date: day },
      2,
    );
    const contact = records(s, 'portail').insert('compte', { label: 'Compte fictif' }, { days: 365 });
    const right = put('portail', 'droit', { accountId: contact }, 7);
    const option = put('portail', 'option', { until: Date.now() + 3600000 }, 7);
    const signal = put('liaison', 'signal', { at: Date.now() }, 30);
    const tech = s.get('users', userId);
    const tour = prepare(s, tech, day);
    assert.equal(tour.procedures.docs.length, 1);
    assert.ok(count(s, 'mobile_tickets') > 0);
    s.db
      .prepare('INSERT INTO sessions(id,userId,expires) VALUES(?,?,?)')
      .run(randomUUID(), userId, Date.now() + 3600000);
    // Les dossiers facultatifs passent par le même circuit que les données de la suite.
    const options = records(s, 'simplicite');
    const request = put('simplicite', 'demande', { userId, jobId: 'visite', until: Date.now() + 300000 }, 1);
    const trash = put('simplicite', 'corbeille', { date: day, time: '09:00', duration: 30 }, 7);
    const access = options.insert('acces', { userId, mode: 'proposer', advance: 0 }, { days: 7 });
    const prefs = options.insert('vue', { userId, theme: 'clair' }, { days: 180 });
    require('../lib/simplicite').setCompany(s, { portail: true, facturation: false });
    const template = records(s, 'bureau').insert(
      'modele',
      { name: 'Modèle fictif', lines: [{ id: catalogId, version: 1, qty: 1 }] },
      { days: 365 },
    );
    const label = put('relation', 'etiquette', {}, 365);
    const transient = [pending, option, signal, request],
      permanent = [document, incident, chantier, cycle, template, label];
    return {
      photos,
      expected: fingerprint(s.db),
      rows: dossierRows(s),
      transient,
      permanent,
      trash,
      access,
      prefs,
      contact,
      right,
      article,
      grant,
    };
  } finally {
    s.db.close();
  }
}
function assertPhoto(s, file, { id, bytes }) {
  const row = s.db.prepare('SELECT jpeg FROM photos WHERE id=?').get(id);
  assert.equal(row.jpeg.length, 0);
  assert.equal(readFileSync(photoFile(file, id)).equals(bytes), false);
  assert.ok(vault.photoBytes(s.db, id, row.jpeg).equals(bytes));
}
function checkCopy(file, source, converted) {
  assert.equal(vault.encrypted(file), true);
  const s = { db: vault.open(file, { secure: true, readOnly: true }) };
  try {
    assert.equal(fingerprint(s.db), source.expected);
    assert.deepEqual(dossierRows(s), source.rows);
    assert.equal(count(s, 'sessions'), 0);
    assert.equal(count(s, 'mobile_tickets') > 0, converted);
    assert.equal(s.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(s.db.prepare('PRAGMA foreign_key_check').all(), []);
    for (const photo of source.photos) assertPhoto(s, file, photo);
  } finally {
    s.db.close();
  }
}
function simulate(file, day, source) {
  const s = open(file);
  let now = day;
  const engine = conservation({
    database: s,
    security: security({ database: s, env: {} }),
    clock: () => new Date(now + 'T12:00:00'),
    schedule: false,
  });
  try {
    const admin = s.get('users', 'admin');
    const dashboard = () => state(s, admin).retention;
    const present = (id) => !!s.db.prepare('SELECT 1 FROM extension_records WHERE id=?').get(id);
    const at = (n) => {
      now = plus(day, 0, n);
      return engine.run();
    };
    const docs = records(s, 'patrimoine');
    assert.equal(
      dashboard().deadlines.find((x) => x.domain === 'patrimoine' && x.kind === 'pending').next,
      plus(day, 0, 2),
    );
    assert.equal(engine.plan().due.find((x) => x.type === 'photos').day, plus(day, 0, 30));
    // Une erreur durant la purge doit rester visible sans suppression partielle.
    s.db
      .exec(`CREATE TRIGGER refus_essai BEFORE DELETE ON extension_records WHEN OLD.domain='patrimoine' AND OLD.kind='pending'
 BEGIN SELECT RAISE(ABORT,'Erreur fictive de purge'); END;`);
    assert.throws(() => at(2), /Erreur fictive de purge/);
    assert.equal(dashboard().history[0].ok, false);
    assert.ok(source.transient.every(present));
    s.db.exec('DROP TRIGGER refus_essai');
    at(2);
    assert.equal(dashboard().history[0].ok, true);
    assert.ok(dashboard().history.some((x) => x.day === now && !x.ok));
    assert.ok(source.transient.every((id) => !present(id)));
    assert.ok(present(source.contact) && present(source.right));
    assert.ok(present(source.trash) && present(source.access));
    at(7);
    assert.ok(!present(source.trash) && !present(source.access));
    assert.equal(present(source.contact), false);
    assert.equal(present(source.right), false);
    at(29);
    const [old, recent] = source.photos;
    assertPhoto(s, file, old);
    at(30);
    assert.equal(existsSync(photoFile(file, old.id)), false);
    assert.equal(s.db.prepare('SELECT 1 FROM photos WHERE id=?').get(old.id), undefined);
    const erased = s.get('jobs', 'archive').lines[0];
    assert.deepEqual(erased.photos, []);
    assert.deepEqual(erased.removedPhotos, { day: now, count: 1 });
    assert.deepEqual(JSON.parse(s.setting('retention.pending')), []);
    assertPhoto(s, file, recent);
    at(89);
    assert.equal(docs.get('grant', source.grant).userId, userId);
    assert.equal(prepare(s, s.get('users', userId), day).procedures.docs.length, 1);
    at(90);
    assert.equal(present(source.grant), false);
    assert.equal(present(source.article), false);
    assert.deepEqual(prepare(s, s.get('users', userId), day).procedures.docs, []);
    assert.ok(source.permanent.every(present));
    assert.ok(dashboard().history.every((h) => h.day > plus(day, 0, 60)));
    assert.ok(present(source.prefs));
    at(180);
    assert.ok(!present(source.prefs));
    at(365);
    assert.ok(source.permanent.every((id) => !present(id)));
    // Le réglage de l'entreprise est restauré et ne disparaît pas avec la purge.
    assert.equal(require('../lib/simplicite').settings(s).modules.portail, true);
    assert.equal(require('../lib/simplicite').settings(s).modules.facturation, false);
    assert.equal(dashboard().history[0].day, now);
    assert.equal(dashboard().history[0].ok, true);
    assertPhoto(s, file, recent);
    assert.deepEqual(s.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    engine.stop();
    s.db.close();
  }
}
test('F102 · conversion chiffrée, sauvegarde puis restauration et purge simulée des dossiers, photos, références et habilitations', (t) => {
  const { dir, key, command } = environment(t),
    day = localDay();
  const source = prepareSource(join(dir, name), day);
  const target = join(dir, 'conversion'),
    backup = join(dir, 'copie.sqlite'),
    restore = join(dir, 'reprise');
  assert.equal(existsSync(key), false);
  command(dir, 'chiffrer', target);
  assert.equal(existsSync(key), true);
  process.env.TERRAIN_DB_KEY_FILE = key;
  checkCopy(join(target, name), source, true);
  command(target, 'sauvegarder', backup);
  checkCopy(backup, source, false);
  command(target, 'restaurer', backup, restore);
  checkCopy(join(restore, name), source, false);
  simulate(join(restore, name), day, source);
  // La purge de la reprise ne touche ni la sauvegarde ni la base qui l’a produite.
  checkCopy(backup, source, false);
  checkCopy(join(target, name), source, true);
});
