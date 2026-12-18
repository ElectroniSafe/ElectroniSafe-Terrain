// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkLinks } = require('../scripts/liens');

test('les liens internes des guides, modèles GitHub et images du dépôt sont valides', () => {
  const { documents, links, errors } = checkLinks();
  assert.ok(documents > 0 && links > 0);
  assert.deepEqual(errors, []);
});

test('liens relatifs, ancres, renvois et images dans un dossier temporaire sans Git', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'terrain-liens-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(name, ...lines) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.join('\n'));
  }
  write(
    'README.md',
    '# Bienvenue',
    '[Guide](docs/D%C3%A9part.md#les-%C3%A9tapes)',
    '[Contribution](.github/ISSUE_TEMPLATE/aide.md "Modèle")',
    '[Aller au titre](#bienvenue)',
    '![Aperçu](<docs/images/un exemple (2).png>)',
    '[Référence][R] et [r][]',
    '[r]: docs/Départ.md#les-étapes-1',
    '[![Badge](https://example.org/badge.png)](https://example.org/)',
    '[Courriel](mailto:test@example.org)',
    'Exemple `[lien](absent.md)`',
    '~~~md',
    '[exemple](absent.md)',
    '~~~',
    '```',
    '![exemple](absent.png)',
    '```',
    '<!-- [commentaire](absent.md) -->',
  );
  write(
    'docs/Départ.md',
    '## Les étapes',
    '[Accueil](../README.md#bienvenue)',
    '## Les étapes',
    '<img src="images/un%20exemple%20(2).png" alt="Essai">',
    '[Modèles](/.github/ISSUE_TEMPLATE/)',
  );
  write('docs/images/un exemple (2).png', '');
  write('.github/ISSUE_TEMPLATE/aide.md', '[Guide](../../docs/Départ.md)');
  for (const dir of ['.git', 'data', 'node_modules']) write(dir + '/README.md', '[Ignoré](absent.md)');
  assert.deepEqual(checkLinks(root), { documents: 3, links: 9, errors: [] });
  write(
    '.github/ISSUE_TEMPLATE/aide.md',
    '[Casse incorrecte](../../readme.md)',
    '![Aperçu absent](../../docs/images/erreur.png)',
    '[Section manquante](../../README.md#oubli)',
    '[Renvoi][non défini]',
    '[a]: ../../docs/absent.md',
    '[Hors du dépôt](../../../README.md)',
  );
  const { errors } = checkLinks(root);
  assert.equal(errors.length, 6);
  for (const name of ['readme.md', 'erreur.png', '#oubli', 'non défini', 'absent.md', '../../../README.md'])
    assert.ok(errors.some((e) => e.startsWith('.github/ISSUE_TEMPLATE/aide.md') && e.includes(name)));
});
