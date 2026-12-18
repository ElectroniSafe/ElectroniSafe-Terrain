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
