// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const z = require('../public/vendor/scanner');
const { cleanSerial, readLabel } = require('../public/mobile');

function qr(text) {
  const matrix = new z.QRCodeWriter().encode(text, z.BarcodeFormat.QR_CODE, 240, 240, null);
  const pixels = Uint8ClampedArray.from({ length: 240 * 240 }, (_, i) =>
    matrix.get(i % 240, Math.floor(i / 240)) ? 0 : 255,
  );
  return new z.RGBLuminanceSource(pixels, 240, 240);
}

test('QR en direct et sur photo, contraste normal ou inversé, sans tronquer la série', () => {
  const label = qr('000A10B2');
  const expected = { code: '000A10B2', format: 'QR_CODE' };
  assert.deepEqual(readLabel(z, label, true), expected);
  assert.deepEqual(readLabel(z, new z.InvertedLuminanceSource(label), true), expected);
  assert.deepEqual(readLabel(z, label), expected);
  assert.equal(readLabel(z, qr('S/N: 000A10B2-00670')).code, '000A10B2-00670');
  assert.equal(readLabel(z, qr('https://example.org/app?id=00A12233')).code, '');
});

test('extraction explicite de l’ID et de la série, sans déduire une référence du contenu inconnu', () => {
  for (const [source, expected] of [
    ['0010FF03', '0010FF03'],
    ['Device ID: 00C0DE42', '00C0DE42'],
    ['ID=00acef80', '00acef80'],
    ['AJAX ID: 00C0DE42', '00C0DE42'],
    ['Serial Number: A7_012/3.4', 'A7_012/3.4'],
    [' S/N: 0001786 ', '0001786'],
    ['SN1234-78', 'SN1234-78'],
    ['0'.repeat(180), '0'.repeat(180)],
  ])
    assert.equal(cleanSerial(source), expected);
  for (const source of [
    'WIFI:S:test;P:exemple;;',
    'SN: https://example.org/id',
    'javascript:void(0)',
    'www.example.org',
    'example.org/app',
    'ID: 00000014;token=abc',
    'SN: 00B2\nSN: 0082',
    '{"id":"00B2"}',
    '0000\u202e7A8B',
    '0'.repeat(181),
    null,
  ])
    assert.equal(cleanSerial(source), '');
});
