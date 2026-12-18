// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { table, run } = require('../scripts/communes');

test('la référence des communes conserve son empreinte et se vérifie hors ligne', async (t) => {
  const network = t.mock.fn(() => assert.fail('Appel réseau inattendu.'));
  assert.match(await run(['--check'], network), /vérifiée hors ligne/);
  await assert.rejects(run(['--download', '--inconnu'], network), /Usage/);
  assert.equal(network.mock.callCount(), 0);
});

test('tri reproductible des homonymes, codes postaux avec zéros et latitude avant longitude', () => {
  const sample = (nom, codesPostaux) => ({ nom, codesPostaux, centre: { coordinates: [-1.25, 45.75] } });
  assert.equal(
    table([sample('Île', []), sample('Essai', ['90000']), sample('Essai', ['01234', '01235'])]),
    'Essai\t01234,01235\t45.75\t-1.25\nEssai\t90000\t45.75\t-1.25\nÎle\t\t45.75\t-1.25\n',
  );
  assert.throws(() => table([sample('Champ\tmalformé', [])]), /invalide/);
  assert.throws(() => table([{ ...sample('Essai', []), centre: { coordinates: [0, 91] } }]), /invalide/);
});

test('une nouvelle extraction peut être examinée sans écraser la référence', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'communes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'communes.json');
  const local = path.join(root, 'local.tsv');
  const downloaded = path.join(root, 'distant.tsv');
  const input = JSON.stringify([{ nom: 'Essai', codesPostaux: ['01234'], centre: { coordinates: [0, 1] } }]);
  fs.writeFileSync(source, input);
  await assert.rejects(run(['--from', source]), /Empreinte différente/);
  await run(['--from', source, '--output', local]);
  await run(['--download', '--output', downloaded], async (url, options) => {
    assert.equal(url, 'https://geo.api.gouv.fr/communes?fields=nom,codesPostaux,centre');
    assert.equal(options.redirect, 'error');
    return new Response(input);
  });
  assert.equal(fs.readFileSync(downloaded, 'utf8'), 'Essai\t01234\t1\t0\n');
  assert.deepEqual(fs.readFileSync(local), fs.readFileSync(downloaded));
  await assert.rejects(run(['--from', source, '--output', local]), { code: 'EEXIST' });
});
