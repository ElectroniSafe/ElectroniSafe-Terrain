// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { demo } = require('./essai');
let stage = 'démarrage local';
async function run() {
  const server = demo(true, true);
  let browser;
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: [
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    });
    const context = await browser.newContext({
      locale: 'fr-FR',
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
    });
    let blocked = 0;
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
      blocked++;
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const action = (name) => page.locator(`[data-action="${name}"]:visible`).first().click();
    const click = (selector) => page.locator(selector).first().click();
    async function confirm(selector, accepted, expected) {
      const handled = page.waitForEvent('dialog').then(async (d) => {
        const message = d.message();
        await (accepted ? d.accept() : d.dismiss());
        assert.match(message, expected);
      });
      await Promise.all([handled, click(selector)]);
    }
    const fit = async (selector) => {
      const overflow = await page.locator(selector).evaluate((node) => node.scrollWidth - node.clientWidth);
      assert(overflow <= 1, 'Débordement sur ' + selector);
    };
    stage = 'accueil mobile du technicien';
    await page.goto(origin);
    await action('profile');
    await action('switch:u2');
    await page.waitForSelector('[data-journee]');
    await fit('[data-journee]');
    assert.equal(await page.locator('.jr-near').count(), 0);
    assert(await page.locator('.jr-next a[title*="Maps"]').count());
    assert.match(await page.locator('.jr-start').innerText(), /Reprendre/);
    await page.waitForSelector('[data-jr-stock] p');
    await click('[data-jr-load]');
    await page.waitForSelector('#st-root');
    await action('dismiss');
    await click('.jr-start');
    await page.waitForSelector('#work .jr-guide');
    assert(await page.locator('#modal .jr-note').count());
    await fit('#work');
    stage = 'navigation dans le guide et validation par équipement';
    await click('.jr-guide summary');
    const steps = page.locator('[data-jr-step]');
    assert.equal(await steps.count(), 6);
    for (const i of [0, 1, 2, 3, 4, 5, 1]) {
      await steps.nth(i).click();
      await click('[data-jr-go]');
      assert.equal(await steps.nth(i).getAttribute('aria-current'), 'step');
      assert(await page.locator('#work').count());
    }
    await steps.nth(3).click();
    const picker = page.locator('.jr-guide select');
    await picker.selectOption({ index: 2 });
    await click('[data-jr-go]');
    assert(
      await page
        .locator('.workline')
        .nth(1)
        .evaluate((node) => node.open),
    );
    assert.equal(await page.evaluate(() => editing), false);
    await steps.nth(1).click();
    await picker.selectOption({ index: 1 });
    await click('[data-jr-go]');
    const line = page.locator('.workline').first();
    const results = line.locator('[data-result]');
    await results.first().waitFor();
    assert((await results.count()) >= 2);
    await results.first().selectOption('non_teste');
    await confirm('.jr-check', false, /conform/);
    assert.equal(await results.nth(1).inputValue(), '');
    await confirm('.jr-check', true, /conform/);
    assert.equal(await results.nth(1).inputValue(), 'conforme');
    assert.equal(await results.first().inputValue(), 'non_teste');
    stage = 'piles et batteries';
    for (const kind of ['pile', 'batterie']) {
      const bulk = `[data-bulk="${kind}"]`;
      await confirm(bulk, false, /remplacement/);
      assert(!(await page.locator(bulk).isChecked()));
      await confirm(bulk, true, /remplacement/);
      assert(await page.locator(bulk).isChecked());
    }
    stage = 'dictée simulée sans microphone';
    await page.evaluate(() => {
      class Local {
        static available(options) {
          return options.processLocally ? 'available' : 'unsupported';
        }
        start() {
          if (!this.processLocally) throw Error('Mode local obligatoire');
          this.onresult({ results: [{ 0: { transcript: 'Vérification fictive' }, isFinal: true }] });
          this.onend();
        }
      }
      Local.prototype.processLocally = false;
      window.SpeechRecognition = Local;
    });
    await line.getByText('Dicter les travaux', { exact: true }).click();
    assert.equal(await line.locator('textarea[name^="action-"]').inputValue(), 'Vérification fictive');
    await page.getByText('Dicter la conclusion', { exact: true }).click();
    assert.equal(await page.locator('#work [name=summary]').inputValue(), 'Vérification fictive');

    stage = 'photos générées, comparaison et suppression';
    const photos = await page.evaluate(() =>
      ['#0b2947', '#34d399', '#f5a00a'].map((color) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 96, 96);
        return canvas.toDataURL('image/jpeg').split(',')[1];
      }),
    );
    const gallery = line.locator('input[type=file][multiple]');
    await gallery.setInputFiles(
      photos.map((src, i) => ({
        name: `test-${i}.jpg`,
        mimeType: 'image/jpeg',
        buffer: Buffer.from(src, 'base64'),
      })),
    );
    await page.waitForFunction(
      () => processing === 0 && document.querySelectorAll('.workline .photos img').length === 3,
    );
    await line.locator('.jr-compare summary').click();
    const view = line.locator('.jr-compare');
    await view.locator('img[src]').first().waitFor();
    const indices = () => view.locator('select').evaluateAll((nodes) => nodes.map((node) => node.value));
    assert.deepEqual(await indices(), ['0', '2']);
    await view.locator('select').first().selectOption('2');
    assert.deepEqual(await indices(), ['2', '0']);
    await fit('#work');
    await line.locator('[data-action^="remove-photo:"]').last().click();
    assert.equal(await view.locator('select').first().locator('option').count(), 2);
    assert.equal(await page.locator('.jr-compare').count(), 1);

    stage = 'enregistrement et reprise après actualisation';
    await action('save');
    await page.waitForFunction(() => !editing && draft?.lines?.some((l) => l.photos?.length === 2));
    await page.reload();
    await click('.jr-start');
    await page.waitForSelector('#work .jr-compare');
    assert.equal(await page.locator('.jr-guide [aria-current=step]').getAttribute('data-jr-step'), '4');
    assert.equal(await page.locator('.workline .photos img').count(), 2);
    assert.equal(await page.locator('#work [name=summary]').inputValue(), 'Vérification fictive');
    assert(await page.locator('[data-bulk="pile"]').isChecked());
    assert(await page.locator('[data-bulk="batterie"]').isChecked());
    stage = 'relecture client et clôture de la visite fictive';
    await action('review');
    await page.waitForSelector('dialog.signature[open]');
    assert.equal(await page.locator('dialog.signature .proof img').count(), 2);
    await click('#cancelSig');
    await confirm('#work .actions.sticky [type=submit]', true, /Clôturer sans signature/);
    await page.waitForSelector('.report .jr-compare');
    await click('.report .jr-compare summary');
    await page.waitForSelector('.report .jr-compare img[src]');
    assert.equal(await page.locator('.report .proof img').count(), 2);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.report .jr-compare').isVisible(), false);
    assert.deepEqual(errors, []);
    assert.equal(blocked, 0);
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}
run().then(
  () =>
    console.log(
      'Ma journée vérifiée sur une visite fictive, de la reprise à la clôture. Dictée simulée, aucune requête externe.',
    ),
  (error) => {
    console.error('Échec pendant ' + stage, error.message);
    process.exitCode = 1;
  },
);
