// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'public');
const scripts = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'compat.js');

// Fonctions absentes d'Edge 86 (Windows Server 2022 d'origine) : la démo ne s'ouvrait pas.
const interdits = [
  /\.at\(/,
  /Object\.hasOwn\(/,
  /\.findLast(Index)?\(/,
  /\.toSorted\(/,
  /\.toReversed\(/,
  /Array\.fromAsync/,
];

test('aucune fonction trop récente pour Edge 86 dans l’interface', () => {
  for (const f of scripts) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const re of interdits) assert.ok(!re.test(src), `${f} utilise ${re}`);
  }
});

test('compat.js est chargé juste après arrivee.js, avant les scripts différés, et mis en cache', () => {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const srcs = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(srcs.slice(0, 2), ['/arrivee.js', '/compat.js']);
  assert.doesNotMatch(html.match(/<script[^>]*src="\/compat\.js"[^>]*>/)[0], /defer|async/);
  assert.match(fs.readFileSync(path.join(dir, 'sw.js'), 'utf8'), /'\/compat\.js'/);
});

test('aucune propriété CSS inset (inconnue d’Edge 86)', () => {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) {
    assert.ok(
      !/(^|[\s;{])inset(-inline|-block)?\s*:/m.test(fs.readFileSync(path.join(dir, f), 'utf8')),
      `${f} utilise inset`,
    );
  }
});

test('compat.js fournit crypto.randomUUID quand le navigateur ne l’a pas (Edge 86)', () => {
  const vm = require('node:vm');
  const { getRandomValues } = require('node:crypto');
  const crypto = { getRandomValues: (a) => getRandomValues(a) };
  const sandbox = { crypto, Uint8Array, Array, JSON };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(dir, 'compat.js'), 'utf8'), sandbox);
  assert.strictEqual(typeof crypto.randomUUID, 'function');
  const ids = new Set(Array.from({ length: 50 }, () => crypto.randomUUID()));
  assert.strictEqual(ids.size, 50);
  for (const id of ids)
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.strictEqual(typeof sandbox.structuredClone, 'function');
});

test('aucun sélecteur :is() ni :where() dans les feuilles de style (règle entière ignorée par Edge 86)', () => {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/:(is|where)\(/.test(css), `${f} utilise :is() ou :where()`);
  }
});

// Feuilles ajoutées en 0.5 : Edge 86 ignore :has() et @container.
const nouvelles05 = ['bibliotheque.css', 'fabricants.css', 'stocks.css', 'espace.css'];

test('aucun :has() dans les feuilles ajoutées en 0.5, ni pour le planning sur plusieurs semaines', () => {
  for (const f of nouvelles05) {
    const css = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/:has\(/.test(css), `${f} utilise :has()`);
  }
  assert.ok(!/:has\(#rt-period\)/.test(fs.readFileSync(path.join(dir, 'tournees.css'), 'utf8')));
});

test('chaque @container des feuilles 0.5 a un repli @media juste avant (Edge 86)', () => {
  for (const f of ['fabricants.css', 'stocks.css']) {
    const css = fs.readFileSync(path.join(dir, f), 'utf8');
    const n = (css.match(/@container \(/g) || []).length;
    const replis = css.match(/Edge 86 ne connaît pas @container[^@]*@media \(max-width: \d+px\) \{/g) || [];
    assert.ok(n > 0, f);
    assert.strictEqual(replis.length, n, f);
  }
});

test('compat.js figure dans l’archive des sources AGPL', () => {
  assert.match(
    fs.readFileSync(path.join(__dirname, '..', 'lib', 'source.js'), 'utf8'),
    /'public\/compat\.js'/,
  );
});

test('le portail client affiche le prestataire SMS et son information', () => {
  const js = fs.readFileSync(path.join(dir, 'espace.js'), 'utf8');
  assert.match(js, /data\.sms\.notice/);
  assert.match(js, /data\.sms\.provider\.name/);
});
