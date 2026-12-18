// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../lib/geographie');
const { describe } = require('../lib/routes');
const a = {
  id: 'a',
  city: 'Chambéry',
  lat: 45.566227,
  lng: 5.920541,
  precision: 'gps',
  name: 'Client privé',
  time: '09:00',
  duration: 60,
};
const b = {
  id: 'b',
  city: 'Albertville',
  lat: 45.675,
  lng: 6.391,
  precision: 'gps',
  time: '11:00',
  duration: 120,
};
const ok = (data) => ({ ok: true, json: async () => data });
test('communes locales, codes postaux, homonymes et estimation urbaine annoncée', async () => {
  const city = geo.position({ city: 'chambery', zip: '73000' });
  assert.equal(city.precision, 'city');
  assert.equal(geo.position({ city: 'Chambéry', zip: '73200' }).precision, 'unknown');
  assert.equal(geo.position({ city: 'Saint-Martin' }).precision, 'unknown');
  assert.equal(geo.position({ lat: 0, lng: 0 }).precision, 'gps');
  assert.deepEqual(geo.local(city, { ...city }), { km: 3, minutes: 10, urban: true });
  assert.equal(geo.local(city, {}), null);
  const leg = await geo.network(
    [a, b],
    'local',
    true,
    () => {},
    () => assert.fail('Appel réseau en local'),
  );
  const trip = describe([a, b], null, leg);
  assert.equal(trip.work, 180);
  assert.ok(trip.km > 40 && trip.km < 60);
  assert.equal(trip.incomplete, false);
  assert.equal(trip.legs.length, 1);
});
test('géocodage ponctuel, aucune propriété supplémentaire transmise à l’écran', async () => {
  const result = await geo.search(' Place de la Mairie ', async (url) => {
    assert.equal(new URL(url).searchParams.get('q'), 'Place de la Mairie');
    return ok({
      features: [
        { geometry: { coordinates: [a.lng, a.lat] }, properties: { label: 'Place de la Mairie', extra: 42 } },
        { geometry: { coordinates: [5, 110] }, properties: { label: 'Erreur' } },
      ],
    });
  });
  assert.deepEqual(result, [{ label: 'Place de la Mairie', lat: a.lat, lng: a.lng }]);
});
test('calcul routier dans chaque sens, coordonnées seules et précision à la commune', async () => {
  const calls = [];
  const city = geo.position({ city: 'Chambéry' });
  const leg = await geo.network(
    [a, b, city, a],
    'ign',
    true,
    () => {},
    async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.doesNotMatch(url, /priv|client|Chamb|Albertville|09:00/i);
      const target = new URL(url);
      assert.equal(target.origin, 'https://data.geopf.fr');
      const start = target.searchParams.get('start');
      calls.push(start);
      return ok({
        geometry: {
          coordinates: [
            [a.lng, a.lat],
            [b.lng, b.lat],
          ],
        },
        distanceUnit: 'kilometer',
        timeUnit: 'minute',
        distance: 52.25,
        duration: start.startsWith('5.') ? 44.7 : 48.2,
      });
    },
  );
  assert.equal(calls.length, 6);
  assert.equal(leg(a, b).minutes, 45);
  assert.equal(leg(b, a).minutes, 49);
  assert.equal(leg(b, city).path.length, 2);
  const trip = describe([b], a, leg);
  assert.equal(trip.minutes, 94);
  assert.equal(trip.km, 104.5);
  assert.equal(trip.legs[0].path.length, 2);
});
test('les erreurs de service ne se transforment pas en distances routières fictives', async () => {
  const fallback = await geo.network(
    [a, b],
    'ign',
    false,
    () => {},
    async () => ok({ distance: 0, duration: 0 }),
  );
  assert.equal(fallback(a, b).estimated, true);
  assert.equal(fallback(a, b).path, undefined);
  await assert.rejects(
    geo.network(
      [a, b],
      'ign',
      false,
      () => {
        throw Error('Changement de session');
      },
      async () => assert.fail(),
    ),
    /Changement de session/,
  );
  await assert.rejects(
    geo.search('Mairie', async () => {
      throw Error('Erreur externe');
    }),
    { status: 503 },
  );
});

test('la base personnelle et ses tracés ne passent pas par le cache persistant, les trajets entre sites restent réutilisables', async () => {
  const base = { lat: 45.618923, lng: 5.978317, personal: true };
  const accesses = [],
    writes = [];
  const cache = {
    purge() {},
    get(pair) {
      accesses.push(pair);
    },
    set(pair) {
      writes.push(pair);
    },
  };
  const fetcher = async (url) => {
    const params = new URL(url).searchParams;
    return ok({
      geometry: { coordinates: ['start', 'end'].map((k) => params.get(k).split(',').map(Number)) },
      distanceUnit: 'kilometer',
      timeUnit: 'minute',
      distance: 7,
      duration: 12,
    });
  };
  const leg = await geo.network([base, a, b, base], 'road', false, () => {}, fetcher, cache);
  assert.equal(leg(base, a).minutes, 12);
  assert.equal(leg(b, base).minutes, 12);
  assert.deepEqual(accesses, ['45.56623,5.92054>45.675,6.391']);
  assert.deepEqual(writes, accesses);
});
