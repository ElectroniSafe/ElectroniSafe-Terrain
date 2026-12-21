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
    await p.locator('[data-outil]').filter({ hasText: 'Études et chantiers' }).click();
    const field = (k) => p.locator(`#ch-form [name="${k}"]`);
    const action = (k) => p.click(`[data-ch="${k}"]`);
    const tab = (k) => p.click(`[data-ch="tab"][data-id="${k}"]`);
    const submit = () => p.click('#ch-form button[type=submit]');
    const fits = async () =>
      assert.ok(
        await p.locator('dialog[open]').evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
        'Débordement sur mobile',
      );
    const fill = async (values) => {
      for (const [k, v] of Object.entries(values)) await field(k).fill(String(v));
    };
    await tab('leads');
    await action('new');
    await fill({ name: 'PROSPECT FICTIF', origin: 'Essai', need: 'Pose de démonstration' });
    await fits();
    await submit();
    await action('convert');
    await fill({ name: 'SITE FICTIF', address: 'Adresse de test', city: 'Ville fictive' });
    await fits();
    await submit();
    await tab('design');
    await action('new');
    await fill({ title: 'ÉTUDE FICTIVE', building: 'Bâtiment de test', level: 'RDC' });
    await action('add-zones');
    await fill({ label: 'Zone de test' });
    await action('add-items');
    await fill({ price: 110, minutes: 20, extras: 'Support / 1 / 12' });
    await action('locate');
    await p.locator('#ch-map').click();
    await fits();
    await submit();
    await p.getByText('Dernière nomenclature enregistrée', { exact: true }).waitFor();
    await p.getByRole('button', { name: 'Retour', exact: true }).click();
    await action('calc');
    await action('add-cameras');
    await fill({ label: 'Caméra fictive', rate: 4, hours: 24, days: 20 });
    await submit();
    await p.locator('#ch-results').getByText('0,864', { exact: true }).waitFor();
    await fits();
    await action('keep');
    await action('quote');
    await fill({ number: 'ESSAI-FICTIF', rate: 60, vat: 20, terms: 'Étude de démonstration' });
    await submit();
    await action('commerce');
    await p.click('[data-cm="agreement"]');
    await p.fill('#cm-form [name=proof]', 'JUSTIFICATIF FICTIF');
    await p.click('#cm-form button[type=submit]');
    await p.waitForSelector('[data-cm=plan]');
    await p.evaluate(async () => {
      await load();
      await Chantiers.open();
    });
    await action('new');
    await fill({ title: 'CHANTIER FICTIF', hourly: 25 });
    await fits();
    await submit();
    await action('schedule');
    await field('date').fill(await field('date').evaluate((el) => shift(el.value, 100)));
    await field('duration').fill('120');
    await p.locator('#ch-form [name^=team-]').first().check();
    await fits();
    await submit();
    await action('cost');
    await fill({ reference: 'FACTURE-FICTIVE', amount: 50 });
    await submit();
    await p
      .getByText(/FACTURE-FICTIVE/)
      .first()
      .waitFor();
    await fits();
    assert.deepEqual(errors, []);
    console.log(
      'Chrome',
      browser.version(),
      '· Prospect, site, étude, implantation, dimensionnement, devis, accord et chantier sur mobile.',
    );
  } catch (err) {
    if (p) console.error(await p.locator('dialog[open] .error').allTextContents(), errors);
    throw err;
  } finally {
    if (browser) await browser.close();
    app.close();
  }
}
run().catch((e) => {
  console.error(
    e.message.slice(0, 320),
    e.stack
      .split('\n')
      .filter((l) => l.includes('recette-chantiers.js:'))
      .join('\n'),
  );
  process.exitCode = 1;
});
