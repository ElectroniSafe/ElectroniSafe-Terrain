// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { files, sourceArchive } = require('../lib/source');
test('archive AGPL : chaque source déclarée existe et figure une seule fois dans le téléchargement', () => {
  const root = path.resolve(__dirname, '..');
  assert.equal(new Set(files).size, files.length);
  for (const name of files) {
    const file = path.resolve(root, name);
    assert.ok(file.startsWith(root + path.sep), name);
    assert.ok(fs.existsSync(file), `Source absente : ${name}`);
    assert.ok(fs.lstatSync(file).isFile(), name);
    assert.equal(fs.realpathSync(file), file);
    assert.ok(Buffer.byteLength('terrain/' + name) < 100, name);
  }
  const tar = gunzipSync(sourceArchive()),
    names = [];
  for (let pos = 0; tar[pos];) {
    const file = tar.toString('utf8', pos, pos + 100).split('\0')[0];
    const length = parseInt(tar.toString('ascii', pos + 124, pos + 136), 8);
    assert.ok(Number.isInteger(length) && length >= 0);
    names.push(file);
    pos += 512 + Math.ceil(length / 512) * 512;
  }
  assert.deepEqual(
    names,
    files.map((name) => 'terrain/' + name),
  );
});

test('chaque source maison porte son identifiant de licence, les ressources tierces conservent leurs notices', () => {
  const root = path.resolve(__dirname, '..');
  for (const file of files) {
    if (
      !/\.(js|css|html|cmd|yml)$/.test(file) ||
      file.startsWith('public/vendor/') ||
      file === 'public/icons.js'
    )
      continue;
    const header = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/).slice(0, 2).join('\n');
    assert.match(header, /SPDX-License-Identifier: AGPL-3\.0-only/, file);
  }
  const pkg = require('../package.json');
  const lock = require('../package-lock.json');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(pkg.license, 'AGPL-3.0-only');
});
test('L’archive couvre les modules, les scripts, les écrans et leurs tests sans inclure les données locales', () => {
  const root = path.resolve(__dirname, '..');
  for (const dir of ['public', 'lib', 'test', 'scripts']) {
    for (const file of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (file.isFile() && /\.(js|css|html)$/.test(file.name))
        assert.ok(files.includes(dir + '/' + file.name), file.name);
    }
  }
  assert.equal(
    files.some((name) => /^(\.outils|data|node_modules)\//.test(name)),
    false,
  );
});
