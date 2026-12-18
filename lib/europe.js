// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Origine UE du service ElectroniSafe, à remplir par l’éditeur.
// Ne jamais embarquer de secret dans l’application.
const EUROPE_URL = '';

function endpoint(url, key, kind) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
      return null;
    if (key && u.protocol !== 'https:') return null;
    return { url: url.replace(/\/+$/, ''), kind, headers: key ? { 'X-API-Key': key } : {} };
  } catch {
    return null;
  }
}
function configure(env, licensed) {
  const base = EUROPE_URL && licensed ? EUROPE_URL : '';
  const geocoder = base ? 'nominatim' : (env.TERRAIN_GEOCODER_TYPE || 'nominatim').toLowerCase();
  const router = base ? 'osrm' : (env.TERRAIN_ROUTER_TYPE || 'osrm').toLowerCase();
  const search = ['photon', 'nominatim'].includes(geocoder)
    ? endpoint(
        base ? base + '/addresses' : env.TERRAIN_GEOCODER_URL,
        base ? '' : env.TERRAIN_GEOCODER_KEY,
        geocoder,
      )
    : null;
  const routes = ['valhalla', 'osrm'].includes(router)
    ? endpoint(base ? base + '/routes' : env.TERRAIN_ROUTER_URL, base ? '' : env.TERRAIN_ROUTER_KEY, router)
    : null;
  const template = base ? base + '/tiles/{z}/{x}/{y}.png' : env.TERRAIN_TILE_URL;
  const tiles = ['{z}', '{x}', '{y}'].every((t) => template?.includes(t))
    ? endpoint(template, base ? '' : env.TERRAIN_TILE_KEY, 'xyz')
    : null;
  return {
    search,
    routes,
    tiles,
    public: {
      foreignSearch: !!search,
      foreignRoutes: !!routes,
      foreignTiles: !!tiles,
      foreignAttribution: base ? 'ElectroniSafe' : (env.TERRAIN_TILE_ATTRIBUTION || '').slice(0, 160),
    },
  };
}

const normal = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{Letter}\p{Number}]/gu, '');
function grade(input, n, road, city) {
  const [, number, street] =
    input.address.match(/^\s*(\d+(?:\s*(?:bis|ter|quater|[A-Za-z])\b)?)\s*[,]?\s*(.*)$/i) || [];
  if (city && input.city && normal(city) !== normal(input.city)) return null;
  if (road && normal(road) !== normal(street || input.address)) return 'city';
  if (number && n && normal(number) === normal(n)) return 'housenumber';
  return n || road ? 'street' : 'city';
}
function better(previous, point) {
  const levels = ['city', 'street', 'housenumber'];
  return !previous || levels.indexOf(point.precision) > levels.indexOf(previous.precision) ? point : previous;
}
async function locate(input, service, fetcher) {
  const { address, zip, city, country } = input;
  const photon = service.kind === 'photon';
  const args = new URLSearchParams({
    q: [address, zip, city, country].filter(Boolean).join(' '),
    limit: '5',
  });
  if (!photon) {
    args.set('countrycodes', country.toLowerCase());
    args.set('addressdetails', '1');
    args.set('format', 'jsonv2');
  }
  const res = await fetcher(service.url + (photon ? '/api?' : '/search?') + args, {
    headers: service.headers,
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  if (!res.ok) throw Error('Indisponible');
  const data = await res.json();
  const list = photon ? data?.features : data;
  if (!Array.isArray(list)) throw Error('Réponse incorrecte');
  let best = null;
  for (const item of list.slice(0, 5)) {
    const p = photon ? item?.properties : item?.address;
    const code = p?.countrycode || p?.country_code;
    if (
      !p ||
      (code && String(code).toUpperCase() !== country) ||
      (p.postcode && zip && String(p.postcode) !== zip)
    )
      continue;
    const lat = photon ? item.geometry?.coordinates?.[1] : parseFloat(item.lat);
    const lng = photon ? item.geometry?.coordinates?.[0] : parseFloat(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const precision = grade(
      input,
      p.housenumber || p.house_number,
      p.road || p.street,
      p.city || p.town || p.village,
    );
    if (!precision) continue;
    best = better(best, { lat, lng, precision, geoSource: service.kind, geoDate: new Date().toISOString() });
  }
  return best;
}

async function journey(a, b, service, fetcher, signal) {
  const query = { headers: service.headers, redirect: 'error', signal };
  let url;
  if (service.kind === 'valhalla') {
    url = service.url + '/route';
    query.method = 'POST';
    query.headers = { ...query.headers, 'Content-Type': 'application/json' };
    query.body = JSON.stringify({
      locations: [a, b].map(({ lat, lng }) => ({ lat, lon: lng })),
      costing: 'auto',
      units: 'kilometers',
      shape_format: 'geojson',
    });
  } else {
    const coordinates = [a, b].map((p) => `${p.lng},${p.lat}`).join(';');
    url = service.url + `/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`;
  }
  const res = await fetcher(url, query);
  if (!res.ok) throw Error('Service indisponible');
  const data = await res.json();
  if (service.kind === 'valhalla') {
    const leg = data.trip?.legs?.[0];
    return { km: leg?.summary?.length, seconds: leg?.summary?.time, path: leg?.shape?.coordinates };
  }
  const first = data.routes?.[0];
  return {
    km: typeof first?.distance === 'number' ? first.distance / 1000 : NaN,
    seconds: first?.duration,
    path: first?.geometry?.coordinates,
  };
}
module.exports = { configure, locate, journey, grade, better };
