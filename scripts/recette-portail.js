// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { demo } = require('./essai');
async function run() {
  const app = demo(true);
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.address().port}`;
  let browser, p;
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
    p = await browser.newPage({
      locale: 'fr-FR',
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    p.setDefaultTimeout(5800);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('response', (resp) => {
      if (resp.status() >= 400) errors.push([resp.status(), new URL(resp.url()).pathname]);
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
    const choose = (title) => p.locator('[data-outil]').filter({ hasText: title }).click();
    await choose('Passations et contrôles');
    for (let i = 0; i < 5; i++) {
      await p.locator('[data-gv-tab="' + i + '"]').click();
      await p.waitForSelector('[data-gv-tab="' + i + '"].primary');
      assert(
        await p.locator('dialog[open]').evaluate((d) => d.scrollWidth <= d.clientWidth + 2),
        'Largeur du panneau ' + i,
      );
    }
    await p.evaluate(() => Outils.open());
    await choose('Relation client');
    const form = p.locator('#pt-grant');
    const email = 'essai@example.invalid';
    await form.locator('input[name=name]').fill('Compte fictif');
    await form.locator('input[name=email]').fill(email);
    await form.locator('input[value=support]').check();
    await form.locator('input[name=replaceLink]').check();
    await form.locator('button[type=submit]').click();
    const target = await p.locator('#pt-invitation').inputValue();
    assert(target.startsWith(url + '/espace.html#activation-'));
    await p.goto(target);
    await p.locator('#pt-login [name=email]').fill(email);
    await p.locator('#pt-login [name=password]').fill(require('node:crypto').randomUUID());
    await p.locator('#pt-login button').click();
    await p.waitForSelector('#pt-pick');
    assert.equal(await p.locator('#pt-pick option').count(), 1);
    assert.equal(await p.locator('[data-es=tab][data-id=contracts]').count(), 0);
    assert.equal(await p.locator('[data-es=tab][data-id=reports]').count(), 0);
    await p.locator('[data-es=tab][data-id=preferences]').click();
    await p.waitForSelector('#pt-pref');
    assert.deepEqual(errors, []);
    console.log(
      'Chrome',
      browser.version(),
      '· Contrôles de gestion et accès limité à un site vérifiés à 390 px.',
    );
  } catch (err) {
    console.error(errors, await p?.locator('.error,[role=alert]').allTextContents());
    throw err;
  } finally {
    if (browser) await browser.close();
    app.close();
  }
}
run().catch((e) => {
  console.error(e.message.split('Call log:')[0].slice(0, 150));
  process.exitCode = 1;
});
