// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createServer } = require('../server');
const { store } = require('../lib/store');

const sample = {
  name: 'Client confidentiel',
  contact: 'Test confidentiel',
  email: 'test@example.org',
  address: '17 rue fictive',
  city: 'Chambéry',
  zip: '73000',
  notes: 'Consigne confidentielle',
};
const geocode = (type, coordinates = [5.93, 45.56], props = {}) => ({
  ok: true,
  json: async () => ({
    features: [
      {
        geometry: { type: 'Point', coordinates },
        properties: { type, ...props },
      },
    ],
  }),
});

async function setup(t, mapFetch, demo = true) {
  const send = globalThis.fetch;
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Appel externe non simulé.'));
  const server = createServer({ filename: ':memory:', demo, mapFetch });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await once(server, 'close');
    assert.equal(network.mock.callCount(), 0);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  function client() {
    let cookie;
    return async (path, body, expected = 200) => {
      const method = body === undefined ? 'GET' : path.startsWith('clients/') ? 'PUT' : 'POST';
      const headers = { origin, 'content-type': 'application/json' };
      if (cookie) headers.cookie = cookie;
      const res = await send(origin + '/api/' + path, { method, headers, body: JSON.stringify(body) });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      const result = await res.json();
      assert.equal(res.status, expected, method + ' ' + path + ' ' + (result.error || ''));
      return result;
    };
  }
  const boss = client(),
    tech = client();
  if (demo) {
    await boss('state');
    await tech('demo', { id: 'u1' });
  } else
    await boss('setup', {
      company: 'Essai',
      name: 'Direction',
      email: 'direction@example.org',
      password: randomUUID(),
    });
  const get = async (id) => (await boss('state')).clients.find((c) => c.id === id);
  const add = async (extra = {}) => get((await boss('clients', { ...sample, ...extra })).id);
  return { boss, tech, get, add };
}

test('géocodage IGN à la création et au déménagement, seule l’adresse est transmise', async (t) => {
  const calls = [];
  const { boss, add, get } = await setup(t, async (url, options) => {
    calls.push({ url, options });
    return geocode(calls.length === 1 ? 'housenumber' : 'street');
  });
  const site = await add({ precision: 'manual', geoSource: 'injection', geoDate: 'hier', lat: 0, lng: 0 });
  assert.equal(site.country, 'FR');
  assert.equal(site.precision, 'housenumber');
  assert.equal(site.geoSource, 'ign');
  assert.equal(new Date(site.geoDate).toISOString(), site.geoDate);
  assert.deepEqual([site.lng, site.lat], [5.93, 45.56]);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, 'https://data.geopf.fr');
  assert.equal(url.searchParams.get('q'), '17 rue fictive 73000 Chambéry');
  assert.equal(calls[0].options.redirect, 'error');
  assert.doesNotMatch(JSON.stringify(calls), /confidentiel|client|contact|example|notes|technicien/i);
  const path = 'clients/' + site.id;
  await boss(path, { ...site, notes: 'Révision', precision: 'manual', geoSource: 'faux', geoDate: 'hier' });
  assert.equal(calls.length, 1);
  const unchanged = await get(site.id);
  assert.equal(unchanged.precision, 'housenumber');
  assert.equal(unchanged.geoDate, site.geoDate);
  await boss(path, { ...unchanged, address: 'Rue fictive' });
  assert.equal((await get(site.id)).precision, 'street');
  assert.equal(calls.length, 2);
  await boss(path, { ...unchanged, address: 'Ancienne version' }, 409);
  assert.equal(calls.length, 2);
});

test('un repère manuel est prioritaire jusqu’au changement d’adresse ou de pays', async (t) => {
  const fetcher = t.mock.fn(async () => geocode('municipality'));
  const { boss, add, get } = await setup(t, fetcher);
  const site = await add({ manualPosition: true, lat: 45.5, lng: 5.86 });
  assert.equal(site.precision, 'manual');
  assert.equal(site.geoSource, 'manual');
  const path = 'clients/' + site.id;
  await boss(path, { ...site, phone: '0000000000' });
  const updated = await get(site.id);
  assert.equal(updated.lat, 45.5);
  assert.equal(updated.geoDate, site.geoDate);
  assert.equal(fetcher.mock.callCount(), 0);
  await boss(path, { ...updated, country: 'ch' });
  const foreign = await get(site.id);
  assert.equal(foreign.country, 'CH');
  assert.equal(foreign.precision, 'unknown');
  assert.equal(foreign.lat, undefined);
  assert.equal(foreign.geoHint, undefined);
  assert.equal(fetcher.mock.callCount(), 0);
  await boss(path, { ...foreign, country: 'FR' });
  const returned = await get(site.id);
  assert.equal(returned.precision, 'city');
  await boss(path, { ...returned, manualPosition: true, lat: 0, lng: 0 });
  assert.equal((await get(site.id)).lat, 0);
  assert.equal(fetcher.mock.callCount(), 1);
});

test('aucune requête avant validation des droits, du pays et de la position', async (t) => {
  const fetcher = t.mock.fn(async () => geocode('street'));
  const { boss, tech } = await setup(t, fetcher);
  await tech('clients', sample, 403);
  await boss('droits/assign', {
    id: 'u1',
    profile: 'technicien',
    overrides: { creer_modifier_sites_clients: true },
    version: 0,
  });
  await tech('clients', { ...sample, manualPosition: true, lat: 45, lng: 6 }, 403);
  await tech('positions/recalculate', { ids: ['c0'] }, 403);
  for (const body of [
    { country: 'F0' },
    { address: '' },
    { manualPosition: true, lat: 91, lng: 6 },
    { maintenanceMinutes: 0 },
  ])
    await boss('clients', { ...sample, ...body }, 400);
  assert.equal(fetcher.mock.callCount(), 0);
  await tech('clients', sample);
  assert.equal(fetcher.mock.callCount(), 1);
});

