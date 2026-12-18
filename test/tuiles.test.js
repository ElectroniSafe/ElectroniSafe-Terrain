// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { crc32, deflateSync } = require('node:zlib');
const { service } = require('../lib/tuiles');
const { createServer } = require('../server');

// Tuile fictive unie, sans image ni téléchargement tiers.
function chunk(name, data = Buffer.alloc(0)) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length);
  out.write(name, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}
const header = Buffer.alloc(13);
header.writeUInt32BE(256, 0);
header.writeUInt32BE(256, 4);
header[8] = 8;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(Buffer.alloc(257 * 256))),
  chunk('IEND'),
]);
const image = (bytes = png, headers = {}) =>
  new Response(bytes, { headers: { 'content-type': 'image/png', ...headers } });
const path = '/api/tiles/FR/8/132/91.png';
const url = 'https://tiles.example.org/{z}/{x}/{y}.png';
function reader(options) {
  const route = service({ signedIn: () => ({ id: 'a', role: 'tech' }), ...options });
  return async (pathname = path, method = 'GET') => {
    const request = { method, headers: { cookie: 'session', referer: 'application' } };
    let bytes;
    await route(
      request,
      {
        setHeader() {},
        end(data) {
          bytes = data;
        },
      },
      pathname,
    );
    return bytes;
  };
}

test('proxy WMTS et XYZ, authentification obligatoire et aucune fuite de session vers le fournisseur', async (t) => {
  const send = globalThis.fetch;
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Appel externe non simulé.'));
  const calls = [];
  const server = createServer({
    demo: true,
    filename: ':memory:',
    mapEnv: { TERRAIN_TILE_URL: url },
    mapFetch: async (target, options) => {
      calls.push({ url: new URL(target), options });
      return image(png, { 'set-cookie': 'externe' });
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await once(server, 'close');
    assert.equal(network.mock.callCount(), 0);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await send(origin + path)).status, 401);
  assert.equal(calls.length, 0);
  const state = await send(origin + '/api/state');
  const cookie = state.headers.get('set-cookie').split(';')[0];
  await state.json();
  for (const name of [path, path, path.replace('/FR/', '/CH/')]) {
    const res = await send(origin + name, { headers: { cookie, origin } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.has('set-cookie'), false);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), png);
  }
  assert.equal((await send(origin + path)).status, 401);
  assert.equal(calls.length, 2);
  const [ign, other] = calls;
  assert.equal(other.url.href, 'https://tiles.example.org/8/132/91.png');
  assert.equal(ign.url.origin + ign.url.pathname, 'https://data.geopf.fr/wmts');
  assert.deepEqual(Object.fromEntries(ign.url.searchParams), {
    SERVICE: 'WMTS',
    REQUEST: 'GetTile',
    VERSION: '1.0.0',
    LAYER: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2',
    STYLE: 'normal',
    FORMAT: 'image/png',
    TILEMATRIXSET: 'PM',
    TILEMATRIX: '8',
    TILEROW: '91',
    TILECOL: '132',
  });
  for (const { options } of calls) {
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.deepEqual([...options.headers], [['accept', 'image/png']]);
  }
});

test('une seule requête partagée, cache temporaire et contrôle de session avant restitution', async (t) => {
  let actor = { id: 'a', role: 'tech' };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const gate = Promise.withResolvers();
  const fetcher = t.mock.fn(async () => {
    await gate.promise;
    return image();
  });
  const get = reader({ signedIn: () => actor, fetcher });
  const first = get(),
    second = get();
  actor = { id: 'b', role: 'tech' };
  gate.resolve();
  await Promise.all([assert.rejects(first, { status: 403 }), assert.rejects(second, { status: 403 })]);
  assert.deepEqual(await get(), png);
  assert.equal(fetcher.mock.callCount(), 1);
  now += 25 * 3600000;
  assert.deepEqual(await get(), png);
  assert.equal(fetcher.mock.callCount(), 2);
});

test('seuls les indices de tuile valides atteignent le fournisseur configuré', async (t) => {
  const fetcher = t.mock.fn(async () => image());
  const get = reader({ fetcher });
  await assert.rejects(get(path, 'POST'), { status: 405 });
  for (const invalid of [
    'FR/19/0/0.png',
    'FR/8/-1/0.png',
    'FR/1/1/0.jpg',
    '../8/0/0.png',
    'FR/1/0/1.png/autre',
  ])
    await assert.rejects(get('/api/tiles/' + invalid), { status: 404 });
  await assert.rejects(get('/api/tiles/FR/8/256/0.png'), { status: 400 });
  await assert.rejects(get('/api/tiles/FR/0/0/1.png'), { status: 400 });
  await assert.rejects(get(path.replace('/FR/', '/BE/')), { status: 503 });
  await assert.rejects(reader({ fetcher: null })(), { status: 503 });
  assert.equal(fetcher.mock.callCount(), 0);
  await get('/api/tiles/FR/0/0/0.png');
  await get('/api/tiles/FR/18/262143/262143.png');
  assert.equal(fetcher.mock.callCount(), 2);
});

test('une réponse non PNG, tronquée, altérée, trop lourde ou en erreur ne pollue pas le cache', async () => {
  const invalid = Buffer.from(png);
  invalid[50] ^= 1;
  const responses = [
    new Response('Introuvable', { status: 404 }),
    image(png, { 'content-type': 'text/html' }),
    image('<html>'),
    image(invalid),
    image(png.subarray(0, -12)),
    image(png, { 'content-length': '5000000' }),
    image(Buffer.alloc(2200000)),
  ];
  const get = reader({ fetcher: async () => responses.shift() || image() });
  for (let i = responses.length; i > 0; i--) await assert.rejects(get(), { status: 503 });
  assert.deepEqual(await get(), png);
});
