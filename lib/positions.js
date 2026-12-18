// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { bool, ensure, identifier, number, text } = require('./validation');
const { json, readJson } = require('./http');

const keys = ['lat', 'lng', 'precision', 'geoSource', 'geoDate'];
const now = () => new Date().toISOString();
const located = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng);
const manual = (p) => located(p) && (!p.precision || p.precision === 'manual');
const unknown = (error) => ({ precision: 'unknown', geoSource: 'none', geoDate: now(), error });

function migrate(db) {
  db.exec(`UPDATE clients SET data=json_set(data,'$.country','FR')
    WHERE json_extract(data,'$.country') IS NULL AND json_extract(data,'$.archivedOn') IS NULL`);
  // Les coordonnées de la version précédente ont été validées par le responsable.
  db.prepare(
    `UPDATE clients SET data=json_set(data,'$.precision','manual','$.geoSource','manual','$.geoDate',?)
    WHERE json_extract(data,'$.precision') IS NULL AND json_extract(data,'$.archivedOn') IS NULL
    AND json_extract(data,'$.lat') BETWEEN -90 AND 90 AND json_extract(data,'$.lng') BETWEEN -180 AND 180`,
  ).run(now());
}

function address(site) {
  return { address: site.address, zip: site.zip, city: site.city, country: site.country ?? 'FR' };
}

function replace(site, position) {
  for (const key of keys) {
    if (position[key] === undefined) delete site[key];
    else site[key] = position[key];
  }
}

function validate(site, body, existing, actor) {
  site.country = text(body.country ?? existing?.country ?? 'FR', 'Pays', 2, true).toUpperCase();
  ensure(/^[A-Z]{2}$/.test(site.country), 400, 'Indiquez le code pays sur deux lettres.');
  const override = bool(body.manualPosition);
  if (actor?.role !== 'admin')
    ensure(
      !override && ['lat', 'lng'].every((k) => body[k] === undefined || body[k] === existing?.[k]),
      403,
      'Le déplacement du repère est réservé au responsable.',
    );
  ensure((body.lat === undefined) === (body.lng === undefined), 400, 'Indiquez les deux coordonnées GPS.');
  if (override || body.lat != null || body.lng != null) {
    const lat = number(body.lat, -90, 90, 'Latitude', false);
    const lng = number(body.lng, -180, 180, 'Longitude', false);
    if (override) {
      replace(site, { lat, lng, precision: 'manual', geoSource: 'manual', geoDate: now() });
      return false;
    }
  }
  if (existing && Object.entries(address(existing)).every(([k, v]) => (v ?? '') === site[k])) {
    replace(site, existing);
    return false;
  }
  return true;
}

function ignResult(features, input) {
  const { grade, better } = require('./europe');
  let best;
  for (const item of features.slice(0, 5)) {
    const coords = item?.geometry?.coordinates;
    const p = item?.properties;
    if (!Array.isArray(coords) || !p) continue;
    const [lng, lat] = coords;
    if (!located({ lat, lng }) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    if (input.zip && p.postcode && String(p.postcode) !== input.zip) continue;
    if (!['housenumber', 'street', 'municipality', 'city', 'locality'].includes(p.type)) continue;
    const number = p.type === 'housenumber' ? p.housenumber || input.address.match(/^\s*\d+/)?.[0] : null;
    let precision = grade(input, number, p.street || (p.type === 'street' ? p.name : null), p.city);
    if (!precision) continue;
    if (p.type === 'street' && !p.street && !p.name) precision = 'street';
    if (p.type === 'housenumber' && precision === 'housenumber' && p.score < 0.6) precision = 'street';
    best = better(best, { lat, lng, precision, geoSource: 'ign', geoDate: now() });
  }
  return best || unknown('Adresse introuvable. Vérifiez la saisie ou placez le repère.');
}

async function locate(input, fetcher, service) {
  if (input.country !== 'FR') {
    if (!service || !fetcher) return unknown('Aucun service pour ce pays. Placez le repère manuellement.');
    try {
      return (
        (await require('./europe').locate(input, service, fetcher)) ||
        unknown('Adresse introuvable. Vérifiez le repère.')
      );
    } catch {
      return unknown('Service d’adresses indisponible. Réessayez ultérieurement.');
    }
  }
  if (!fetcher) return unknown('Géocodage désactivé. Placez le repère manuellement.');
  const q = [input.address, input.zip, input.city].filter(Boolean).join(' ');
  const params = new URLSearchParams({ q, index: 'address', limit: '5' });
  try {
    const res = await fetcher('https://data.geopf.fr/geocodage/search?' + params, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const { features } = await res.json();
      if (Array.isArray(features)) return ignResult(features, input);
    }
  } catch {
    // Ne jamais recopier dans le journal une erreur réseau pouvant reprendre l’adresse.
  }
  return unknown('Service d’adresses indisponible. Réessayez ultérieurement.');
}

async function recalculate({ database, signedIn, security, fetcher, services }, req, res) {
  const before = signedIn(req);
  ensure(before.role === 'admin', 403, 'Accès réservé au responsable.');
  ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
  const { ids } = await readJson(req, 2048);
  ensure(
    Array.isArray(ids) && ids.length && ids.length <= 5 && new Set(ids).size === ids.length,
    400,
    'Choisissez de un à cinq sites distincts.',
  );
  const current = () => {
    const actor = signedIn(req);
    ensure(actor.id === before.id && actor.role === 'admin', 403, 'Session modifiée.');
    return actor;
  };
  current();
  const sites = ids.map(identifier).map((id) => database.get('clients', id));
  const positions = await Promise.all(
    sites.map((site) => {
      if (!site || site.archivedOn || manual(site)) return null;
      return locate(address(site), fetcher, services().search);
    }),
  );
  const items = database.atomic(() => {
    const actor = current();
    return ids.map((id, i) => {
      const site = database.get('clients', id);
      if (!site || site.archivedOn) return { id, precision: 'unknown', error: 'Site indisponible.' };
      if (site.version !== sites[i]?.version)
        return { id, precision: site.precision || 'unknown', error: 'Site modifié. Relancez le calcul.' };
      const position = positions[i];
      if (!position) return { id, precision: 'manual' };
      if (position.error && located(site)) return { id, precision: site.precision, error: position.error };
      replace(site, position);
      database.update('clients', id, site);
      security.log(actor, 'geocodage', 'clients', id);
      return { id, precision: position.precision, error: position.error };
    });
  });
  json(res, { items });
}

module.exports = { migrate, address, replace, validate, locate, recalculate };
