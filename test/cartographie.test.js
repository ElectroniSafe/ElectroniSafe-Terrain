// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { cache, lifetime } = require('../lib/cache-trajets');
const { configure } = require('../lib/europe');
const { network } = require('../lib/geographie');
const { locate } = require('../lib/positions');
const a = {
  country: 'FR',
  lat: 45.512344,
  lng: 5.89,
  clientId: 'client-prive',
  address: 'Rue confidentielle',
};
const b = { country: 'FR', lat: 45.72, lng: 6.11, name: 'Nom confidentiel' };
const path = Array.from({ length: 450 }, (_, i) => [a.lng + i * 0.0004, a.lat + i * 0.0004]);
const ok = (data) => ({ ok: true, json: async () => data });
const response = () =>
  ok({
    distance: 41.5,
    distanceUnit: 'kilometer',
    duration: 38.2,
    timeUnit: 'minute',
    geometry: { coordinates: path },
  });
function setup(t) {
  const db = new DatabaseSync(':memory:');
  let now = 0;
  const memo = cache(db, () => now);
  t.after(() => {
    memo.stop();
    db.close();
  });
  return {
    memo,
    advance: (ms) => {
      now += ms;
    },
    rows: () => db.prepare('SELECT * FROM route_cache').all(),
  };
}
test('trajet voiture le plus rapide, tracé complet, cache orienté à cinq décimales sans identité, purge à 30 jours', async (t) => {
  const { memo, advance, rows } = setup(t);
  let calls = [];
  async function route(start, end) {
    const leg = await network(
      [start, end],
      'road',
      false,
      undefined,
      async (url) => {
        calls.push(url);
        return response();
      },
      memo,
    );
    return leg(start, end);
  }
  assert.deepEqual(await route(a, b), { km: 41.5, minutes: 39, path });
  const request = new URL(calls[0]);
  assert.equal(request.searchParams.get('optimization'), 'fastest');
  assert.equal(request.searchParams.get('profile'), 'car');
  assert.doesNotMatch(calls[0], /client|priv|confidentiel/);
  assert.equal(rows()[0].pair, '45.51234,5.89>45.72,6.11');
  assert.equal(rows()[0].source, 'ign');
  assert.equal(rows()[0].expires, 30 * 86400000);
  advance(lifetime - 1);
  assert.deepEqual((await route({ ...a, lat: 45.512341, clientId: 'autre' }, b)).path, path);
  assert.equal(calls.length, 1);
  await route(b, a);
  assert.equal(calls.length, 2);
  advance(1);
  memo.purge();
  assert.equal(rows().length, 1);
  await route(a, b);
  assert.equal(calls.length, 3);
});
test('panne temporaire : estimation signalée et jamais enregistrée, seul le tronçon en échec est réessayé', async (t) => {
  const { memo, rows } = setup(t);
  const c = { lat: 45.81, lng: 6.24 };
  const leg = await network(
    [a, b, c],
    'road',
    false,
    undefined,
    async (url) => {
      if (new URL(url).searchParams.get('start').startsWith('5.')) throw Error('Indisponible');
      return response();
    },
    memo,
  );
  assert.equal(leg(a, b).estimated, true);
  assert.equal(leg(a, b).path, undefined);
  assert.ok(leg(a, b).km > 0);
  assert.deepEqual(leg(b, c).path, path);
  assert.equal(rows().length, 1);
  let calls = 0;
  const next = await network(
    [a, b, c],
    'road',
    false,
    undefined,
    async () => {
      calls++;
      return response();
    },
    memo,
  );
  assert.equal(calls, 1);
  assert.deepEqual(next(a, b).path, path);
});
const abroad = { ...a, country: 'IT', address: '12 via Prova', zip: '00100', city: 'Roma' };
test('hors France sans fournisseur, même avec l’option future, aucun appel ni estimation silencieuse', async () => {
  const services = configure({}, true);
  assert.equal(services.search, null);
  assert.equal(services.tiles, null);
  let calls = 0;
  const fetcher = async () => {
    calls++;
  };
  assert.match((await locate(abroad, fetcher, services.search)).error, /manuellement/);
  const leg = await network([abroad, b], 'road', false, undefined, fetcher, null, services.routes);
  assert.equal(leg(abroad, b), null);
  assert.equal(calls, 0);
  assert.equal(configure({ TERRAIN_TILE_URL: 'https://example.org/{z}/{x}.png' }).tiles, null);
  assert.equal(
    configure({ TERRAIN_ROUTER_URL: 'http://example.org', TERRAIN_ROUTER_KEY: randomUUID() }).routes,
    null,
  );
});
for (const kind of ['nominatim', 'photon']) {
  test(`géocodage ${kind} limité à l’adresse et au pays, configuration privée`, async () => {
    const key = randomUUID();
    const services = configure({
      TERRAIN_GEOCODER_URL: 'https://example.org/',
      TERRAIN_GEOCODER_TYPE: kind,
      TERRAIN_GEOCODER_KEY: key,
    });
    let call;
    const result = await locate(
      abroad,
      async (url, params) => {
        call = { url: new URL(url), params };
        return kind === 'photon'
          ? ok({
              features: [
                {
                  properties: { countrycode: 'IT', housenumber: '12' },
                  geometry: { coordinates: [12.3, 41.9] },
                },
              ],
            })
          : ok([{ address: { country_code: 'it', house_number: '12' }, lon: '12.3', lat: '41.9' }]);
      },
      services.search,
    );
    assert.equal(call.url.pathname, kind === 'photon' ? '/api' : '/search');
    assert.equal(call.url.searchParams.get('q'), '12 via Prova 00100 Roma IT');
    assert.doesNotMatch(call.url.href, /client|priv/);
    assert.equal(call.params.headers['X-API-Key'], key);
    assert.equal(call.params.redirect, 'error');
    assert.equal(JSON.stringify(services.public).includes(key), false);
    assert.equal(result.precision, 'housenumber');
    assert.equal(result.geoSource, kind);
    assert.equal(result.lng, 12.3);
  });
}
for (const kind of ['valhalla', 'osrm']) {
  test(`trajet frontalier ${kind} sans attribut métier et sans réutilisation du cache IGN`, async (t) => {
    const { memo } = setup(t);
    const service = configure({
      TERRAIN_ROUTER_TYPE: kind,
      TERRAIN_ROUTER_URL: 'https://example.org',
    }).routes;
    await network([a, b], 'road', false, undefined, async () => response(), memo);
    let call;
    const leg = await network(
      [abroad, b],
      'road',
      false,
      undefined,
      async (url, params) => {
        call = { url, params };
        return kind === 'osrm'
          ? ok({ routes: [{ distance: 12600, duration: 1081, geometry: { coordinates: path } }] })
          : ok({ trip: { legs: [{ summary: { length: 12.6, time: 1081 }, shape: { coordinates: path } }] } });
      },
      memo,
      service,
    );
    assert.deepEqual(leg(abroad, b), { km: 12.6, minutes: 19, path });
    assert.doesNotMatch(JSON.stringify(call), /client|priv|confidentiel|Prova|Roma/);
    assert.equal(call.params.redirect, 'error');
    if (kind === 'osrm') assert.match(call.url, /\/route\/v1\/driving\/5.89,45.512344;6.11,45.72\?/);
    else
      assert.deepEqual(
        JSON.parse(call.params.body).locations,
        [abroad, b].map(({ lat, lng }) => ({ lat, lon: lng })),
      );
  });
}

