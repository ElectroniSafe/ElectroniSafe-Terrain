// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const { createServer } = require('../server');
const assert = require('node:assert/strict');
(async () => {
  let browser, p;
  const server = createServer({
    demo: true,
    filename: ':memory:',
    extensions: true,
    hostingEnv: {},
    mapEnv: {},
    mapFetch: null,
  });
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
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
    const ctx = await browser.newContext({
      locale: 'fr-FR',
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    await ctx.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
    p = await ctx.newPage();
    const incidents = [];
    p.on('pageerror', (err) => incidents.push(err.name));
    p.on('response', (resp) => {
      if (resp.status() >= 400) incidents.push(resp.status());
    });
    p.setDefaultTimeout(15000);
    await p.goto(origin);
    await p.waitForSelector('h1');
    await p.evaluate(async () => {
      const ref = db.equipment.find((e) => e.power?.length).power[0];
      const date = now(),
        userId = db.me.id,
        view = await request('stocks/state/' + userId + '/' + date);
      await request('stocks/reference', {
        date,
        userId,
        version: view.version,
        kind: ref.kind,
        ref: ref.ref,
        cost: 130,
        minDepot: 12,
        supplier: 'Fournisseur test',
      });
      await Logistique.open();
    });
    const click = (k) =>
      p
        .locator('[data-lg=' + k + ']')
        .first()
        .click();
    const fill = (k, v) => p.fill('#lg-form [name=' + k + ']', v);
    const choose = (k, index) => p.selectOption('#lg-form [name=' + k + ']', { index });
    const fit = async () =>
      assert.ok(
        await p.locator('#modal').evaluate((m) => m.clientWidth >= m.scrollWidth - 1),
        'débordement modal',
      );
    const submit = async () => {
      await fit();
      await p.click('#lg-form button[type=submit]');
      await p.waitForSelector('#lg-home');
      await fit();
    };
    const tab = async (id) => {
      const before = await p.locator('#lg-home').elementHandle();
      await p.click('[data-lg=tab][data-id=' + id + ']');
      await p.waitForFunction((n) => !n.isConnected, before);
      await fit();
    };
    await fit();
    await click('suggest');
    await fill('qty', '10');
    await submit();
    await click('receive');
    await fill('qty', '3');
    await fill('voucher', 'BL-TEST');
    await fill('lot', 'LOT-TEST');
    await submit();
    assert.match(await p.innerText('#lg-content'), /3 \/ 10/);
    console.log('Commandes et réception vérifiées');
    await tab('lots');
    await click('trace');
    await choose('equipmentId', 1);
    await submit();
    await click('recall');
    await fill('reason', 'Alerte de démonstration');
    await submit();
    await click('review');
    await fill('result', 'Vérification fictive');
    await submit();
    assert.match(await p.innerText('#lg-content'), /Vérification fictive/);
    console.log('Traçabilité vérifiée');
    await tab('warranty');
    await click('warranty');
    await choose('equipmentId', 1);
    await fill('supplier', 'Fournisseur test');
    await fill('invoice', 'FACT-TEST');
    await fill('date', '2025-01-15');
    await fill('months', '24');
    await submit();
    assert.match(await p.innerText('#lg-content'), /FACT-TEST/);
    console.log('Garantie vérifiée');
    await tab('fleet');
    await click('vehicle');
    await fill('label', 'Véhicule fictif');
    await fill('plate', 'DEMO-TEST');
    await fill('km', '1000');
    await fill('dueKm', '1500');
    await fill('inspection', '2030-01-01');
    await choose('userId', 1);
    await submit();
    await click('event');
    await choose('type', 1);
    await fill('cost', '33.09');
    await fill('km', '1530');
    await submit();
    assert.match(await p.innerText('#lg-content'), /33,09/);
    console.log('Flotte vérifiée');
    const mission = await p.evaluate(async () => {
      const external = db.users.find((x) => x.role === 'tech' && x.active);
      const from = shift(now(), -365),
        to = shift(now(), 730);
      await request('equipe/limit', { id: external.id, from, to });
      const { id } = await request('jobs', {
        date: shift(now(), 359),
        time: '09:00',
        type: 'Maintenance',
        duration: 30,
        status: 'planned',
        userId: null,
        clientId: db.clients[0].id,
        lines: [],
      });
      return { id, userId: external.id, to };
    });
    await tab('missions');
    await fit();
    assert.ok((await p.innerText('#lg-content')).includes('Préparez'));
    await click('mission');
    await p.selectOption('#lg-form [name=userId]', mission.userId);
    await p.selectOption('#lg-form [name=jobId]', mission.id);
    await fill('firm', 'Entreprise fictive');
    await fill('contract', 'Contrat test');
    await fill('insurance', 'Assurance test');
    await fill('validThrough', mission.to);
    await fill('cost', '82.10');
    await p.check('#lg-form input[type=checkbox]');
    await submit();
    assert.match(await p.innerText('#lg-content'), /Entreprise fictive/);
    assert.equal(
      await p.evaluate(
        async (id) => (await request('state')).jobs.find((j) => j.id === id).userId,
        mission.id,
      ),
      mission.userId,
    );
    assert.deepEqual(incidents, []);
    console.log('Sous-traitance et navigation étroite vérifiées');
  } catch (e) {
    console.error(e.message.slice(0, 200));
    if (p) console.error(await p.locator('#modal .error').allInnerTexts());
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})();
