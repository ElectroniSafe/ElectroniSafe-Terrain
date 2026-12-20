// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Readable } = require('node:stream');
const { runInNewContext } = require('node:vm');
const { store } = require('../lib/store');
const { state } = require('../lib/business');
const { service } = require('../lib/fabricants');
const csvReader = runInNewContext(
  readFileSync(require.resolve('../public/fabricants'), 'utf8') + '\nFabricants;',
);
const parseRows = (data, hub) => {
  const source = csvReader.parse(data);
  return JSON.parse(JSON.stringify(csvReader.readRows(source, source.mapping, hub)));
};

function configuration() {
  return {
    TERRAIN_AJAX_COMPANY_ID: randomUUID(),
    TERRAIN_AJAX_API_KEY: randomUUID(),
    TERRAIN_AJAX_COMPANY_TOKEN: randomUUID(),
    TERRAIN_AJAX_HUBS: JSON.stringify({ s1: randomUUID() }),
  };
}
function fixture(t, options = {}) {
  const database = store(':memory:');
  t.after(() => database.db.close());
  const customerId = database.insert('customers', { name: 'Enseigne test' });
  for (const id of ['s1', 's2']) database.insert('clients', { name: 'Site ' + id, customerId }, id);
  database.insert(
    'equipment',
    {
      clientId: 's1',
      name: 'Détecteur',
      model: 'M1',
      serial: 'ZZ-001',
      brand: 'Ajax',
      battery: '2020-01-01',
    },
    'old',
  );
  const log = [];
  const session = { actor: { id: 'u1', role: 'admin' } };
  const route = service({
    database,
    signedIn: () => session.actor,
    security: { log: (...args) => log.push(args) },
    env: {},
    fetcher: () => assert.fail('Appel externe inattendu'),
    ...options,
  });
  async function send(path, body) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = body ? 'POST' : 'GET';
    let response;
    const res = {
      writeHead(status) {
        assert.equal(status, 200);
      },
      end(v) {
        response = JSON.parse(v);
      },
    };
    await route(req, res, '/api/fabricants/' + path);
    return response;
  }
  const preview = (rows, brand = 'Ajax', clientId = 's1') => send('preview', { rows, brand, clientId });
  const save = (plan, selected = [0]) => send('save', { token: plan.token, selected });
  const status = (id = 's1') => send('status/' + id);
  return { database, session, log, send, preview, save, status };
}
test('CSV multilingue et multisite, guillemets, charge décimale, batterie faible et références conservées', () => {
  const csv =
    '\uFEFFsep=;\r\nHub ID;Device ID;Device type;Device name;Room;Battery;Connection;Malfunctions;Ignoré\r\nH1;0001;M1;"Porte ""A""; entrée";"Rez\nde chaussée";18,5 %;Offline;none;champ interne\r\nH2;ABC;M2;Fenêtre;;low;en ligne;Défaut;champ interne';
  assert.throws(() => parseRows(csv), /centrale/);
  assert.deepEqual(parseRows(csv, 'H1'), [
    {
      serial: '0001',
      name: 'Porte "A"; entrée',
      model: 'M1',
      location: 'Rez de chaussée',
      battery: 18.5,
      online: false,
      fault: '',
    },
  ]);
  const [other] = parseRows(csv, 'H2');
  assert.equal(other.battery, null);
  assert.equal(other.online, true);
  assert.equal(other.fault, 'Batterie faible · Défaut');
  assert.equal(parseRows('N° de série,Charge (%),Connexion\n0003,0,1')[0].battery, 0);
  assert.equal(parseRows('S/N\tModèle\tConnexion\n0005\tM4\t0')[0].online, false);
});
test('CSV incohérent, colonnes ambiguës ou valeurs non reconnues refusés', () => {
  for (const csv of [
    'id\n',
    'id,serial\nA,B',
    'serial,battery\nA,101',
    'serial,online\nA,0.5',
    'serial,battery\nA',
    'serial,device\nA,"B',
  ])
    assert.throws(() => parseRows(csv));
  const source = csvReader.parse('serial,model\n01,M1');
  assert.throws(() => csvReader.readRows(source, { serial: '0', model: '0' }), /distincte/);
});

