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
    await p.locator('[data-outil]').filter({ hasText: 'Commerce et prévisions' }).click();
    const fits = async () =>
      assert.ok(
        await p.locator('dialog[open]').evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
        'Débordement sur mobile',
      );
    const field = (name) => p.locator(`#cm-form [name="${name}"]`);
    const action = (name) => p.click(`[data-cm="${name}"]`);
    const submit = () => p.click('#cm-form button[type=submit]');
    await action('new');
    await field('clientId').selectOption({ index: 1 });
    await field('number').fill('DEV-FICTIF');
    await field('terms').fill('Contrôle fictif');
    await action('add');
    await p.locator('[data-cm=remove]').last().click();
    await field('label').fill('Intervention fictive');
    await field('unit').selectOption('minutes');
    for (const [k, v] of Object.entries({ qty: 45, price: 80, cost: 40, discount: 10, vat: 20 }))
      await field(k).fill(String(v));
    await fits();
    await submit();
    await p.locator('#cm-form [type=checkbox][required]').check();
    assert.match(await p.locator('#cm-form').innerText(), /64,80/);
    assert.match(await p.locator('#cm-form').innerText(), /24,00/);
    await fits();
    await submit();
    await action('agreement');
    await field('proof').fill('JUSTIFICATIF-FICTIF');
    await submit();
    await action('plan');
    await field('userId').selectOption({ index: 1 });
    await field('date').fill(await field('date').evaluate((el) => shift(el.value, 100)));
    await field('time').fill('08:00');
    await field('duration').fill('45');
    await fits();
    await submit();
    await p.locator('#cm-root').getByText('Visite planifiée', { exact: true }).waitFor();
    for (const key of ['clients', 'previsions', 'revisions', 'export']) {
      await action(key);
      await p.waitForSelector(`[data-cm="${key}"]`, { state: 'detached' });
      await fits();
    }
    assert.equal(await p.locator('#cm-journal').count(), 1);
    assert.deepEqual(errors, []);
    console.log(
      'OK · Devis horaire, accord, visite, rentabilité, prévisions, révisions et formulaire comptable sur mobile',
    );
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
      .filter((l) => l.includes('recette-commerce.js:'))
      .join('\n'),
  );
  process.exitCode = 1;
});