test('le recalcul est borné, respecte les repères manuels et conserve la position en cas de panne', async (t) => {
  let outage = false;
  const fetcher = t.mock.fn(async () => {
    if (outage) throw new Error('Détail confidentiel de la panne');
    return geocode('street');
  });
  const { boss, add, get } = await setup(t, fetcher);
  const manually = await add({ manualPosition: true, lat: 45, lng: 6 });
  const auto = await add();
  const run = (ids, code) => boss('positions/recalculate', { ids }, code);
  for (const ids of [[], ['c0', 'c0'], ['c0', 'c1', 'c2', 'c3', 'c4', 'c5']]) await run(ids, 400);
  const { items } = await run([manually.id, auto.id, 'absent']);
  assert.deepEqual(
    items.map((i) => i.precision),
    ['manual', 'street', 'unknown'],
  );
  assert.ok(items[2].error);
  assert.equal(fetcher.mock.callCount(), 2);
  assert.deepEqual(await get(manually.id), manually);
  const previous = await get(auto.id);
  assert.equal(previous.version, auto.version + 1);
  assert.ok(
    (await boss('security/audit')).items.some((e) => e.action === 'geocodage' && e.target === auto.id),
  );
  outage = true;
  const failure = await run([auto.id]);
  assert.match(failure.items[0].error, /indisponible/);
  assert.doesNotMatch(JSON.stringify(failure), /confidentiel/);
  assert.deepEqual(await get(auto.id), previous);
  await boss('clients/' + auto.id, { ...previous, address: 'Autre voie' });
  const moved = await get(auto.id);
  assert.equal(moved.precision, 'unknown');
  assert.equal(moved.lat, undefined);
  assert.ok(moved.geoHint);
});

test('une modification concurrente reste prioritaire sur la réponse distante', async (t) => {
  const started = Promise.withResolvers(),
    response = Promise.withResolvers();
  const { boss, get, add } = await setup(t, async () => {
    started.resolve();
    return response.promise;
  });
  const site = await add({ manualPosition: true, lat: 45, lng: 6 });
  const path = 'clients/' + site.id;
  const slow = boss(path, { ...site, version: undefined, address: 'Autre voie' }, 409);
  await started.promise;
  await boss(path, { ...site, manualPosition: true, lat: 45.3, lng: 6.1 });
  response.resolve(geocode('street'));
  await slow;
  assert.equal((await get(site.id)).lat, 45.3);
});

test('les anciennes fiches migrent en FR sans perdre le repère ni la version', (t) => {
  const db = store(':memory:', () => ({
    company: 'Test',
    clients: [{ ...sample, id: 'a', lat: 45, lng: 6 }],
  }));
  t.after(() => db.db.close());
  const site = db.get('clients', 'a');
  assert.equal(site.country, 'FR');
  assert.equal(site.precision, 'manual');
  assert.equal(site.lat, 45);
  assert.equal(site.version, 1);
  require('../lib/positions').migrate(db.db);
  assert.deepEqual(db.get('clients', 'a'), site);
});

for (const demo of [true, false])
  test('aucun appel extérieur en test sans simulation, démo ' + (demo ? 'active' : 'inactive'), async (t) => {
    const { add } = await setup(t, undefined, demo);
    assert.equal((await add()).precision, 'unknown');
  });

test('production : le mode routier est automatique, les trajets sont réutilisés et une sélection invalide ne sort pas', async (t) => {
  let count = 0;
  const { boss, add } = await setup(
    t,
    async () => {
      count++;
      return {
        ok: true,
        json: async () => ({
          distanceUnit: 'kilometer',
          timeUnit: 'minute',
          distance: 15,
          duration: 20,
          geometry: {
            coordinates: [
              [5.7, 45.55],
              [5.8, 45.56],
              [5.9, 45.57],
            ],
          },
        }),
      };
    },
    false,
  );
  const { me, routing } = await boss('state');
  assert.equal(routing.mode, 'road');
  const day = { userId: me.id, date: '2099-02-04' };
  const pending = [];
  for (const [i, lng] of [5.7, 5.9, 6.1].entries()) {
    const site = await add({
      name: 'Test ' + i,
      country: i === 2 ? 'CH' : 'FR',
      manualPosition: true,
      lat: 45.55 + i * 0.01,
      lng,
    });
    const result = await boss('jobs', {
      ...day,
      userId: i === 2 ? null : day.userId,
      clientId: site.id,
      time: ['08:30', '10:00', '13:00'][i],
      duration: 45,
      type: 'Maintenance',
      status: 'planned',
    });
    if (i === 2) pending.push(result.id);
  }
  await boss('routes/preview', { ...day, ids: pending, start: '08:00', end: '17:00', limit: 4 }, 409);
  assert.equal(count, 0);
  for (let i = 0; i < 2; i++) {
    const route = await boss('routes/day', day);
    assert.equal(route.km, 15);
    assert.equal(route.minutes, 20);
    assert.equal(route.legs[0].path.length, 3);
    assert.equal(route.foreignWarning, false);
  }
  assert.equal(count, 1);
});
