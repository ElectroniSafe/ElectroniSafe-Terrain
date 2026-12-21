// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { ensure, object, choice, identifier } = require('./validation');
const { json, readJson } = require('./http');
const sites = require('./sites');
const { mutate } = require('./business');
const maxBytes = 1024 * 1024;
const norm = (value) =>
  String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim();
const fields = [
  [
    'customerName',
    'Client',
    'nom du client',
    'nom client',
    'société',
    'raison sociale',
    'entreprise',
    'client',
  ],
  ['customerId', 'Identifiant client Terrain', 'customerid', 'identifiant client terrain'],
  ['customerEmail', 'Courriel client', 'email client', 'e mail client', 'mail client'],
  ['customerPhone', 'Téléphone client', 'tel client'],
  ['customerContact', 'Contact client'],
  ['customerAddress', 'Adresse client', 'adresse de facturation'],
  ['customerCity', 'Ville client', 'ville de facturation'],
  ['customerZip', 'Code postal client', 'cp client'],
  ['name', 'Site', 'nom du site', 'nom site', 'site installation'],
  ['address', 'Adresse du site', 'adresse site', 'rue'],
  ['zip', 'Code postal du site', 'cp site', 'code postal site'],
  ['city', 'Ville du site', 'ville site', 'commune'],
  ['country', 'Pays', 'code pays'],
  ['phone', 'Téléphone du site', 'tel site', 'téléphone site'],
  ['email', 'Courriel du site', 'email site', 'e mail site', 'courriel site'],
  ['contact', 'Contact du site', 'contact site'],
  [
    'maintenanceMinutes',
    'Maintenance (minutes)',
    'maintenance',
    'maintenance min',
    'durée maintenance',
    'durée maintenance min',
  ],
  [
    'installationMinutes',
    'Installation (minutes)',
    'installation',
    'installation min',
    'durée installation',
    'durée installation min',
  ],
  ['notes', 'Notes du site', 'notes', 'commentaire'],
];
function inspect(body) {
  const mode = choice(body.mode, ['customers', 'sites'], 'Contenu');
  const columns = fields.filter(
    ([k]) => mode === 'sites' || (k.startsWith('customer') && k !== 'customerId'),
  );
  const separator = choice(body.separator || 'auto', ['auto', ',', ';', '\t'], 'Séparateur');
  const { header, rows, delimiter } = parse(body.source, separator);
  const aliases = new Map();
  for (const [key, ...names] of columns) for (const name of [key, ...names]) aliases.set(norm(name), key);
  for (const [label, key] of Object.entries({
    nom: 'name',
    adresse: 'address',
    ville: 'city',
    commune: 'city',
    'code postal': 'zip',
    cp: 'zip',
    telephone: 'phone',
    tel: 'phone',
    courriel: 'email',
    email: 'email',
    'e mail': 'email',
    mail: 'email',
    contact: 'contact',
  })) {
    aliases.set(
      label,
      mode === 'customers' || (key === 'name' && !header.some((h) => aliases.get(norm(h)) === 'customerName'))
        ? 'customer' + key[0].toUpperCase() + key.slice(1)
        : key,
    );
  }
  const used = new Set();
  const mapping = header.map((name) => {
    const key = aliases.get(norm(name));
    if (!key || used.has(key)) return '';
    used.add(key);
    return key;
  });
  const result = {
    mode,
    header,
    delimiter,
    count: rows.length,
    mapping,
    columns: columns.map(([key, label]) => ({ key, label })),
    sample: rows[0].cells.map((cell) => cell.slice(0, 90)),
  };
  return { result, rows };
}
function parse(source, separator) {
  ensure(
    typeof source === 'string' && Buffer.byteLength(source, 'utf8') <= maxBytes,
    413,
    'Limitez le tableau à 1 Mio.',
  );
  ensure(
    !/[\u0000\ufffd]/.test(source),
    400,
    'Fichier illisible. Utilisez un CSV UTF-8 ou collez le tableau.',
  );
  const input = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '');
  let delimiter = separator;
  if (separator === 'auto') {
    const counts = new Map([
      ['\t', 0],
      [';', 0],
      [',', 0],
    ]);
    let quoted = false;
    for (const c of input) {
      if (c === '"') quoted = !quoted;
      if (!quoted && c === '\n') break;
      if (!quoted && counts.has(c)) counts.set(c, counts.get(c) + 1);
    }
    delimiter = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  }
  const output = [];
  let cells = [],
    cell = '',
    line = 1,
    start = 1,
    quoted = false,
    closed = false;
  for (let i = 0; i <= input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        ensure(c !== undefined, 400, 'Guillemet non refermé à partir de la ligne ' + start + '.');
        cell += c;
        if (c === '\n') line++;
      }
      continue;
    }
    if (c === delimiter || c === '\n' || c === undefined) {
      ensure(cells.length < 48, 400, 'Limitez le tableau à 48 colonnes.');
      cells.push(cell.trim());
      cell = '';
      closed = false;
      if (c !== delimiter) {
        if (cells.some(Boolean)) output.push({ line: start, cells });
        ensure(output.length <= 501, 400, 'Limitez chaque import à 500 lignes de données.');
        cells = [];
        start = ++line;
      }
    } else if (c === '"' && !cell && !closed) quoted = true;
    else {
      if (closed && c === ' ') continue;
      ensure(c !== '"' && !closed, 400, 'Vérifiez les guillemets à la ligne ' + line + '.');
      cell += c;
    }
  }
  ensure(output.length >= 2, 400, 'Ajoutez une ligne d’en-têtes suivie des données à importer.');
  const header = output.shift().cells;
  ensure(
    header.every((h) => h.length <= 120),
    400,
    'Limitez les titres de colonnes à 120 caractères.',
  );
  return { header, rows: output, delimiter };
}
function fingerprint(s) {
  const hash = createHash('sha256');
  for (const table of ['customers', 'clients'])
    hash.update(JSON.stringify(s.db.prepare('SELECT id,version FROM ' + table + ' ORDER BY id').all()));
  return hash.digest('hex');
}
function build(s, actor, b) {
  const { result, rows } = inspect(b);
  const mapping = b.mapping;
  const keys = new Set(result.columns.map((c) => c.key));
  ensure(
    Array.isArray(mapping) &&
      mapping.length === result.header.length &&
      mapping.every((k) => k === '' || keys.has(k)),
    400,
    'Attribution de colonnes invalide.',
  );
  const mapped = mapping.filter(Boolean);
  ensure(mapped.length === new Set(mapped).size, 400, 'Choisissez chaque champ une seule fois.');
  const withSites = result.mode === 'sites';
  ensure(
    mapped.includes('customerName') &&
      (!withSites || (mapped.includes('address') && mapped.includes('city'))),
    400,
    'Associez le nom du client et, pour les sites, l’adresse et la ville.',
  );
  const addressKey = (site) => [site.country || 'FR', site.city, site.address].map(norm).join('|');
  const names = new Map(),
    places = new Set(),
    existing = new Set();
  const additions = [],
    lines = [];
  const add = (entry) => {
    const key = norm(entry.account.name);
    if (!names.has(key)) names.set(key, []);
    names.get(key).push(entry);
  };
  for (const customer of s.list('customers'))
    if (!customer.archivedOn) add({ account: customer, id: customer.id });
  for (const c of s.list('clients')) if (!c.archivedOn) places.add(addressKey(c));
  const stats = { customers: 0, sites: 0, linked: 0, duplicates: 0, invalid: 0 };
  for (const { line, cells } of rows) {
    const row = { line };
    lines.push(row);
    const fields = Object.fromEntries(mapping.flatMap((k, i) => (k && cells[i] ? [[k, cells[i]]] : [])));
    row.customer = fields.customerName?.slice(0, 180) || '';
    row.site = (fields.name || row.customer).slice(0, 180);
    row.address = [fields.address, fields.zip, fields.city].filter(Boolean).join(' ').slice(0, 500);
    try {
      ensure(cells.length === mapping.length, 400, 'Nombre de colonnes différent de l’en-tête.');
      for (const [k, value] of Object.entries(fields)) {
        const tel = ['phone', 'customerPhone'].includes(k) && /^\+[\d ().-]+$/.test(value);
        ensure(
          tel || !/(^|\n)\s*[=+@]/.test(value),
          400,
          'Retirez les formules ou valeurs commençant par =, + ou @.',
        );
      }
      const customer = sites.account({
        name: fields.customerName,
        email: fields.customerEmail,
        phone: fields.customerPhone,
        contact: fields.customerContact,
        address: fields.customerAddress,
        zip: fields.customerZip,
        city: fields.customerCity,
      });
      const key = norm(customer.name);
      ensure(key, 400, 'Nom du client manquant.');
      const candidates = names.get(key) || [];
      let parent;
      if (fields.customerId) {
        parent = candidates.find((c) => c.id === fields.customerId);
        ensure(parent, 400, 'Identifiant client Terrain inconnu ou nom incompatible.');
      } else {
        ensure(candidates.length <= 1, 400, 'Homonymes. Précisez l’identifiant client Terrain.');
        parent = candidates[0];
      }
      if (parent) {
        for (const [k, value] of Object.entries(customer)) {
          if (k === 'name' || !value) continue;
          const old = parent.account[k];
          const normalize = (x) =>
            k === 'email' ? x.toLowerCase() : k === 'phone' ? x.replace(/[ .()-]/g, '') : norm(x);
          ensure(
            !old || normalize(old) === normalize(value),
            400,
            'Même nom avec des coordonnées client différentes. Vérifiez la fiche.',
          );
          if (!parent.id && !old)
            ensure(false, 400, 'Complétez les coordonnées du client dès sa première ligne.');
        }
        if (!withSites) {
          row.status = 'duplicate';
          row.note = 'Client déjà présent.';
          stats.duplicates++;
          continue;
        }
      }
      let site;
      if (withSites) {
        const { name, address, city, zip, country, phone, email, contact, notes } = fields;
        site = { name: name || customer.name, address, city, zip, country, phone, email, contact, notes };
        for (const k of ['maintenanceMinutes', 'installationMinutes'])
          if (fields[k]) {
            ensure(/^\d+$/.test(fields[k]), 400, 'Les durées doivent être des minutes entières.');
            site[k] = Number(fields[k]);
          }
        sites.draft(s, site, null, actor);
        ensure(norm(site.address) && norm(site.city), 400, 'Adresse ou ville manquante.');
        const place = addressKey(site);
        if (places.has(place)) {
          row.status = 'duplicate';
          row.note = 'Adresse déjà présente dans cette ville.';
          stats.duplicates++;
          continue;
        }
        places.add(place);
        stats.sites++;
      }
      if (!parent) {
        parent = { account: customer };
        add(parent);
        stats.customers++;
        row.note = withSites ? 'Nouveau client et site' : 'Nouveau client';
      } else if (parent.id) {
        existing.add(parent.id);
        row.note = 'Nouveau site sur client existant · ' + parent.account.name;
      } else row.note = 'Site supplémentaire sur le nouveau client';
      row.status = parent.id ? 'linked' : 'new';
      additions.push({ parent, site });
    } catch (e) {
      if (!e.status) throw e;
      row.status = 'invalid';
      row.note = e.message;
      stats.invalid++;
    }
  }
  stats.linked = existing.size;
  return { additions, lines, stats };
}
function service({ database: s, signedIn, security, clock = Date.now }) {
  const previews = new Map();
  function discard(id) {
    const p = previews.get(id);
    if (p) clearTimeout(p.timer);
    previews.delete(id);
  }
  const admin = (req) => {
    const actor = signedIn(req);
    ensure(actor?.role === 'admin', 403, 'Import réservé au responsable.');
    return actor;
  };
  function preview(actor, b) {
    const { additions, lines, stats } = build(s, actor, b);
    const batch = s.suite
      ? createHash('sha256')
          .update(JSON.stringify([b.mode, b.source.replace(/\r\n/g, '\n').trim(), b.mapping]))
          .digest('hex')
      : '';
    const answer = { lines, stats };
    if (batch) {
      const previous = require('./dossiers')
        .records(s, 'gouvernance')
        .list('lot')
        .find((x) => x.batch === batch);
      if (previous) return { ...answer, already: previous.date };
    }
    if (additions.length) {
      const token = randomUUID();
      const expires = clock() + 600000;
      for (const [k, p] of previews) if (p.expires <= clock()) discard(k);
      if (previews.size >= 8) discard(previews.keys().next().value);
      const timer = setTimeout(() => discard(token), 600000);
      timer.unref();
      previews.set(token, { actor: actor.id, timer, expires, hash: fingerprint(s), additions, stats, batch });
      Object.assign(answer, { token, expires });
    }
    return answer;
  }
  function apply(actor, b) {
    const token = identifier(b.token);
    const p = previews.get(token);
    ensure(
      p && p.actor === actor.id && p.expires > clock(),
      409,
      'Aperçu expiré. Vérifiez à nouveau le tableau.',
    );
    ensure(
      b.confirm === true &&
        (!p.stats.linked || b.attach === true) &&
        (!(p.stats.invalid + p.stats.duplicates) || b.skip === true),
      400,
      'Confirmez les opérations indiquées dans l’aperçu.',
    );
    s.atomic(() => {
      ensure(fingerprint(s) === p.hash, 409, 'Les fiches ont changé. Vérifiez à nouveau le tableau.');
      if (p.batch) {
        const r = require('./dossiers').records(s, 'gouvernance');
        ensure(s.suite && !r.list('lot').some((x) => x.batch === p.batch), 409, 'Lot déjà importé.');
        r.insert(
          'lot',
          { date: require('./business').today(), batch: p.batch, stats: p.stats },
          { days: 90 },
        );
      }
      const ids = new Map();
      function create(table, fields) {
        const { id } = mutate(s, actor, table, 'POST', null, fields);
        security.log(actor, 'importation', table, id);
        return id;
      }
      for (const { parent, site } of p.additions) {
        if (!parent.id && !ids.has(parent)) ids.set(parent, create('customers', parent.account));
        if (site) create('clients', { ...site, customerId: parent.id || ids.get(parent) });
      }
    });
    discard(token);
    return p.stats;
  }
  return async function route(req, res, path) {
    const initial = admin(req);
    ensure(req.method === 'POST', 405, 'Méthode non autorisée.');
    const b = object(await readJson(req, 2200000));
    const actor = admin(req);
    ensure(actor.id === initial.id, 403, 'Session modifiée.');
    if (path === '/api/importation/inspect') return json(res, inspect(b).result);
    if (path === '/api/importation/preview') return json(res, preview(actor, b));
    if (path === '/api/importation/apply') return json(res, apply(actor, b));
    ensure(false, 404, 'Commande inconnue.');
  };
}
module.exports = { service, parse };
