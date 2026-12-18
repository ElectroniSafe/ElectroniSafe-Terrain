'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { gzipSync } = require('node:zlib');

// Liste fermée. Ne jamais parcourir le dépôt à la recherche des fichiers à publier.
// Pour une variante du logiciel, ajouter ici les sources correspondantes.
const files = [
  '.npmrc',
  'Installer.cmd',
  'LICENCE-PRO.md',
  'lib/droits.js',
  'lib/communes.tsv',
  'lib/geographie.js',
  'lib/cache-trajets.js',
  'lib/europe.js',
  'lib/tuiles.js',
  'test/tuiles.test.js',
  'test/cartographie.test.js',
  'lib/positions.js',
  'public/positions.js',
  'test/positions.test.js',
  'test/positions-ui.test.js',
  'test/source.test.js',
  'lib/optimisation.js',
  'lib/routes.js',
  'public/carte.css',
  'public/carte.js',
  'public/tournees.css',
  'public/tournees.js',
  'test/carte.test.js',
  'test/optimisation.test.js',
  'test/attente-ui.test.js',
  'test/tournees.test.js',
  'test/geographie.test.js',
  'TOURNEES.md',
  'lib/perimetre.js',
  'lib/tournee.js',
  'test/droits-tournee.test.js',
  'test/droits-rapports.test.js',
  'test/droits-interface.test.js',
  'public/droits.js',
  'public/droits.css',
  'test/droits.test.js',
  'lib/licence.js',
  'lib/envoi-auto.js',
  'public/licence.js',
  'public/licence.css',
  'test/licence.test.js',
  'test/envoi-auto.test.js',
  'lib/conservation.js',
  'public/conservation.js',
  'public/conservation.css',
  'test/conservation.test.js',
  'test/rapport-efface.test.js',
  'MATERIEL.md',
  'lib/materiel.js',
  'public/materiel.js',
  'public/consommation.js',
  'public/materiel.css',
  'public/catalogue.js',
  'public/catalogue.css',
  'public/remplacements.js',
  'public/remplacements.css',
  'test/materiel.test.js',
  'test/remplacements.test.js',
  'test/qr.test.js',
  'MOBILE.md',
  'ESSAI-TELEPHONE.md',
  'SECURITE.md',
  'TEMPS.md',
  'RAPPORTS.md',
  'LICENSE-Scanner.txt',
  'package-lock.json',
  'lib/coffre.js',
  'lib/rapports.js',
  'lib/securite.js',
  'lib/sites.js',
  'lib/temps.js',
  'lib/transfert.js',
  'test/evolution.test.js',
  'test/temps.test.js',
  'test/securite.test.js',
  'test/mobile.test.js',
  'public/mobile.js',
  'public/mobile.css',
  'public/sw.js',
  'public/manifest.webmanifest',
  'public/scanner.js',
  'public/terrain192.png',
  'public/terrain512.png',
  'public/rapports.css',
  'public/rapports.js',
  'public/temps.css',
  'public/temps.js',
  'public/securite.css',
  'public/securite.js',
  'public/sites.js',
  'public/sites.css',
  '.gitattributes',
  '.gitignore',
  'apercu.png',
  'LICENSE',
  'LICENSE-Lucide.txt',
  'LICENSE-Manrope.txt',
  'README.md',
  'CARTE.md',
  'DONNEES.md',
  'package.json',
  'server.js',
  'seed.js',
  'Demo.cmd',
  'Demarrer.cmd',
  'donnees.js',
  'lib/auth.js',
  'lib/business.js',
  'lib/http.js',
  'lib/photos.js',
  'lib/source.js',
  'lib/store.js',
  'lib/validation.js',
  'test/server.test.js',
  'public/index.html',
  'public/style.css',
  'public/logo.png',
  'public/manrope.woff2',
  'public/icons.js',
  'public/app.js',
  'public/mission.js',
  'public/forms.js',
  'public/savoie.svg',
];
const root = path.resolve(__dirname, '..');

function sourceFile(name) {
  // Ne jamais recopier la configuration npm locale, qui peut contenir un jeton.
  if (name === '.npmrc') return Buffer.from('ignore-scripts=true\n');
  const full = path.join(root, name);
  if (!fs.existsSync(full)) return null;
  if (fs.realpathSync(full) !== full || !fs.lstatSync(full).isFile()) {
    throw new Error('Fichier source indirect.');
  }
  return fs.readFileSync(full);
}

function license() {
  const data = sourceFile('LICENSE');
  if (!data) throw new Error('Licence introuvable.');
  return data;
}

// ustar, fichiers ordinaires uniquement. Propriétaires et dates fixes pour ne pas
// révéler l’environnement machine. Les noms de la liste sont courts et ASCII.
function header(name, size) {
  const block = Buffer.alloc(512);
  const octal = (value, n) => value.toString(8).padStart(n, '0');
  block.write('terrain/' + name);
  block.write('0000644\0' + '0000000\0' + '0000000\0', 100);
  block.write(octal(size, 11) + '\0' + octal(0, 11) + '\0', 124);
  block.write('        0', 148);
  block.write('ustar\0' + '00', 257);
  const sum = block.reduce((a, b) => a + b, 0);
  block.write(octal(sum, 6) + '\0 ', 148);
  return block;
}

function sourceArchive() {
  const chunks = [];
  for (const name of files) {
    const data = sourceFile(name);
    if (!data) continue;
    chunks.push(header(name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}

module.exports = { sourceArchive, license, files: Object.freeze(files) };
