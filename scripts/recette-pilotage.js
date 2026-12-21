// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
async function run() {
  const app = createServer({
    demo: true,
    filename: ':memory:',
    extensions: true,
    hostingEnv: {},
    mapEnv: {},
    mapFetch: null,
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.address().port}`;
  let browser;
  const errors = [];
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: [
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    });
    console.log('Chrome', browser.version());
    const p = await browser.newPage({
      locale: 'fr-FR',
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    p.setDefaultTimeout(7500);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('response', (resp) => {
      if (resp.status() >= 400) errors.push(resp.status());
    });
    p.on('dialog', (d) => d.accept());
    await p.route('**/*', (r) =>
      r
        .request()
        .url()
        .startsWith(url + '/')
        ? r.continue()
        : r.abort(),
    );
    await p.goto(url);
    await p.waitForSelector('h1');
    await p.evaluate(async () => {
      await load();
      Outils.open();
    });
    const fits = async () =>
      assert.ok(
        await p.locator('dialog[open]').evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
        'Débordement sur mobile',
      );
    await p.locator('[data-outil]').filter({ hasText: 'Pilotage de l’activité' }).click();
    await p.waitForSelector('#pil-board');
    assert.equal(await p.locator('[data-card]').count(), 7);
    for (const card of await p.locator('[data-card]').all()) {
      await card.click();
      await fits();
    }
    await p.click('[data-pil=urgence]');
    await fits();
    await p.fill('#pil-form [name=duration]', '40');
    await p.fill('#pil-form [name=reason]', 'Essai fictif');
    await p.click('#pil-form button[type=submit]');
    await p.waitForSelector('#pil-results');
    await fits();
    await p.evaluate(() => Pilotage.open('regrouper'));
    await p.waitForSelector('.pil-checks');
    await fits();
    await p.evaluate(() => Liaison.open());
    await p.waitForSelector('#liaison-form');
    await fits();
    await p.fill('#liaison-form [name=title]', 'Accueil fictif');
    await p.click('#liaison-form button[type=submit]');
    await p.waitForFunction(() => document.querySelector('[data-liaison=clear]'));
    await p.click('[data-liaison=clear]');
    await p.waitForSelector('[data-liaison=clear]', { state: 'detached' });
    await p.evaluate(() => Liaison.notify());
    await p.waitForSelector('#liaison-notify');
    await fits();
    assert.deepEqual(errors, []);
    console.log('OK · Pilotage, comparaison, regroupement, accueil et alertes de session');
  } finally {
    if (errors.length) console.error(errors);
    if (browser) await browser.close();
    app.close();
  }
}
run().catch((e) => {
  console.error(
    e.message.slice(0, 320),
    e.stack
      .split('\n')
      .filter((l) => l.includes('recette-pilotage.js:'))
      .join('\n'),
  );
  process.exitCode = 1;
});
