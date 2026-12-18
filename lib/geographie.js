// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs = require('node:fs');
const { join } = require('node:path');
const { ensure, text } = require('./validation');

const normalize = (s) =>
  (s || '')
    .toLowerCase()
    .replaceAll('œ', 'oe')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]/g, '');
let communes;
function index() {
  if (communes) return communes;
  communes = new Map();
  for (const line of fs.readFileSync(join(__dirname, 'communes.tsv'), 'utf8').trimEnd().split(/\r?\n/)) {
    const [city, zips, lat, lng] = line.split('\t');
    const key = normalize(city);
    if (!communes.has(key)) communes.set(key, []);
    communes.get(key).push({ city, lat: +lat, lng: +lng, zips: zips.split(',') });
  }
  return communes;
}
const located = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng);
function position(site) {
  if (located(site))
    return { lat: site.lat, lng: site.lng, precision: site.precision === 'city' ? 'city' : 'gps' };
  if (site.country && site.country !== 'FR') return { precision: 'unknown' };
  let list = index().get(normalize(site.city)) || [];
  if (site.zip) list = list.filter((c) => c.zips.includes(site.zip.trim()));
  if (list.length !== 1) return { precision: 'unknown' };
  const { lat, lng } = list[0];
  return { lat, lng, precision: 'city' };
}
function neighbours(points) {
  const known = points.filter(located);
  if (!known.length) return [];
  const ys = known.map((c) => c.lat),
    xs = known.map((c) => c.lng);
  const top = Math.max(...ys),
    bottom = Math.min(...ys),
    left = Math.min(...xs),
    right = Math.max(...xs);
  const pad = Math.max(0.026, (top - bottom) * 0.3, (right - left) * 0.24);
  const result = [];
  const ignore = new Set(known.map((p) => normalize(p.city)));
  for (const [key, items] of index()) {
    if (ignore.has(key)) continue;
    for (const { lat, lng, city } of items)
      if (lat >= bottom - pad && lat <= top + pad && lng >= left - pad * 1.4 && lng <= right + pad * 1.4)
        result.push({ lat, lng, city });
  }
  const step = Math.max(1, Math.ceil(result.length / 20));
  return result.filter((_, i) => !(i % step));
}
function km(a, b) {
  const rad = Math.PI / 180;
  const sin2 = (x) => Math.sin((x * rad) / 2) ** 2;
  return (
    12742 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(sin2(a.lat - b.lat) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sin2(a.lng - b.lng)),
      ),
    )
  );
}
function local(a, b) {
  if (a === b || (a.clientId && a.clientId === b.clientId)) return { km: 0, minutes: 0 };
  if (!located(a) || !located(b)) return null;
  const distance = km(a, b);
  if (distance === 0 && (a.precision === 'city' || b.precision === 'city'))
    return { km: 3, minutes: 10, urban: true };
  if (distance === 0) return { km: 0, minutes: 0 };
  const road = distance * 1.3;
  // Une route un peu plus longue ne doit jamais faire baisser la durée prévue.
  const hours = Math.min(road, 8) / 28 + Math.max(0, road - 8) / 55;
  return { km: road, minutes: Math.ceil(hours * 60 + 3) };
}
function validPoint([lng, lat]) {
  return Number.isFinite(lng) && Math.abs(lng) <= 180 && Number.isFinite(lat) && Math.abs(lat) <= 90;
}
async function request(url, fetcher, signal) {
  try {
    const res = await fetcher(url, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
    });
    if (res.ok) return await res.json();
  } catch {}
  ensure(false, 503, 'Service de cartographie indisponible. Réessayez dans quelques instants.');
}
const point = (p) => `${p.lng},${p.lat}`;
const ign = 'https://data.geopf.fr/';
async function search(input, fetcher = fetch) {
  const q = text(input, 'Adresse', 520, true);
  ensure(q.length >= 3, 400, 'Adresse incomplète.');
  const data = await request(
    ign + 'geocodage/search?' + new URLSearchParams({ q, limit: '5', index: 'address' }),
    fetcher,
    AbortSignal.timeout(9000),
  );
  const items = [];
  for (const f of data.features?.slice(0, 5) || []) {
    const pair = f.geometry?.coordinates;
    if (Array.isArray(pair) && validPoint(pair) && typeof f.properties?.label === 'string')
      items.push({ label: f.properties.label.slice(0, 500), lng: pair[0], lat: pair[1] });
  }
  return items;
}
// La limite IGN est commune aux requêtes simultanées du processus. Aucun cache de sites sur disque.
let next = 0;
async function ignLeg(a, b, fetcher, signal) {
  const wait = Math.max(0, next - Date.now());
  ensure(wait < 1800, 429, 'Calcul en cours. Réessayez dans quelques instants.');
  next = Date.now() + wait + 260;
  if (wait) await new Promise((r) => setTimeout(r, wait));
  const query = new URLSearchParams({
    resource: 'bdtopo-osrm',
    start: point(a),
    end: point(b),
    profile: 'car',
    optimization: 'fastest',
    geometryFormat: 'geojson',
    distanceUnit: 'kilometer',
    timeUnit: 'minute',
    getSteps: 'false',
    getBbox: 'false',
  });
  const data = await request(ign + 'navigation/itineraire?' + query, fetcher, signal);
  const path = data.geometry?.coordinates;
  ensure(
    data.distanceUnit === 'kilometer' &&
      data.timeUnit === 'minute' &&
      Number.isFinite(data.distance) &&
      data.distance >= 0 &&
      Number.isFinite(data.duration) &&
      data.duration >= 0 &&
      Array.isArray(path) &&
      path.length >= 2 &&
      path.every((p) => Array.isArray(p) && validPoint(p)),
    503,
    'Trajet routier indisponible.',
  );
  return { km: data.distance, minutes: Math.ceil(data.duration), path };
}
const coordinate = (p) => [+p.lat.toFixed(5), +p.lng.toFixed(5)].join(',');
const pair = (a, b) => coordinate(a) + '>' + coordinate(b);
const domestic = (p) => (p.country || 'FR') === 'FR';
async function network(points, mode, all, check = () => {}, fetcher = fetch, cache, provider) {
  // Le plan local et ses estimations sont réservés à la démonstration déconnectée.
  if (mode === 'demo' || mode === 'local') return local;
  const edges = new Map();
  const needed = [];
  const external = provider
    ? require('node:crypto')
        .createHash('sha256')
        .update(provider.kind + provider.url)
        .digest('hex')
    : '';
  cache?.purge();
  // Ne pas conserver le point de départ personnel dans le cache de 30 jours,
  // même si une visite est située aux mêmes coordonnées après dédoublonnage.
  const personal = points.find((p) => p.personal && located(p));
  const privatePoint = personal && coordinate(personal);
  const unique = all
    ? Array.from(new Map(points.filter(located).map((p) => [coordinate(p), p])).values())
    : points;
  for (const [i, a] of unique.entries()) {
    for (const b of all ? unique : unique.slice(i + 1, i + 2)) {
      if (!located(a) || !located(b) || coordinate(a) === coordinate(b)) continue;
      const key = pair(a, b);
      if (edges.has(key)) continue;
      const french = domestic(a) && domestic(b);
      const source = french ? 'ign' : external;
      if (!source) {
        edges.set(key, null);
        continue;
      }
      const persist = !privatePoint || (coordinate(a) !== privatePoint && coordinate(b) !== privatePoint);
      const cached = persist && cache?.get(key, source);
      edges.set(key, cached || null);
      if (!cached) needed.push({ a, b, key, source, french, persist });
    }
  }
  ensure(
    needed.length <= 90,
    400,
    'Plus de 90 trajets restent à calculer. Réduisez la sélection à dix points ou moins.',
  );
  const signal = AbortSignal.timeout(55000);
  for (let i = 0; i < needed.length; i += 3) {
    check();
    await Promise.all(
      needed.slice(i, i + 3).map(async ({ a, b, key, source, french, persist }) => {
        let leg;
        try {
          if (!fetcher || signal.aborted) throw Error('Indisponible');
          if (french) {
            const compute = () => ignLeg(a, b, fetcher, signal);
            leg = await (cache?.share ? cache.share(key, compute) : compute());
          } else {
            const result = await require('./europe').journey(
              a,
              b,
              provider,
              fetcher,
              AbortSignal.any([signal, AbortSignal.timeout(9000)]),
            );
            ensure(Number.isFinite(result.seconds) && result.seconds >= 0, 503, 'Durée inconnue.');
            leg = { km: result.km, minutes: Math.ceil(result.seconds / 60), path: result.path };
          }
          ensure(
            Number.isFinite(leg.km) &&
              leg.km >= 0 &&
              Array.isArray(leg.path) &&
              leg.path.length >= 2 &&
              leg.path.length <= 200000 &&
              leg.path.every((p) => Array.isArray(p) && validPoint(p)),
            503,
            'Trajet invalide.',
          );
          leg.path = leg.path.map(([lng, lat]) => [lng, lat]);
        } catch (error) {
          if (error.status === 429) throw error;
          edges.set(key, { ...local(a, b), estimated: true });
          return;
        }
        check();
        if (persist) cache?.set(key, source, leg);
        edges.set(key, leg);
      }),
    );
  }
  return (a, b) => {
    if (a === b || (a.clientId && a.clientId === b.clientId)) return { km: 0, minutes: 0 };
    if (!located(a) || !located(b)) return null;
    if (coordinate(a) === coordinate(b)) {
      if ([a, b].some((p) => ['street', 'city'].includes(p.precision))) return null;
      return { km: 0, minutes: 0 };
    }
    return edges.get(pair(a, b)) || null;
  };
}
module.exports = { position, neighbours, local, search, network, located };