test('recherches simultanées pour les mêmes points, un calcul et aucun faux secours', async (t) => {
  const { memo } = setup(t);
  let count = 0;
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      network(
        [a, b],
        'road',
        false,
        undefined,
        async () => {
          count++;
          return response();
        },
        memo,
      ),
    ),
  );
  assert.equal(count, 1);
  for (const leg of results) assert.equal(leg(a, b).km, 41.5);
});
test('les adresses homonymes, les suffixes et les résultats imprécis restent à contrôler', async () => {
  const input = { country: 'FR', city: 'Chambéry', zip: '73000', address: '12 rue Fictive' };
  const candidate = (lng, changes) => ({
    geometry: { coordinates: [lng, 45.6] },
    properties: {
      housenumber: '12',
      type: 'housenumber',
      street: 'Rue fictive',
      city: 'Chambery',
      ...changes,
    },
  });
  const features = [
    candidate(5.1, { city: 'Autre' }),
    candidate(5.2, { street: 'Autre rue' }),
    candidate(5.3, { housenumber: '12 bis' }),
    candidate(5.4, { score: 0.21 }),
  ];
  const fetcher = async () => ok({ features });
  assert.equal((await locate(input, fetcher)).precision, 'street');
  features.push(candidate(5.5, {}));
  const precise = await locate(input, fetcher);
  assert.equal(precise.precision, 'housenumber');
  assert.equal(precise.lng, 5.5);
});
