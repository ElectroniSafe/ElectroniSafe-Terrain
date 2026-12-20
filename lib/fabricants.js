// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { json, readJson } = require('./http');
const { ensure, object, identifier, number, text, choice } = require('./validation');
const { mutate } = require('./business');
const video = require('./lecture-video');
const brands = ['Ajax', 'Hikvision', 'Dahua'];
const maxRows = 500;
const timeout = 10 * 60 * 1000;
const stale = 'Le site, le parc ou les relevés ont changé. Recommencez la vérification.';
const unavailable = 'Relevé Ajax indisponible. Vérifiez les accès entreprise et le rattachement du site.';
const normalize = (value) => value.trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase();

// Un seul état par appareil, jamais de réponse brute, de relevés antérieurs ou de jetons.
const schema = `CREATE TABLE IF NOT EXISTS manufacturer_readings(
 equipmentId TEXT PRIMARY KEY REFERENCES equipment(id) ON DELETE CASCADE,
 data TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS forget_manufacturer_reading AFTER UPDATE OF data ON equipment
WHEN json_extract(NEW.data,'$.retiredOn') IS NOT NULL OR json_extract(NEW.data,'$.archivedOn') IS NOT NULL
 OR NEW.clientId IS NOT OLD.clientId
 OR json_extract(NEW.data,'$.serial') IS NOT json_extract(OLD.data,'$.serial')
 OR json_extract(NEW.data,'$.brand') IS NOT json_extract(OLD.data,'$.brand')
BEGIN
 DELETE FROM manufacturer_readings WHERE equipmentId=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS forget_site_readings AFTER UPDATE OF data ON clients
WHEN json_extract(NEW.data,'$.archivedOn') IS NOT NULL
BEGIN
 DELETE FROM manufacturer_readings WHERE equipmentId IN (SELECT id FROM equipment WHERE clientId=NEW.id);
END;`;

function clean(s, label, max, required = false) {
  const value = text(s, label, max, required);
  ensure(!/[\p{Cc}\p{Cf}]/u.test(value), 400, label + ' invalide.');
  return value;
}
function validate(raw, brand) {
  ensure(
    Array.isArray(raw) && raw.length > 0 && raw.length <= maxRows,
    400,
    'Sélectionnez entre 1 et 500 appareils pour un seul site.',
  );
  const seen = new Set();
  return raw.map((input, i) => {
    const row = object(input);
    const serial = clean(row.serial, `N° de série de la ligne ${i + 1}`, 180, true);
    const key = normalize(serial);
    ensure(!seen.has(key), 400, `N° de série en double à la ligne ${i + 1}.`);
    ensure(!['-', '–', '—', 'N/A'].includes(key), 400, `N° de série manquant à la ligne ${i + 1}.`);
    seen.add(key);
    const model = clean(row.model, 'Modèle', 180);
    const name = clean(row.name, 'Nom', 180) || model || brand;
    const location = clean(row.location, 'Emplacement', 350);
    const battery = row.battery == null ? null : number(row.battery, 0, 100, 'Charge', false);
    const online = row.online == null ? null : choice(row.online, [true, false], 'Connexion');
    const fault = clean(row.fault, 'Anomalies', 500);
    return { serial, model, name, location, battery, online, fault };
  });
}

