// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8');
test('arrivée : nettoyage synchrone avant les autres scripts, uniquement le courriel rempli une fois', () => {
  const html = read('index.html');
  assert.match(html.match(/<script[^>]+>/)[0], /^<script src="\/arrivee.js">$/);
  const form = { elements: { email: { value: '' }, password: { value: '' } } };
  const context = {
    app: {},
    db: {},
    terrainSecurity: { loginField: () => '' },
    $: (s) => (s === 'form' ? form : null),
    esc: String,
    icon: () => '',
    wordmark: () => '',
    URLSearchParams,
    location: { search: '?email=a%2Bb%40example.org&password=inattendu', pathname: '/' },
    history: {
      replaceState: (state, title, url) => {
        assert.equal(url, '/');
        context.cleaned = true;
      },
    },
  };
  vm.runInNewContext(read('arrivee.js') + '\n' + read('forms.js') + '\nlogin()', context);
  assert.equal(context.cleaned, true);
  assert.equal(form.elements.email.value, 'a+b@example.org');
  assert.equal(form.elements.password.value, '');
  form.elements.email.value = '';
  vm.runInNewContext('login()', context);
  assert.equal(form.elements.email.value, '');
});
test('les adresses invalides et doublons ne préremplissent aucun champ', () => {
  for (const search of [
    '?email=abc',
    '?email=a@example.org&email=b@example.org',
    '?email=%22a@example.org',
    '?token=test',
  ]) {
    const input = { URLSearchParams, location: { search, pathname: '/' }, history: { replaceState() {} } };
    assert.equal(vm.runInNewContext(read('arrivee.js') + '\nArrivee.email', input), '');
  }
});
