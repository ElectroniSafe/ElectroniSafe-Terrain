// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { local } = require('../public/dictee');
test('Dictée française sur l’appareil uniquement, aucun repli sur un service en ligne', async () => {
  let count = 0;
  class Voice {
    constructor() {
      count++;
    }
    static available(options) {
      assert.deepEqual(options, { langs: ['fr-FR'], processLocally: true });
      return this.state;
    }
  }
  assert.equal(await local(null), null);
  Voice.state = 'available';
  assert.equal(await local(Voice), null);
  Voice.prototype.processLocally = false;
  Voice.state = 'downloadable';
  assert.equal(await local(Voice), null);
  assert.equal(count, 0);
  Voice.state = 'available';
  const engine = await local(Voice);
  assert.equal(engine.processLocally, true);
  assert.equal(engine.lang, 'fr-FR');
  assert.equal(count, 1);
});
