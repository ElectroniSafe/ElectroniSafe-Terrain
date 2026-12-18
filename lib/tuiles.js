// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { crc32 } = require('node:zlib');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { ensure } = require('./validation');

const unavailable = 'Fond de carte indisponible.';
const limit = 2 * 1024 * 1024;
const ttl = 24 * 60 * 60 * 1000;
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Le navigateur reçoit exclusivement des tuiles PNG carrées. Vérifier la
// structure, les dimensions et les sommes de contrôle sans décompresser.
function valid(bytes) {
  if (!bytes.subarray(0, 8).equals(signature)) return false;
  let hasPixels = false;
  for (let i = 8; i + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(i);
    const end = i + 8 + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end)) return false;
    const type = bytes.toString('latin1', i + 4, i + 8);
    if (i === 8) {
      if (type !== 'IHDR' || size !== 13) return false;
      const width = bytes.readUInt32BE(16);
      if (![256, 512].includes(width) || bytes.readUInt32BE(20) !== width) return false;
    } else if (type === 'IHDR') return false;
    if (type === 'IDAT' && size) hasPixels = true;
    if (type === 'IEND') return !size && hasPixels && end + 4 === bytes.length;
    i = end + 4;
  }
  return false;
}

function source(country, z, x, y, services) {
  let url, headers;
  if (country === 'FR') {
    const params = new URLSearchParams({
      SERVICE: 'WMTS',
      REQUEST: 'GetTile',
      VERSION: '1.0.0',
      LAYER: 'GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2',
      STYLE: 'normal',
      FORMAT: 'image/png',
      TILEMATRIXSET: 'PM',
      TILEMATRIX: z,
      TILEROW: y,
      TILECOL: x,
    });
    url = 'https://data.geopf.fr/wmts?' + params;
    headers = new Headers();
  } else {
    const provider = services()?.tiles;
    ensure(provider?.url, 503, unavailable);
    const template = provider.url.replace(/%7B([zxy])%7D/gi, '{$1}');
    ensure(
      ['{x}', '{y}', '{z}'].every((k) => template.includes(k)),
      503,
      unavailable,
    );
    url = template.replaceAll('{z}', z).replaceAll('{x}', x).replaceAll('{y}', y);
    ensure(/^https?:\/\//i.test(url), 503, unavailable);
    headers = new Headers(provider.headers);
    for (const name of ['cookie', 'origin', 'referer', 'host']) headers.delete(name);
  }
  headers.set('accept', 'image/png');
  // Séparer les caches des fournisseurs et des options de licence sans y conserver leurs secrets.
  const key = createHash('sha256')
    .update(JSON.stringify([url, [...headers]]))
    .digest('hex');
  return { url, headers, key };
}

async function download(fetcher, { url, headers }) {
  try {
    const response = await fetcher(url, {
      headers,
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(8000),
    });
    if (
      !response.ok ||
      response.redirected ||
      !/^image\/png(?:;|$)/i.test(response.headers.get('content-type')) ||
      Number(response.headers.get('content-length')) > limit
    ) {
      await response.body?.cancel();
      return;
    }
    let length = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > limit) return;
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, length);
    if (valid(bytes)) return bytes;
  } catch {
    // Un message du fournisseur peut contenir sa configuration privée.
  }
}

function service({ signedIn, fetcher, services = () => ({}) }) {
  const cache = new Map(),
    pending = new Map(),
    waiting = [];
  let size = 0,
    active = 0,
    next = 0;
  function remove(key) {
    size -= cache.get(key).bytes.length;
    cache.delete(key);
  }
  async function load(tile) {
    // Limiter la concurrence et espacer les départs, également sur les serveurs privés.
    if (active >= 8) await new Promise((resolve) => waiting.push(resolve));
    else active++;
    try {
      const now = Date.now();
      const wait = Math.max(0, next - now);
      next = now + wait + 25;
      if (wait) await delay(wait);
      const bytes = await download(fetcher, tile);
      ensure(bytes, 503, unavailable);
      cache.set(tile.key, { bytes, expires: Date.now() + ttl });
      size += bytes.length;
      while (cache.size > 512 || size > 32 * 1024 * 1024) remove(cache.keys().next().value);
      return bytes;
    } finally {
      pending.delete(tile.key);
      if (waiting.length) waiting.shift()();
      else active--;
    }
  }
  function lookup(tile) {
    const hit = cache.get(tile.key);
    if (hit && hit.expires > Date.now()) return hit.bytes;
    if (hit) remove(tile.key);
    if (!pending.has(tile.key)) {
      ensure(pending.size < 128, 429, 'Carte occupée. Réessayez dans quelques instants.');
      pending.set(tile.key, load(tile));
    }
    return pending.get(tile.key);
  }
  return async function route(req, res, pathname) {
    const actor = signedIn(req);
    ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
    const match =
      /^\/api\/tiles\/([A-Z]{2})\/(0|[1-9]|1[0-8])\/(0|[1-9]\d{0,5})\/(0|[1-9]\d{0,5})\.png$/.exec(pathname);
    ensure(match, 404, 'Tuile introuvable.');
    const [, country, z, x, y] = match;
    ensure(+x < 2 ** z && +y < 2 ** z, 400, 'Coordonnées de tuile invalides.');
    ensure(fetcher, 503, unavailable);
    const tile = source(country, z, x, y, services);
    const bytes = await lookup(tile);
    const current = signedIn(req);
    ensure(current.id === actor.id && current.role === actor.role, 403, 'Session modifiée.');
    if (country !== 'FR')
      ensure(source(country, z, x, y, services).key === tile.key, 409, 'Configuration modifiée.');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(bytes);
  };
}
module.exports = { service };
