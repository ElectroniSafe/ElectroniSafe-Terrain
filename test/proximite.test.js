// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { ledger, view } = require('../lib/simplicite');
const { records } = require('../lib/dossiers');
const date = '2030-04-02';
// Fuseau de l'entreprise explicite : les essais ne dépendent pas du fuseau de la machine.
process.env.TERRAIN_TZ = 'Europe/Paris';
function fixture(t) {
  let at = Date.parse(date + 'T09:00:00+02:00');
  const s = store(':memory:');
  t.after(() => s.db.close());
  s.suite = s.extensions = s.simplicite = true;
  for (const id of ['direction', 'un', 'deux'])
    s.insert('users', { role: id === 'direction' ? 'admin' : 'tech', active: true, name: id }, id);
  // Techniciens qui voient tous les sites : seule cette portée autorise la prise directe.
  const rights = require('../lib/droits').config(s);
  rights.assignments = { un: { profile: 'chef', overrides: {} }, deux: { profile: 'chef', overrides: {} } };
  s.set('droits.v1', JSON.stringify(rights));
  s.insert('customers', { name: 'Compte de test' }, 'client');
  for (const [id, city] of [
    ['ici', 'Chambéry'],
    ['site', 'Chambéry'],
    ['loin', 'Albertville'],
  ])
    s.insert(
      'clients',
      { customerId: 'client', city, name: 'Site confidentiel', phone: 'Confidentiel', lat: null, lng: null },
      id,
    );
  const job = {
    clientId: 'site',
    date,
    time: '15:00',
    type: 'Maintenance',
    userId: null,
    status: 'planned',
    duration: 40,
    lines: [],
    summary: '',
    next: '',
    notes: 'Note privée',
    hourlyRate: 95,
  };
  s.insert('jobs', job, 'attente');
  const logs = [];
  const opts = {
    database: s,
    signedIn: (req) => s.get('users', req.user),
    security: { log: (u, ...args) => logs.push([u.id, ...args]) },
    clock: () => at,
  };
  const route = require('../lib/proximite').service(opts),
    config = require('../lib/simplicite').service(opts);
  async function call(user, key, body, settings = false) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
      user,
    });
    let result;
    const res = {
      writeHead() {},
      end: (b) => {
        result = JSON.parse(b);
      },
    };
    await (settings ? config : route)(req, res, '/api/' + (settings ? 'simplicite/' : 'proximite/') + key);
    return result;
  }
  const grant = (userId = 'un', mode = 'prendre', advance = 0, version = 0) =>
    call('direction', 'acces', { userId, mode, days: 2, advance, version }, true);
  const search = (user = 'un', changes = {}) =>
    call(user, 'chercher', { city: 'Chambery', zip: '73000', minutes: 100, radius: 10, ...changes });
  const choose = (user, ref, confirm = true) =>
    call(user, 'choisir', { ref, confirm, time: '23:55', userId: 'direction', clientId: 'loin' });
  return {
    s,
    logs,
    grant,
    call,
    search,
    choose,
    job,
    advance: (n) => {
      at += n * 60000;
    },
  };
}
const code = (status) => (e) => e.status === status;
test('Proximité désactivée par défaut, réservée aux salariés autorisés et révocable immédiatement', async (t) => {
  const { s, call, search, grant, choose } = fixture(t);
  await assert.rejects(search(), code(403));
  await assert.rejects(call('un', 'acces', { userId: 'un', mode: 'prendre' }, true), code(403));
  await assert.rejects(call('un', 'reglages', undefined, true), code(403));
  await grant();
  assert.equal(view(s, s.get('users', 'un')).proximite, 'prendre');
  const { rows } = await search();
  await grant('un', 'non', 0, 1);
  await assert.rejects(choose('un', rows[0].ref), code(403));
  await assert.rejects(search(), code(403));
  s.set('mission.externe.un', JSON.stringify({ from: '2020-01-01', to: '2040-01-01' }));
  await assert.rejects(grant(), code(403));
});
test('Propositions locales anonymes, sans position stockée et sans choix arbitraire de visite', async (t) => {
  const { s, search, grant, choose, job, logs } = fixture(t);
  await grant();
  s.insert('jobs', { ...job, clientId: 'loin' }, 'distant');
  s.insert('jobs', { ...job, userId: 'deux', status: 'done' }, 'historique');
  s.insert('jobs', { ...job, clientId: 'ici', userId: 'un', status: 'done' }, 'dernier');
  await assert.rejects(search('un', { from: 'historique' }), code(403));
  await assert.rejects(search('un', { city: 'Introuvable' }), code(400));
  const { rows } = await search('un', { from: 'dernier' });
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.deepEqual(Object.keys(row).sort(), [
    'back',
    'city',
    'due',
    'duration',
    'km',
    'ref',
    'time',
    'total',
    'travel',
  ]);
  assert.equal(row.km, 3);
  assert.equal(row.total, 80);
  assert.equal(row.time, '09:20');
  assert.doesNotMatch(JSON.stringify(rows), /attente|Note privée|Confidentiel|Site confidentiel/);
  assert.equal(ledger(s).list('demande').length, 0);
  await assert.rejects(choose('un', 'attente'), code(409));
  await assert.rejects(choose('un', row.ref, false), code(400));
  await choose('un', row.ref);
  const updated = s.get('jobs', 'attente');
  assert.deepEqual(
    [updated.userId, updated.time, updated.clientId, updated.notes, updated.hourlyRate],
    ['un', '09:20', 'site', job.notes, 95],
  );
  assert.ok(logs.some((x) => x[1] === 'proximite-prise'));
  assert.doesNotMatch(JSON.stringify(logs), /Chambéry|dernier/);
});
test('Deux prises simultanées, une seule affectation, aucune prise au nom du voisin', async (t) => {
  const { s, search, grant, choose } = fixture(t);
  await grant();
  await grant('deux');
  const a = (await search()).rows[0].ref,
    b = (await search('deux')).rows[0].ref;
  await assert.rejects(choose('deux', a), code(409));
  const outcomes = await Promise.allSettled([choose('un', a), choose('deux', b)]);
  assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find((x) => x.status === 'rejected').reason.status, 409);
  assert.equal(s.get('jobs', 'attente').version, 2);
});
test('Temps libre, pause, trajet vers la visite suivante et horloge en cours', async (t) => {
  const { s, job, search, grant, advance } = fixture(t);
  await grant();
  assert.equal((await search('un', { minutes: 79 })).rows.length, 0);
  assert.equal((await search('un', { radius: 2 })).rows.length, 0);
  s.insert('jobs', { ...job, clientId: 'loin', time: '10:30', userId: 'un' }, 'suite');
  assert.equal((await search()).rows.length, 0);
  s.update('jobs', 'suite', { ...job, clientId: 'ici', time: '10:30', userId: 'un' });
  assert.equal((await search()).rows.length, 1);
  s.update('jobs', 'suite', { ...job, clientId: 'ici', time: '10:30', userId: 'un', status: 'active' });
  assert.equal((await search()).rows.length, 0);
  s.remove('jobs', 'suite');
  advance(150);
  assert.equal((await search()).rows.length, 0);
  advance(60);
  assert.equal((await search()).rows.length, 0);
});
test('Anticipation explicite, échéance contractuelle, options et habilitations revérifiées', async (t) => {
  const { s, job, search, grant, choose } = fixture(t);
  s.update('jobs', 'attente', { ...job, date: '2030-04-05' });
  await grant();
  assert.equal((await search()).rows.length, 0);
  await grant('un', 'prendre', 3, 1);
  assert.equal((await search()).rows.length, 1);
  s.insert('contracts', { clientId: 'site', start: '2030-04-03', end: '2031-04-03' }, 'contrat');
  s.update('jobs', 'attente', { ...job, date: '2030-04-05', contractId: 'contrat' });
  assert.equal((await search()).rows.length, 0);
  s.update('jobs', 'attente', job);
  const p = records(s, 'portail'),
    id = p.insert(
      'option',
      { jobId: 'attente', versionJob: s.get('jobs', 'attente').version, until: Date.parse('2031-01-01') },
      { clientId: 'site' },
    );
  assert.equal((await search()).rows.length, 0);
  p.remove('option', id, 1);
  const ref = (await search()).rows[0].ref;
  s.set(
    'contraintes.v1.site.site',
    JSON.stringify({ ...require('../lib/periode').defaultSite, skills: ['habilitation'] }),
  );
  await assert.rejects(choose('un', ref), code(409));
  assert.equal((await search()).rows.length, 0);
});
test('Demande, export limité, validation par responsable, refus et annulation', async (t) => {
  const { s, grant, choose, search, call } = fixture(t);
  await grant('un', 'proposer');
  await grant('deux');
  const propose = async () => choose('un', (await search()).rows[0].ref, false);
  for (const key of ['annuler', 'refuser', 'accepter']) {
    const { id, pending } = await propose();
    assert.equal(pending, true);
    assert.equal(s.get('jobs', 'attente').userId, null);
    assert.equal((await search('deux')).rows.length, 0);
    assert.equal((await call('deux', 'demandes')).rows.length, 0);
    const b = { id, version: 1, confirm: true };
    await assert.rejects(call('deux', key, b), code(403));
    const data = await call('un', 'export', undefined, true);
    assert.equal(data.demande[0].id, id);
    assert.doesNotMatch(JSON.stringify(data), /attente|Chambery|73000|jobId|clientId":"site/);
    assert.equal((await call('direction', 'demandes')).rows[0].jobId, 'attente');
    await call(key === 'annuler' ? 'un' : 'direction', key, b);
    assert.equal(ledger(s).list('demande').length, 0);
  }
  assert.equal(s.get('jobs', 'attente').userId, 'un');
});
test('Offre périmée ou déjà modifiée, refus même avec une référence initialement valide', async (t) => {
  const { s, grant, choose, search, advance, job } = fixture(t);
  await grant();
  const ref = (await search()).rows[0].ref;
  advance(5);
  await assert.rejects(choose('un', ref), code(409));
  const newer = (await search()).rows[0].ref;
  s.update('jobs', 'attente', { ...job, duration: 42 });
  await assert.rejects(choose('un', newer), code(409));
});
test('Suppression volontaire et restauration des seuls brouillons sans engagement', async (t) => {
  const { s, call } = fixture(t);
  const admin = (key, b) => call('direction', key, b, true);
  await assert.rejects(admin('corbeille', { id: 'attente', version: 1 }), code(409));
  s.update('jobs', 'attente', { ...s.get('jobs', 'attente'), hourlyRate: 0 });
  const body = { id: 'attente', version: 2 };
  await assert.rejects(call('un', 'corbeille', body, true), code(403));
  const { id } = await admin('corbeille', body);
  assert.ok(!s.get('jobs', 'attente'));
  assert.equal(ledger(s).list('corbeille').length, 1);
  const result = await admin('restaurer', { id, version: 1 });
  assert.equal(s.get('jobs', result.id).notes, 'Note privée');
  assert.equal(ledger(s).list('corbeille').length, 0);
  await assert.rejects(admin('restaurer', { id, version: 1 }), code(409));
  const second = await admin('corbeille', { id: result.id, version: 1 });
  await admin('vider', { id: second.id, version: 1 });
  assert.equal(s.list('jobs').length, 0);
});
test('Indisponibilité pointée, pièce manquante ou autre visite du site encore active', async (t) => {
  const { s, grant, search, job } = fixture(t);
  await grant();
  require('../lib/equipe').init(s);
  s.db
    .prepare("INSERT INTO service_hours (id,userId,day,start,pause) VALUES('service','un',?,100,200)")
    .run(date);
  assert.equal((await search()).rows.length, 0);
  s.db.exec('UPDATE service_hours SET pause=NULL');
  assert.equal((await search()).rows.length, 1);
  s.insert('jobs', { ...job, userId: 'deux', time: '08:00', status: 'active' }, 'autre');
  assert.equal((await search()).rows.length, 0);
  s.update('jobs', 'autre', { ...job, userId: 'deux', time: '23:55', date: '2030-04-01', duration: 600 });
  assert.equal((await search()).rows.length, 0);
  s.remove('jobs', 'autre');
  s.set(
    'contraintes.v1.site.site',
    JSON.stringify({ ...require('../lib/periode').defaultSite, parts: [{ ref: 'PIECE-FICTIVE', qty: 1 }] }),
  );
  assert.equal((await search()).rows.length, 0);
  s.set('contraintes.v1.site.site', 'null');
  s.db.exec('UPDATE service_hours SET end=300');
  assert.equal((await search()).rows.length, 0);
});
test('Une liste d’attente borne les dates et disparaît après prise effective', async (t) => {
  const { s, grant, search, choose } = fixture(t);
  await grant();
  const r = records(s, 'engagements');
  const id = r.insert(
    'attente',
    { jobId: 'attente', from: '2030-04-03', to: '2030-04-05' },
    { clientId: 'site' },
  );
  assert.equal((await search()).rows.length, 0);
  r.update('attente', id, 1, { jobId: 'attente', from: date, to: date });
  await choose('un', (await search()).rows[0].ref);
  assert.equal(r.list('attente').length, 0);
});
test('Même en mode direct, le technicien peut demander confirmation et une demande expirée ne se valide ni ne s’exporte', async (t) => {
  const { call, search, grant, advance } = fixture(t);
  await grant();
  const { id } = await call('un', 'choisir', { ref: (await search()).rows[0].ref, requestApproval: true });
  assert.ok(id);
  advance(21);
  assert.equal((await call('direction', 'export', undefined, true)).demande.length, 0);
  await assert.rejects(call('direction', 'accepter', { id, version: 1, confirm: true }), code(409));
});
test('Le responsable a jusqu’au début du créneau pour valider, l’arrivée est recalculée et le technicien voit l’expiration', async (t) => {
  const { s, grant, choose, search, call, advance } = fixture(t);
  await grant('un', 'proposer');
  const first = await choose('un', (await search()).rows[0].ref, false);
  // Début proposé à 09:20 heure de Paris : la demande vit jusque-là, et non plus 5 minutes.
  assert.equal(first.until, Date.parse(date + 'T09:20:00+02:00'));
  advance(10);
  const [row] = (await call('direction', 'demandes')).rows;
  assert.equal(row.id, first.id);
  await call('direction', 'accepter', { id: row.id, version: row.version, confirm: true });
  // Accord à 09:10 : 10 min pour partir et 10 min d'aller, arrivée 09:30 au lieu de 09:20.
  assert.deepEqual([s.get('jobs', 'attente').userId, s.get('jobs', 'attente').time], ['un', '09:30']);
  s.update('jobs', 'attente', { ...s.get('jobs', 'attente'), userId: null, time: '15:00' });
  const second = await choose('un', (await search()).rows[0].ref, false);
  advance(30);
  assert.equal((await call('direction', 'demandes')).rows.length, 0);
  const [mine] = (await call('un', 'demandes')).rows;
  assert.deepEqual([mine.id, mine.expired], [second.id, true]);
  await assert.rejects(
    call('direction', 'accepter', { id: second.id, version: 1, confirm: true }),
    code(409),
  );
  await call('un', 'annuler', { id: second.id, version: 1 });
  assert.equal((await call('un', 'demandes')).rows.length, 0);
});
test('Horaires calculés dans le fuseau de l’entreprise, pas dans celui du serveur', () => {
  const { zoned, instant } = require('../lib/proximite');
  assert.deepEqual(zoned(Date.parse('2030-01-15T07:45:00Z')), { date: '2030-01-15', minutes: 8 * 60 + 45 });
  assert.deepEqual(zoned(Date.parse('2030-04-02T22:30:00Z')), { date: '2030-04-03', minutes: 30 });
  assert.equal(instant('2030-01-15', '08:30'), Date.parse('2030-01-15T07:30:00Z'));
  assert.equal(instant('2030-07-01', '08:30'), Date.parse('2030-07-01T06:30:00Z'));
  process.env.TERRAIN_TZ = 'Zone/Inconnue';
  assert.deepEqual(zoned(Date.parse('2030-01-15T07:45:00Z')).minutes, 8 * 60 + 45);
  process.env.TERRAIN_TZ = 'Europe/Paris';
});
test('Sans le droit de voir tous les sites, la prise directe devient une proposition à valider', async (t) => {
  const { s, grant, choose, search, call } = fixture(t);
  const rights = require('../lib/droits').config(s);
  rights.assignments.un = { profile: 'technicien', overrides: {} };
  s.set('droits.v1', JSON.stringify(rights));
  await grant('un', 'prendre');
  assert.equal(view(s, s.get('users', 'un')).proximite, 'proposer');
  const answer = await choose('un', (await search()).rows[0].ref);
  assert.equal(answer.pending, true);
  assert.equal(s.get('jobs', 'attente').userId, null);
  assert.equal((await call('direction', 'demandes')).rows.length, 1);
});
test('Le responsable ne retire que les réglages d’un compte technicien existant', async (t) => {
  const { s, call } = fixture(t);
  ledger(s).insert('vue', { userId: 'direction', theme: 'clair' }, { days: 180 });
  await assert.rejects(call('direction', 'retirer', { userId: 'direction' }, true), code(400));
  await assert.rejects(call('direction', 'retirer', { userId: 'inconnu' }, true), code(400));
  assert.equal(ledger(s).list('vue').length, 1);
  ledger(s).insert('vue', { userId: 'un', theme: 'clair' }, { days: 180 });
  assert.equal((await call('direction', 'retirer', { userId: 'un' }, true)).id ?? 'un', 'un');
  assert.deepEqual(
    ledger(s)
      .list('vue')
      .map((x) => x.userId),
    ['direction'],
  );
});