test('Aperçu sans écriture, rapprochement local, création via le catalogue et relevé isolé du parc', async (t) => {
  const { database, session, log, preview, save, status } = fixture(t);
  const power = [{ kind: 'pile', ref: 'P1', qty: 2, months: 9 }];
  database.insert('catalog', { kind: 'Alarme', name: 'Modèle 2', brand: 'Ajax', model: 'M2', power }, 'ref');
  const prior = database.get('equipment', 'old');
  const issue = 'Défaut du signal';
  const plan = await preview([
    { serial: ' zz-001 ', name: 'Nom externe', location: 'Entrée', battery: 0, online: false, fault: issue },
    { serial: '0002', model: 'M2', location: 'Hall', online: true },
    { serial: '0003', model: 'M3', name: 'Écarté' },
  ]);
  assert.equal(plan.rows[0].existingId, 'old');
  assert.equal(database.list('equipment').length, 1);
  assert.deepEqual((await status()).items, []);
  assert.deepEqual(await save(plan, [0, 1]), { created: 1, recorded: 2 });
  await assert.rejects(save(plan), { status: 409 });
  assert.deepEqual(database.get('equipment', 'old'), prior);
  const park = database.list('equipment');
  assert.equal(park.length, 2);
  const item = park.find((e) => e.serial === '0002');
  assert.equal(item.catalogId, 'ref');
  assert.equal(item.battery, '');
  assert.deepEqual(item.power, power);
  assert.equal(item.location, 'Hall');
  const readings = (await status()).items;
  assert.equal(readings.length, 2);
  const known = readings.find((e) => e.serial === 'ZZ-001');
  assert.equal(known.battery, 0);
  assert.equal(known.online, false);
  assert.equal(known.fault, issue);
  assert.equal(known.source, 'CSV');
  assert.deepEqual((await status('s2')).items, []);
  assert.equal(JSON.stringify(state(database, session.actor, false)).includes(issue), false);
  assert.deepEqual(
    log.map(([, action]) => action),
    ['POST', 'releve-fabricant'],
  );
  assert.equal(JSON.stringify(log).includes(issue), false);
});
test('Contrôles serveur, appareils retirés, conflits de marque et ambiguïtés, annulation du lot entier', async (t) => {
  const { database, preview, save, status } = fixture(t);
  for (const rows of [
    [],
    [{ serial: '  ' }],
    [{ serial: '-' }],
    [{ serial: 'S', battery: 101 }],
    [{ serial: 'S', online: 1 }],
    [{ serial: 'S' }, { serial: 's' }],
    [{ serial: 'S', name: 'A\u0001B' }],
    Array.from({ length: 501 }, (_, n) => ({ serial: String(n) })),
  ]) {
    await assert.rejects(preview(rows), { status: 400 });
  }
  await assert.rejects(preview([{ serial: 'A' }], 'Autre'), { status: 400 });
  await assert.rejects(status('absent'), { status: 404 });
  for (const row of [
    { serial: 'OLD', brand: 'Ajax', retiredOn: '2020-06-01' },
    { serial: 'DUP' },
    { serial: 'dup' },
    { serial: 'ABC', brand: 'Ajax-autre' },
  ])
    database.insert('equipment', { ...row, clientId: 's1' });
  const plan = await preview(['NEW', 'OLD', 'DUP', 'ABC'].map((serial) => ({ serial, online: true })));
  assert.deepEqual(
    plan.rows.map((r) => r.warning),
    ['', 'Appareil retiré', 'Série ambiguë', 'Autre marque'],
  );
  for (const [selection, code] of [
    [[0, 1], 409],
    [[2], 409],
    [[3], 409],
    [[0, 0], 400],
    [[-1], 400],
    [[4], 400],
    [['1'], 400],
  ])
    await assert.rejects(save(plan, selection), { status: code });
  assert.equal(
    database.list('equipment').some((e) => e.serial === 'NEW'),
    false,
  );
  assert.deepEqual((await status()).items, []);
});
test('Accès réservé au responsable, aperçu borné à un compte et à dix minutes', async (t) => {
  let time = 0;
  const { send, session, preview, save } = fixture(t, { clock: () => time });
  const plan = await preview([{ serial: 'NEW' }]);
  session.actor = { id: 'u2', role: 'tech' };
  for (const action of ['preview', 'save', 'clear', 'ajax', 'status/s1'])
    await assert.rejects(send(action, action.startsWith('status') ? undefined : {}), { status: 403 });
  session.actor.role = 'admin';
  await assert.rejects(save(plan), { status: 409 });
  session.actor.id = 'u1';
  time = 600000;
  await assert.rejects(save(plan), { status: 409 });
});
test('Modification concurrente de la fiche ou du relevé détectée avant écriture', async (t) => {
  const { database, preview, save, status } = fixture(t);
  const rows = [{ serial: 'ZZ-001', battery: 93 }];
  const plan = await preview(rows);
  database.update('equipment', 'old', { ...database.get('equipment', 'old'), name: 'Entrée' });
  await assert.rejects(save(plan), { status: 409 });
  const second = await preview(rows);
  await save(await preview([{ serial: 'ZZ-001', battery: 25 }]));
  await assert.rejects(save(second), { status: 409 });
  assert.equal((await status()).items[0].battery, 25);
});
test('Pas de transfert du relevé après remplacement, retrait, correction de série ou suppression de fiche', async (t) => {
  const { database, preview, save, status, send, log } = fixture(t);
  const rows = [{ serial: 'ZZ-001', online: true }];
  await save(await preview(rows));
  await assert.rejects(send('clear', { clientId: 's1' }), { status: 400 });
  assert.deepEqual(await send('clear', { clientId: 's1', confirm: true }), { count: 1 });
  assert.equal(log.at(-1)[1], 'effacement-releves');
  const old = database.get('equipment', 'old');
  for (const change of [
    { clientId: 's2' },
    { serial: 'ZZ-002' },
    { brand: 'Dahua' },
    { retiredOn: '2030-07-01' },
    { archivedOn: '2031-02-01' },
  ]) {
    await save(await preview(rows));
    database.update('equipment', 'old', { ...old, ...change });
    assert.deepEqual((await status()).items, []);
    assert.deepEqual((await status('s2')).items, []);
    database.update('equipment', 'old', old);
  }
  await save(await preview(rows));
  database.remove('equipment', 'old');
  assert.deepEqual(database.db.prepare('SELECT * FROM manufacturer_readings').all(), []);
  for (const brand of ['Hikvision', 'Dahua'])
    assert.deepEqual(await save(await preview([{ serial: brand, online: false }], brand)), {
      created: 1,
      recorded: 1,
    });
  database.update('clients', 's1', { archivedOn: '2030-07-01' });
  await assert.rejects(status(), { status: 404 });
  assert.deepEqual(database.db.prepare('SELECT * FROM manufacturer_readings').all(), []);
});
test('Lecture Ajax simulée, destination imposée, réponse minimale et choix des appareils', async (t) => {
  const env = configuration();
  const extra = randomUUID();
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return Response.json([
      {
        id: 'ZZ-001',
        deviceType: 'M1',
        deviceName: 'Entrée',
        online: false,
        model: {
          batteryChargeLevelPercentage: 0,
          malfunctions: ['BATTERY_LOW'],
          tampered: true,
          ignored: extra,
        },
        other: extra,
      },
      { id: 'ZZ-002', deviceType: 'M2', online: true, model: { signalLevel: 'NO_SIGNAL' } },
      { id: 'ZZ-003', deviceType: 'M3', model: { issuesCount: 1 } },
    ]);
  };
  const { send, log, status, save } = fixture(t, { env, fetcher });
  assert.equal((await status()).ajaxReady, true);
  assert.equal((await status('s2')).ajaxReady, false);
  await assert.rejects(send('ajax', { clientId: 's2' }), { status: 409 });
  const plan = await send('ajax', { clientId: 's1', hubId: 'ignored', url: 'ignored', rows: [] });
  assert.equal(calls.length, 1);
  const { url, options } = calls[0];
  assert.equal(
    url,
    `https://api.ajax.systems/api/company/${env.TERRAIN_AJAX_COMPANY_ID}/hubs/${JSON.parse(env.TERRAIN_AJAX_HUBS).s1}/devices?enrich=true`,
  );
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'error');
  assert.ok(options.headers['X-Company-Token'] === env.TERRAIN_AJAX_COMPANY_TOKEN);
  assert.ok(options.headers['X-Api-Key'] === env.TERRAIN_AJAX_API_KEY);
  assert.equal(plan.rows[0].battery, 0);
  assert.equal(plan.rows[0].online, false);
  assert.equal(plan.rows[0].fault, 'BATTERY_LOW, Autoprotection');
  assert.equal(plan.rows[1].fault, 'Absence de signal');
  assert.equal(plan.rows[2].fault, 'Défaut à vérifier dans Ajax');
  assert.deepEqual((await status()).items, []);
  assert.deepEqual(await save(plan), { created: 0, recorded: 1 });
  const result = await status();
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].source, 'API');
  assert.deepEqual(
    log.map(([, action]) => action),
    ['lecture-ajax', 'releve-fabricant'],
  );
  const visible = JSON.stringify({ plan, result, log });
  for (const value of [...Object.values(env), JSON.parse(env.TERRAIN_AJAX_HUBS).s1, extra])
    assert.equal(visible.includes(value), false);
});
test('Aucune lecture distante en démonstration ou si la configuration serveur est absente, invalide ou ambiguë', async (t) => {
  for (const options of [
    { demo: true, env: configuration() },
    { env: {} },
    { env: { ...configuration(), TERRAIN_AJAX_HUBS: '{' } },
    { env: { ...configuration(), TERRAIN_AJAX_HUBS: JSON.stringify({ s1: 'H1', s2: 'h1' }) } },
    { env: { ...configuration(), TERRAIN_AJAX_HUBS: JSON.stringify({ s1: 'H/1' }) } },
    { env: { ...configuration(), TERRAIN_AJAX_COMPANY_TOKEN: '' } },
  ]) {
    const fetcher = t.mock.fn();
    const { send, status } = fixture(t, { ...options, fetcher });
    assert.equal((await status()).ajaxReady, false);
    await assert.rejects(send('ajax', { clientId: 's1' }), { status: 409 });
    assert.equal(fetcher.mock.callCount(), 0);
  }
});
test('Échec Ajax sans retour du contenu distant, changement de compte pendant la lecture', async (t) => {
  const env = configuration();
  for (const fetcher of [
    async () => Response.json({ error: env.TERRAIN_AJAX_API_KEY }, { status: 403 }),
    async () => Response.json({ unexpected: true }),
    async () => new Response('{'),
    async () => {
      throw Error(env.TERRAIN_AJAX_COMPANY_TOKEN);
    },
  ]) {
    const { send, status, log } = fixture(t, { env, fetcher });
    await assert.rejects(
      send('ajax', { clientId: 's1' }),
      (e) =>
        e.status === 502 &&
        e.message.startsWith('Relevé Ajax indisponible.') &&
        !e.message.includes(env.TERRAIN_AJAX_COMPANY_TOKEN) &&
        !e.message.includes(env.TERRAIN_AJAX_API_KEY),
    );
    assert.deepEqual((await status()).items, []);
    assert.deepEqual(log, []);
  }
  const { send, session } = fixture(t, {
    env,
    fetcher: async () => {
      session.actor = { id: 'u2', role: 'tech' };
      return Response.json([{ id: 'ABC' }]);
    },
  });
  await assert.rejects(send('ajax', { clientId: 's1' }), { status: 403 });
});
