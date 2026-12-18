// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const accepted = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSD-3-Clause-Clear',
  'BSD-4-Clause',
]);

// Une branche interdite ou inconnue bloque toute l’expression, même avec OR.
// MIT-0 est la licence de la dépendance préexistante nodemailer.
function permitted(expression, modulePath) {
  if (typeof expression !== 'string') return false;
  let depth = 0,
    expectLicense = true;
  for (const token of expression.match(/[()]|[^\s()]+/g) || []) {
    if (expectLicense) {
      if (token === '(') depth++;
      else if (accepted.has(token) || (modulePath === 'node_modules/nodemailer' && token === 'MIT-0'))
        expectLicense = false;
      else return false;
    } else if (token === ')') {
      if (--depth < 0) return false;
    } else if (token === 'AND' || token === 'OR') expectLicense = true;
    else return false;
  }
  return !expectLicense && depth === 0;
}

function checkLock(lock) {
  const packages = lock?.packages;
  if (![2, 3].includes(lock?.lockfileVersion) || !packages?.[''] || Array.isArray(packages))
    throw Error('Fichier package-lock.json absent ou incomplet.');
  const project = packages[''];
  const required = new Set(
    ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((key) =>
      Object.keys(project[key] || {}),
    ),
  );
  for (const name of required) {
    if (!Object.hasOwn(packages, 'node_modules/' + name))
      throw Error(`Dépendance absente du verrouillage — ${name}`);
  }
  const modules = Object.entries(packages).filter(([key]) => key !== '');
  if (!modules.length) throw Error('Aucune dépendance à vérifier.');
  const rejected = modules.filter(([key, item]) => !permitted(item?.license, key));
  if (rejected.length)
    throw Error('Licence interdite, absente ou à vérifier — ' + rejected.map(([key]) => key).join(', '));
  return modules.length;
}

const notices = [
  ['public/vendor/scanner.js', 'public/vendor/LICENSE-Scanner.txt', [/Apache License\s+Version 2\.0/i]],
  ['public/icons.js', 'licenses/LICENSE-Lucide.txt', [/ISC License/i, /MIT License/i]],
  ['public/manrope.woff2', 'licenses/LICENSE-Manrope.txt', [/SIL Open Font License,? Version 1\.1/i]],
];

function checkNotices(root) {
  for (const [asset, file, expected] of notices) {
    if (!fs.statSync(path.join(root, asset)).isFile()) throw Error(`Ressource invalide — ${asset}`);
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    if (
      !expected.every((pattern) => pattern.test(text)) ||
      /\b(?:A?GPL)(?:v?\d|\b)|GNU\s+(?:Affero\s+)?General Public License/i.test(text)
    )
      throw Error(`Licence tierce inattendue — ${file}`);
  }
  return notices.length;
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const count = checkLock(JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')));
  const assets = checkNotices(root);
  console.log(`${count} paquets du verrouillage et ${assets} notices tierces vérifiés.`);
}
module.exports = { checkLock, checkNotices };
