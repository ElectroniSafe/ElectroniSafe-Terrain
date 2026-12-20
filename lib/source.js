// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { gzipSync } = require('node:zlib');

// Liste fermée. Ne jamais parcourir le dépôt à la recherche des fichiers à publier.
// Pour une variante du logiciel, ajouter ici les sources correspondantes.
const files = [
  '.editorconfig',
  '.gitattributes',
  '.github/ISSUE_TEMPLATE/bug.md',
  '.github/ISSUE_TEMPLATE/idee.md',
  '.github/pull_request_template.md',
  '.github/workflows/ci.yml',
  '.gitignore',
  '.npmrc',
  '.prettierignore',
  '.prettierrc.json',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'Demarrer.cmd',
  'Demo.cmd',
  'Installer.cmd',
  'LICENSE',
  'README.md',
  'SECURITY.md',
  'docs/ABONNEMENTS.md',
  'docs/BIBLIOTHEQUE.md',
  'docs/CARTE.md',
  'docs/CONTROLES.md',
  'docs/DONNEES.md',
  'docs/EQUIPE.md',
  'docs/ESPACE.md',
  'docs/ESSAI-TELEPHONE.md',
  'docs/EXPORT.md',
  'docs/FABRICANTS.md',
  'docs/FACTURATION.md',
  'docs/GESTION.md',
  'docs/IMPORTATION.md',
  'docs/LICENCE-PRO.md',
  'docs/MARQUE.md',
  'docs/MATERIEL.md',
  'docs/MOBILE.md',
  'docs/PLANS.md',
  'docs/PUBLICATION.md',
  'docs/RAPPORTS.md',
  'docs/README.md',
  'docs/SECURITE.md',
  'docs/SMS.md',
  'docs/STOCKS.md',
  'docs/SURCONSOMMATION.md',
  'docs/TEMPS.md',
  'docs/TOURNEES.md',
  'docs/images/apercu.png',
  'docs/images/tournee.png',
  'donnees.js',
  'exemples/bibliotheque.json',
  'lib/abonnements.js',
  'lib/amplitude.js',
  'lib/auth.js',
  'lib/bibliotheque.js',
  'lib/business.js',
  'lib/cache-trajets.js',
  'lib/coffre.js',
  'lib/communes.tsv',
  'lib/conservation.js',
  'lib/controles.js',
  'lib/departs.js',
  'lib/droits.js',
  'lib/envoi-auto.js',
  'lib/equipe.js',
  'lib/espace.js',
  'lib/europe.js',
  'lib/export.js',
  'lib/fabricants.js',
  'lib/facturation.js',
  'lib/facture-pdf.js',
  'lib/geographie.js',
  'lib/gestion.js',
  'lib/hebergement.js',
  'lib/http.js',
  'lib/importation.js',
  'lib/lecture-video.js',
  'lib/licence.js',
  'lib/marque.js',
  'lib/materiel.js',
  'lib/optimisation.js',
  'lib/perimetre.js',
  'lib/periode.js',
  'lib/photos.js',
  'lib/plans.js',
  'lib/positions.js',
  'lib/rapports.js',
  'lib/recuperation.js',
  'lib/routes.js',
  'lib/securite.js',
  'lib/sites.js',
  'lib/sms.js',
  'lib/source.js',
  'lib/stocks.js',
  'lib/store.js',
  'lib/temps.js',
  'lib/tournee.js',
  'lib/transfert.js',
  'lib/tuiles.js',
  'lib/validation.js',
  'licenses/LICENSE-Lucide.txt',
  'licenses/LICENSE-Manrope.txt',
  'package-lock.json',
  'package.json',
  'public/abonnements.js',
  'public/app.js',
  'public/arrivee.js',
  'public/bibliotheque.css',
  'public/bibliotheque.js',
  'public/carte.css',
  'public/carte.js',
  'public/catalogue.css',
  'public/catalogue.js',
  'public/conservation.css',
  'public/conservation.js',
  'public/consommation.js',
  'public/controles.css',
  'public/controles.js',
  'public/dictee.js',
  'public/droits.css',
  'public/droits.js',
  'public/equipe.js',
  'public/espace.css',
  'public/espace.html',
  'public/espace.js',
  'public/export.js',
  'public/fabricants.css',
  'public/fabricants.js',
  'public/facturation.css',
  'public/facturation.js',
  'public/forms.js',
  'public/gestion.js',
  'public/icons.js',
  'public/importation.js',
  'public/index.html',
  'public/licence.css',
  'public/licence.js',
  'public/logo.png',
  'public/manifest.webmanifest',
  'public/manrope.woff2',
  'public/marque.js',
  'public/materiel.css',
  'public/materiel.js',
  'public/mission.js',
  'public/mobile.css',
  'public/mobile.js',
  'public/outils.css',
  'public/outils.js',
  'public/ouvrir-export.js',
  'public/plans.css',
  'public/plans.js',
  'public/positions.js',
  'public/rapports.css',
  'public/rapports.js',
  'public/remplacements.css',
  'public/remplacements.js',
  'public/savoie.svg',
  'public/securite.css',
  'public/securite.js',
  'public/sites.css',
  'public/sites.js',
  'public/sms.js',
  'public/stocks.css',
  'public/stocks.js',
  'public/style.css',
  'public/sw.js',
  'public/temps.css',
  'public/temps.js',
  'public/terrain192.png',
  'public/terrain512.png',
  'public/tournees.css',
  'public/tournees.js',
  'public/vendor/LICENSE-Scanner.txt',
  'public/vendor/scanner.js',
  'scripts/communes.js',
  'scripts/licences.js',
  'scripts/liens.js',
  'seed.js',
  'server.js',
  'test/abonnements.test.js',
  'test/amplitude.test.js',
  'test/arrivee.test.js',
  'test/attente-ui.test.js',
  'test/bibliotheque.test.js',
  'test/carte.test.js',
  'test/cartographie.test.js',
  'test/communes.test.js',
  'test/conservation.test.js',
  'test/controles.test.js',
  'test/departs-ui.test.js',
  'test/dictee.test.js',
  'test/droits-interface.test.js',
  'test/droits-rapports.test.js',
  'test/droits-tournee.test.js',
  'test/droits.test.js',
  'test/envoi-auto.test.js',
  'test/equipe.test.js',
  'test/espace.test.js',
  'test/evolution.test.js',
  'test/export.test.js',
  'test/fabricants.test.js',
  'test/facturation.test.js',
  'test/geographie.test.js',
  'test/gestion.test.js',
  'test/hebergement.test.js',
  'test/importation.test.js',
  'test/licence.test.js',
  'test/licences.test.js',
  'test/liens.test.js',
  'test/marque.test.js',
  'test/materiel.test.js',
  'test/mobile.test.js',
  'test/optimisation.test.js',
  'test/periode.test.js',
  'test/plans.test.js',
  'test/positions-ui.test.js',
  'test/positions.test.js',
  'test/qr.test.js',
  'test/rapport-efface.test.js',
  'test/recuperation.test.js',
  'test/remplacements.test.js',
  'test/sante.test.js',
  'test/sauvegarde-metier.test.js',
  'test/securite.test.js',
  'test/server.test.js',
  'test/sms.test.js',
  'test/source.test.js',
  'test/stocks.test.js',
  'test/surconsommation.test.js',
  'test/sync-mobile.test.js',
  'test/temps.test.js',
  'test/tournees.test.js',
  'test/tuiles.test.js',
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
