// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { checkLock, checkNotices } = require('../scripts/licences');

const fixture = (license) => ({
  lockfileVersion: 3,
  packages: {
    '': { license: 'AGPL-3.0-only', devDependencies: { outil: '1.0.0' } },
    'node_modules/outil': { license: 'MIT', dev: true },
    'node_modules/outil/node_modules/partage': { license, optional: true },
  },
});

test('la licence du projet est distincte des licences des modules tiers', () => {
  assert.equal(checkLock(fixture('MIT AND (ISC OR Apache-2.0)')), 2);
  assert.equal(checkLock(fixture('BSD-2-Clause OR BSD-3-Clause')), 2);
  const lock = fixture('ISC');
  lock.packages['node_modules/nodemailer'] = { license: 'MIT-0' };
  assert.equal(checkLock(lock), 3);
  assert.throws(() => checkLock(fixture('MIT-0')), /partage/);
});

test('refus des licences GPL ou AGPL, même en option, en développement ou sous forme composée', () => {
  for (const license of [
    'GPL-2.0',
    'GPL-3.0-or-later',
    'AGPL-3.0-only',
    'MIT OR GPL-3.0',
    '(AGPL-1.0 AND MIT)',
    'GPL-2.0-only WITH Classpath-exception-2.0',
  ]) {
    assert.throws(() => checkLock(fixture(license)), /partage/);
  }
  const lock = fixture('BSD-3-Clause');
  lock.packages['node_modules/outil'].license = 'AGPL-3.0';
  assert.throws(() => checkLock(lock), /outil/);
});

test('un verrouillage incomplet ou des licences indéterminées empêchent la validation', () => {
  for (const license of [
    undefined,
    null,
    '',
    'SEE LICENSE IN fichier',
    'UNLICENSED',
    {},
    'MIT OR',
    '(MIT',
    'MIT ISC',
  ]) {
    assert.throws(() => checkLock(fixture(license)), /partage/);
  }
  const lock = fixture('ISC');
  delete lock.packages['node_modules/outil'];
  assert.throws(() => checkLock(lock), /absente du verrouillage/);
  assert.throws(() => checkLock({}), /incomplet/);
});

test('contrôle du verrouillage réel et des notices des bibliothèques embarquées', () => {
  const lock = require('../package-lock.json');
  assert.equal(checkLock(lock), Object.keys(lock.packages).length - 1);
  assert.equal(checkNotices(path.join(__dirname, '..')), 3);
});
