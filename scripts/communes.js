// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

// API Découpage administratif, Licence Ouverte. Extraction du 18 décembre 2026.
// SHA-256 du JSON reçu : f5878047e437a9eb29c3fcc51710d555ed814f80a44a350a8e31adcb6ed6a5b1
const source = 'https://geo.api.gouv.fr/communes?fields=nom,codesPostaux,centre';
const date = '2026-12-18';
const expected = '331e1d0998e94a4f4846827937f06fb90be5ba75a261c92c3d482d88221500cc';
const reference = path.resolve(__dirname, '../lib/communes.tsv');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const usage =
  'Usage : node scripts/communes.js --check | (--from communes.json | --download) [--output candidat.tsv]';

function table(rows) {
  if (!Array.isArray(rows) || !rows.length) throw Error('Liste de communes vide ou invalide.');
  const lines = rows.map((row, index) => {
    const { nom, codesPostaux, centre } = row || {};
    const point = centre?.coordinates;
    if (
      typeof nom !== 'string' ||
      !nom.trim() ||
      /[\t\r\n]/.test(nom) ||
      !Array.isArray(codesPostaux) ||
      !codesPostaux.every((code) => typeof code === 'string' && /^\d{5}$/.test(code)) ||
      !Array.isArray(point) ||
      !Number.isFinite(point[0]) ||
      Math.abs(point[0]) > 180 ||
      !Number.isFinite(point[1]) ||
      Math.abs(point[1]) > 90
    )
      throw Error('Commune invalide à la ligne ' + (index + 1) + '.');
    const [lng, lat] = point;
    return [nom, codesPostaux.join(','), lat, lng].join('\t');
  });
  // Tri ordinal indépendant de la locale de la machine, lignes LF et dernière ligne terminée.
  return lines.sort().join('\n') + '\n';
}

function verify(bytes) {
  const digest = hash(bytes);
  if (digest !== expected)
    throw Error(
      'Empreinte différente de la référence du ' +
        date +
        ' (SHA-256 ' +
        digest +
        '). Utilisez --output pour examiner un nouveau fichier.',
    );
  return digest;
}

async function run(args, request = fetch) {
  if (!args.length || (args.length === 1 && args[0] === '--check')) {
    const bytes = fs.readFileSync(reference);
    return 'Référence du ' + date + ' vérifiée hors ligne (SHA-256 ' + verify(bytes) + ').';
  }
  const [mode, ...rest] = args;
  const file = mode === '--from' ? rest.shift() : null;
  if (
    (mode !== '--download' && !file) ||
    (rest.length && (rest.length !== 2 || rest[0] !== '--output' || !rest[1]))
  )
    throw Error(usage);
  let raw;
  if (mode === '--download') {
    const response = await request(source, { redirect: 'error', signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error('Téléchargement impossible (HTTP ' + response.status + ').');
    raw = Buffer.from(await response.arrayBuffer());
  } else raw = fs.readFileSync(file);
  const rows = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
  const data = table(rows);
  // Une extraction plus récente doit être relue avant de modifier la version distribuée.
  if (rest.length) fs.writeFileSync(rest[1], data, { flag: 'wx' });
  else {
    verify(data);
    fs.writeFileSync(reference, data);
  }
  return rows.length + ' communes. SHA-256 du TSV ' + hash(data) + '. SHA-256 du JSON ' + hash(raw) + '.';
}

if (require.main === module)
  run(process.argv.slice(2))
    .then(console.log)
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
module.exports = { table, run };
