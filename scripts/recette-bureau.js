// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { demo } = require('./essai');
async function run() {
  const app = demo(true, true);
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${app.address().port}/`;
  let browser, page;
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
    page = await browser.newPage({
      locale: 'fr-FR',
      serviceWorkers: 'block',
      hasTouch: true,
      viewport: { width: 1366, height: 900 },
    });
    page.setDefaultTimeout(7500);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (resp) => {
      if (resp.status() >= 400) errors.push([resp.status(), new URL(resp.url()).pathname]);
    });
    page.on('dialog', (d) => d.accept());
    await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
    await page.goto(url);
    const target = (selector) => page.locator(selector).first();
    const modalAction = (k) => target(`dialog [data-bu="${k}"]`).click();
    const open = (tab) => target(`main .bu-home [data-id="${tab}"]`).click();
    const field = (k) => target(`#bu-form [name="${k}"]`);
    const save = () => target('#bu-form [type="submit"]').click();
    const close = () => target('dialog [data-action="dismiss"]').click();
    const fits = async () =>
      assert.equal(
        await page.evaluate(() => {
          const view = document.querySelector('dialog[open]') || document.documentElement;
          return view.scrollWidth <= view.clientWidth + 1;
        }),
        true,
        'Débordement sur écran étroit.',
      );
    await page.waitForSelector('main .bu-home');
    await page.waitForFunction(
      () => Number(document.querySelector('[data-bu-count="factures"]').textContent) > 0,
    );
    await open('planning');
    const card = target('.bu-job[draggable=true]');
    const job = await card.getAttribute('data-id');
    const previous = await card.evaluate((e) => e.closest('[data-worker]').dataset.worker);
    const zone = target(`.bu-lane[data-worker]:not([data-worker="${previous}"])`);
    const destination = await zone.getAttribute('data-worker');
    await card.dragTo(zone);
    await field('userId').waitFor();
    assert.equal(await field('userId').inputValue(), destination);
    assert.equal(
      await page.evaluate(async (id) => (await request('state')).jobs.find((x) => x.id === id).userId, job),
      previous,
    );
    await field('time').fill('06:00');
    await save();
    await page.waitForSelector(`.bu-lane[data-worker="${destination}"] [data-id="${job}"]`);
    await close();
    await page.setViewportSize({ width: 390, height: 844 });
    await fits();
    await open('planning');
    await fits();
    await target(`.bu-job[data-id="${job}"]`).tap();
    await field('time').fill('06:15');
    await fits();
    await save();
    await page.waitForSelector(`.bu-job[data-id="${job}"]`);
    assert.equal(await page.evaluate((id) => db.jobs.find((x) => x.id === id).time, job), '06:15');
    await close();
    await open('marges');
    await page.waitForSelector('.bu-margin');
    await target('.bu-margin summary').click();
    await fits();
    await close();

    await page.evaluate(async () => {
      const seller = await request('facturation/state');
      if (!seller.seller)
        await request('facturation/seller', {
          previous: seller.previous,
          name: 'Atelier fictif',
          address: 'Adresse de test',
          registration: '0'.repeat(14),
          legal: 'Démonstration',
          terms: seller.terms,
        });
      const userId = db.users.find((x) => x.role === 'tech' && x.active).id;
      const state = await request('stocks/state/' + userId + '/' + now());
      await request('stocks/reference', {
        userId,
        date: now(),
        version: state.version,
        kind: 'piece',
        ref: 'TEST-FICTIF',
        supplier: 'Fournisseur fictif',
        minDepot: 3,
      });
    });
    await open('factures');
    const source = await target('[data-bu="invoice"]').getAttribute('data-id');
    await modalAction('invoice');
    assert.equal(await target('#bill-form [name="origin"]').inputValue(), 'job/' + source);
    await close();

    await open('commandes');
    await modalAction('order');
    await field('expected').fill(await page.evaluate(() => now()));
    await field('qty0').fill('2');
    await fits();
    await save();
    await page.waitForSelector('#lg-home');
    assert.equal(
      await page.evaluate(
        async () => (await request('bureau/commandes')).rows.find((row) => row.ref === 'TEST-FICTIF').qty,
      ),
      2,
    );
    await close();
    await open('modeles');
    await modalAction('create');
    await field('label').fill('Modèle fictif');
    await field('reference').selectOption({ index: 1 });
    await modalAction('add');
    await page.locator('#bu-form select[name=reference]').nth(1).selectOption({ index: 2 });
    await fits();
    await save();
    await page.waitForSelector('[data-bu=install]');
    const [download] = await Promise.all([page.waitForEvent('download'), modalAction('export')]);
    assert.match(download.suggestedFilename(), /^modeles-installation-.*\.json$/);
    const [exported] = await require('node:stream/consumers').json(await download.createReadStream());
    assert.equal(exported.name, 'Modèle fictif');
    assert.equal(exported.lines.length, 2);
    assert.doesNotMatch(JSON.stringify(exported), /"(?:clientId|serial|location|userId)"/);
    await download.delete();
    await modalAction('install');
    await field('job').selectOption({ index: 1 });
    for (let i = 0; i < 2; i++) {
      await field('place' + i).fill('Emplacement ' + i);
      await field('serial' + i).fill('FICTIF-BUREAU-' + i);
    }
    await fits();
    await save();
    await page.waitForFunction(
      () => db.equipment.filter((x) => x.serial?.startsWith('FICTIF-BUREAU-')).length === 2,
    );
    await page.evaluate(() => hide());
    await open('modeles');
    await modalAction('remove');
    await page.waitForFunction(() => document.querySelector('.bu-sheet .empty'));
    assert.equal(await page.evaluate(async () => (await request('bureau/modeles')).length), 0);
    assert.deepEqual(errors, []);
    console.log(
      'Bureau · résumé, glisser-déposer avec confirmation, repli par bouton, marges, préparation de facture, bon de commande, modèle exporté, posé et supprimé.',
    );
  } finally {
    if (errors.length) console.error(errors);
    if (browser) await browser.close();
    app.close();
    app.closeAllConnections();
  }
}
run().catch((e) => {
  console.error(
    e.message.slice(0, 320),
    e.stack
      .split('\n')
      .filter((l) => l.includes('recette-bureau.js:'))
      .join('\n'),
  );
  process.exitCode = 1;
});
