// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const { mock } = require('node:test');
const assert = require('node:assert/strict');
const { demo } = require('./essai');
async function run() {
  const at = new Date('2030-04-02T09:30:00');
  mock.timers.enable({ apis: ['Date'], now: at });
  const server = demo(true, true);
  let browser;
  try {
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const origin = 'http://127.0.0.1:' + server.address().port;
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
    const errors = [];
    async function tab(width) {
      const context = await browser.newContext({
        locale: 'fr-FR',
        viewport: { width, height: 844 },
        serviceWorkers: 'block',
        hasTouch: width < 500,
      });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
        errors.push('Requête hors démonstration');
        return route.abort();
      });
      const page = await context.newPage();
      page.on('pageerror', (err) => errors.push(err.message));
      page.setDefaultTimeout(5500);
      await page.clock.setFixedTime(at);
      await page.goto(origin);
      await page.waitForSelector('.bu-home');
      return page;
    }
    const boss = await tab(1366),
      mobile = await tab(390);
    const click = (page, key) => page.locator(`[data-action="${key}"]:visible`).last().click();
    const save = (page) => page.locator('.simple-form button[type=submit]').click();
    async function fit(page) {
      const wide = await page.locator('#modal').evaluate((d) => d.scrollWidth > d.clientWidth + 1);
      assert.equal(wide, false, 'Le dialogue dépasse sa largeur');
    }
    await click(boss, 'settings');
    await click(boss, 'simple:agence');
    await boss.locator('[data-preset="Essentiel"]').click();
    await save(boss);
    await boss.waitForSelector('#modal', { state: 'hidden' });
    await click(boss, 'outils');
    assert.equal(
      await boss
        .locator('button[data-outil] b')
        .filter({ hasText: /^Facturation$/ })
        .count(),
      0,
    );
    await click(boss, 'dismiss');
    await click(boss, 'settings');
    await click(boss, 'simple:vue');
    await boss.selectOption('.simple-form select[name=theme]', 'clair');
    await boss.locator('[data-page="jobs"] [data-step="-1"]').click();
    await boss.locator('[data-page="jobs"] input').check();
    await save(boss);
    await boss.waitForSelector('#modal', { state: 'hidden' });
    await boss.waitForSelector('html[data-mode=clair]');
    assert.equal(await boss.locator('nav button').first().getAttribute('data-action'), 'page:jobs');
    await click(boss, 'search');
    await boss.fill('#allQuery', 'chambery 73000');
    await boss.waitForSelector('#quick .row');
    await click(boss, 'dismiss');
    await click(boss, 'settings');
    await click(boss, 'simple:acces');
    await boss.selectOption('.simple-form [name=userId]', 'u1');
    await boss.selectOption('.simple-form [name=mode]', 'proposer');
    await save(boss);
    await boss.waitForSelector('#modal', { state: 'hidden' });
    const id = await boss.evaluate(async () => {
      const r = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'Maintenance',
          status: 'planned',
          date: '2030-04-02',
          time: '14:30',
          lines: [],
          duration: 30,
          clientId: 'c0',
          userId: null,
        }),
      });
      if (!r.ok) throw Error('Échec de préparation de la visite fictive');
      return (await r.json()).id;
    });
    await click(mobile, 'profile');
    await click(mobile, 'switch:u1');
    await mobile.locator('.jr-near').tap();
    await mobile.waitForSelector('.simple-near');
    await fit(mobile);
    await mobile.selectOption('.simple-form select[name=from]', '');
    await mobile.fill('.simple-form [name=city]', 'Chambéry');
    await mobile.fill('.simple-form [name=zip]', '73000');
    await save(mobile);
    const card = mobile.locator('[data-results] .simple-box').first();
    await card.waitFor();
    assert.match(await card.innerText(), /30 min/);
    await fit(mobile);
    await card.locator('button').tap();
    await mobile.waitForSelector('[data-near="annuler:0"]');
    await boss.reload();
    await click(boss, 'proximite');
    await boss.waitForSelector('[data-near="accepter:0"]');
    boss.once('dialog', (d) => d.accept());
    await boss.locator('[data-near="accepter:0"]').click();
    await boss.waitForSelector('.simple-near p:text("Aucune demande en attente")');
    await mobile.reload();
    await mobile.waitForSelector('[data-journee]');
    const visit = await mobile.evaluate(
      async (id) => (await (await fetch('/api/state')).json()).jobs.find((j) => j.id === id),
      id,
    );
    assert.equal(visit.userId, 'u1');
    assert.equal(visit.date, '2030-04-02');
    assert.notEqual(visit.time, '14:30');
    assert.deepEqual(errors, []);
    console.log(
      'Chrome ' +
        browser.version() +
        ' · 1366 et 390 px · menus, raccourcis, thème clair, recherche, demande mobile et accord du responsable vérifiés. Visite fictive affectée à ' +
        visit.time +
        '. Aucune requête externe.',
    );
  } finally {
    await browser?.close();
    await new Promise((ok) => server.close(ok));
    mock.timers.reset();
  }
}
run().catch((error) => {
  console.error(error.stack);
  process.exitCode = 1;
});