function ajaxConfig(env, clientId) {
  try {
    const {
      TERRAIN_AJAX_COMPANY_ID: company,
      TERRAIN_AJAX_API_KEY: apiKey,
      TERRAIN_AJAX_COMPANY_TOKEN: token,
      TERRAIN_AJAX_HUBS: mapping,
    } = env;
    if (!company || !token || !apiKey || !mapping) return;
    if (![token, apiKey].every((value) => typeof value === 'string' && /^[\x21-\x7e]{1,8192}$/.test(value)))
      return;
    const hubs = JSON.parse(mapping);
    if (!hubs || typeof hubs !== 'object' || Array.isArray(hubs) || !Object.hasOwn(hubs, clientId)) return;
    const hub = identifier(hubs[clientId]);
    if (Object.values(hubs).filter((h) => normalize(identifier(h)) === normalize(hub)).length !== 1) return;
    return { company: identifier(company), apiKey, token, hub };
  } catch {
    return;
  }
}
async function ajaxList({ company, apiKey, token, hub }, fetcher) {
  // API Ajax entreprise. La cible et le rattachement du site ne dépendent jamais du corps HTTP.
  const url = `https://api.ajax.systems/api/company/${company}/hubs/${hub}/devices?enrich=true`;
  try {
    const response = await fetcher(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json', 'X-Api-Key': apiKey, 'X-Company-Token': token },
    });
    ensure(
      response.ok &&
        response.status === 200 &&
        !response.redirected &&
        (!response.url || response.url === url),
      502,
      unavailable,
    );
    ensure(
      /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') || ''),
      502,
      unavailable,
    );
    ensure(Number(response.headers.get('content-length') || 0) <= 8 * 1024 * 1024, 502, unavailable);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      ensure(size <= 8 * 1024 * 1024, 502, unavailable);
      chunks.push(chunk);
    }
    const list = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    ensure(Array.isArray(list) && list.length <= maxRows, 502, unavailable);
    const data = list.map((row) => {
      ensure(
        row &&
          typeof row === 'object' &&
          (!row.model || (typeof row.model === 'object' && !Array.isArray(row.model))),
        502,
        unavailable,
      );
      const model = row.model || {};
      const faults = Array.isArray(model.malfunctions)
        ? model.malfunctions.filter((f) => typeof f === 'string')
        : [];
      if (model.tampered === true) faults.push('Autoprotection');
      if (model.signalLevel === 'NO_SIGNAL') faults.push('Absence de signal');
      if (!faults.length && model.issuesCount > 0) faults.push('Défaut à vérifier dans Ajax');
      return {
        serial: row.id,
        model: row.deviceType || '',
        name: row.deviceName || model.deviceName || '',
        battery: model.batteryChargeLevelPercentage ?? null,
        online: row.online ?? model.online ?? null,
        fault: faults.join(', ').slice(0, 500),
      };
    });
    const output = validate(data, 'Ajax');
    for (const entry of output)
      for (const value of Object.values(entry)) {
        if (typeof value === 'string')
          ensure(![apiKey, token].some((secret) => value.includes(secret)), 502, unavailable);
      }
    return output;
  } catch {
    ensure(false, 502, unavailable);
  }
}
function snapshot(s, clientId) {
  const client = s.get('clients', clientId);
  ensure(client && !client.archivedOn, 404, 'Site introuvable.');
  const readings = new Map(
    s.db
      .prepare(
        'SELECT r.equipmentId,r.data FROM manufacturer_readings r JOIN equipment e ON e.id=r.equipmentId WHERE e.clientId=?',
      )
      .all(clientId)
      .map((r) => [r.equipmentId, r.data]),
  );
  const list = s.where('SELECT * FROM equipment WHERE clientId=? ORDER BY id', clientId);
  const version = createHash('sha256')
    .update(JSON.stringify([client.version, list.map((e) => [e.id, e.version, readings.get(e.id)])]))
    .digest('hex');
  return { list, readings, version };
}
function match(brand, rows, stock) {
  const bySerial = new Map();
  for (const e of stock.list) {
    if (!e.serial) continue;
    const key = normalize(e.serial);
    bySerial.set(key, bySerial.has(key) ? null : e);
  }
  return rows.map((row, index) => {
    const existing = bySerial.get(normalize(row.serial));
    let warning = '';
    if (existing === null) warning = 'Série ambiguë';
    else if (existing?.retiredOn || existing?.archivedOn) warning = 'Appareil retiré';
    else if (
      existing?.brand &&
      normalize(existing.brand) !== normalize(brand) &&
      !(brand === 'Ajax' && normalize(existing.brand) === 'AJAX SYSTEMS')
    )
      warning = 'Autre marque';
    return {
      ...row,
      index,
      warning,
      existingId: existing?.id || '',
      existingName: existing?.name || '',
      existingModel: existing?.model || '',
    };
  });
}
function service({
  database: s,
  signedIn,
  security,
  demo = false,
  env = process.env,
  fetcher = globalThis.fetch,
  videoLaunch,
  clock = Date.now,
}) {
  const { db } = s;
  db.exec(schema);
  const plans = new Map(),
    reading = db.prepare('INSERT OR REPLACE INTO manufacturer_readings(equipmentId,data) VALUES(?,?)');
  const allowed = () => !demo && s.setting('mode') !== 'demo';
  const settings = (clientId) => allowed() && ajaxConfig(env, clientId);
  const devices = (clientId) => (allowed() ? video.targets(env, clientId) : []);
  const binding = (clientId, brand, deviceId) => {
    if (brand === 'Ajax') {
      const config = settings(clientId);
      if (config) return JSON.stringify([config.company, config.hub]);
    } else {
      const target = devices(clientId).find((x) => x.brand === brand && x.id === deviceId);
      if (target) return JSON.stringify([target.url, target.address, target.expected]);
    }
  };
  const pending = new Set();
  const logged = (req) => {
    const user = signedIn(req);
    ensure(user.role === 'admin', 403, 'Accès réservé au responsable.');
    return user;
  };
  function status(clientId) {
    const { list, readings } = snapshot(s, clientId);
    const items = list
      .filter((e) => readings.has(e.id))
      .map((e) => ({
        name: e.name,
        location: e.location,
        serial: e.serial,
        model: e.model,
        ...JSON.parse(readings.get(e.id)),
      }));
    return {
      items,
      ajaxReady: !!settings(clientId),
      videoDevices: devices(clientId).map(({ id, brand }) => ({ id, brand })),
    };
  }
  function commit(actor, body) {
    const token = identifier(body.token);
    const plan = plans.get(token);
    ensure(
      plan && plan.actor === actor.id && plan.until > clock(),
      409,
      'Aperçu expiré. Recommencez la vérification.',
    );
    const { brand, clientId, rows, source, version, at } = plan;
    if (plan.binding) ensure(binding(clientId, brand, plan.deviceId) === plan.binding, 409, stale);
    const { selected } = body;
    ensure(
      Array.isArray(selected) &&
        selected.length &&
        selected.length <= rows.length &&
        new Set(selected).size === selected.length,
      400,
      'Sélectionnez des lignes distinctes.',
    );
    const result = s.atomic(() => {
      ensure(snapshot(s, clientId).version === version, 409, stale);
      let created = 0,
        recorded = 0;
      const catalog = s
        .list('catalog')
        .filter((c) => c.library?.active !== false && normalize(c.brand || '') === normalize(brand));
      for (const i of selected) {
        const row = rows[number(i, 0, rows.length - 1, 'Ligne')];
        ensure(!row.warning, 409, 'Résolvez le conflit de série avant de recommencer.');
        let id = row.existingId;
        if (!id) {
          const { name, model, serial, location } = row;
          const ref = model && catalog.find((c) => normalize(c.model) === normalize(model));
          const kind = ref?.kind || (brand === 'Ajax' ? 'Alarme' : 'Vidéo');
          id = mutate(s, actor, 'equipment', 'POST', null, {
            clientId,
            kind,
            brand,
            name,
            model,
            serial,
            location,
            catalogId: ref?.id || '',
          }).id;
          security.log(actor, 'POST', 'equipment', id);
          created++;
        }
        const { battery, online, fault } = row;
        if (battery !== null || online !== null || fault) {
          reading.run(id, JSON.stringify({ brand, source, at, battery, online, fault }));
          recorded++;
        }
      }
      security.log(actor, 'releve-fabricant', 'clients', clientId);
      return { created, recorded };
    });
    plans.delete(token);
    return result;
  }
  return async function route(req, res, path) {
    const actor = logged(req);
    if (path.startsWith('/api/fabricants/status/')) {
      ensure(req.method === 'GET', 405, 'Méthode non autorisée.');
      return json(res, status(identifier(path.slice('/api/fabricants/status/'.length))));
    }
    const action = path.slice('/api/fabricants/'.length);
    ensure(['ajax', 'video', 'preview', 'save', 'clear'].includes(action), 404, 'Commande inconnue.');
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const body = await readJson(req, 2 * 1024 * 1024);
    const check = () => ensure(logged(req).id === actor.id, 403, 'Session modifiée.');
    check();
    for (const [key, val] of plans) if (val.until <= clock()) plans.delete(key);
    if (action === 'save') return json(res, commit(actor, body));
    const clientId = identifier(body.clientId);
    const stock = snapshot(s, clientId);
    if (action === 'clear') {
      ensure(body.confirm === true, 400, 'Confirmez l’effacement des relevés.');
      const count = s.atomic(() => {
        const n = db
          .prepare(
            'DELETE FROM manufacturer_readings WHERE equipmentId IN (SELECT id FROM equipment WHERE clientId=?)',
          )
          .run(clientId).changes;
        security.log(actor, 'effacement-releves', 'clients', clientId);
        return n;
      });
      return json(res, { count });
    }
    const live = action === 'ajax' || action === 'video';
    const brand =
      action === 'ajax'
        ? 'Ajax'
        : choice(body.brand, action === 'video' ? ['Hikvision', 'Dahua'] : brands, 'Fabricant');
    const deviceId = action === 'video' ? identifier(body.deviceId) : undefined;
    let data = body.rows,
      current;
    if (live) {
      current = binding(clientId, brand, deviceId);
      ensure(
        current,
        409,
        brand === 'Ajax'
          ? 'Accès Ajax non configuré pour ce site.'
          : 'Accès vidéo non configuré pour ce site.',
      );
      ensure(
        pending.size < 4 && !pending.has(current),
        409,
        'Lecture déjà en cours. Réessayez dans quelques instants.',
      );
      pending.add(current);
      try {
        if (action === 'ajax') data = await ajaxList(settings(clientId), fetcher);
        else {
          const target = devices(clientId).find((x) => x.brand === brand && x.id === deviceId);
          data = await video.read(target, videoLaunch);
        }
      } finally {
        pending.delete(current);
      }
      check();
      ensure(
        binding(clientId, brand, deviceId) === current && snapshot(s, clientId).version === stock.version,
        409,
        stale,
      );
    }
    const rows = match(brand, validate(data, brand), stock);
    if (live) security.log(actor, action === 'ajax' ? 'lecture-ajax' : 'lecture-video', 'clients', clientId);
    const token = randomUUID();
    if (plans.size >= 12) plans.delete(plans.keys().next().value);
    plans.set(token, {
      actor: actor.id,
      until: clock() + timeout,
      clientId,
      version: stock.version,
      rows,
      brand,
      source: action === 'video' ? 'ONVIF' : live ? 'API' : 'CSV',
      binding: current,
      deviceId,
      at: new Date(clock()).toISOString(),
    });
    setTimeout(() => plans.delete(token), timeout).unref();
    return json(res, { rows, token });
  };
}
module.exports = { service };
