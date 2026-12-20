// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const fs = require('node:fs');
const path = require('node:path');
async function run() {
  const out = process.argv.includes('--captures') ? path.resolve(__dirname, '..', 'preuves') : null;
  if (out) fs.mkdirSync(out, { recursive: true });
  const server = createServer({ filename: ':memory:', demo: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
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
    console.log('Chrome', browser.version());
    const p = await browser.newPage({
      locale: 'fr-FR',
      serviceWorkers: 'block',
      viewport: { width: 1366, height: 1100 },
    });
    p.setDefaultTimeout(7500);
    const errs = [];
    p.on('pageerror', (err) => errs.push(err.name));
    p.on('response', (resp) => {
      if (resp.status() >= 400) errs.push(resp.status());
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
    const capture = async (locator, name) => {
      if (out)
        await p.locator(locator).screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
    };
    const open = async (key) =>
      p.evaluate(async (k) => {
        hide();
        await load();
        navigate(k);
      }, key);
    const fits = async (selector) =>
      assert.ok(
        await p.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        `Débordement sur ${selector}`,
      );
    await open('catalog');
    await p.click('[data-cat=library]');
    const [csv] = await Promise.all([p.waitForEvent('download'), p.click('#lib-csv')]);
    const table =
      fs.readFileSync(await csv.path(), 'utf8') +
      'Démo;Fictif;002;Vidéo;Exemple fictif;;;batterie;B;1;;12;24;Notice fictive';
    await p.setInputFiles('#lib-file', {
      name: 'exemple.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(table),
    });
    await p.waitForSelector('#lib-save');
    assert.equal(await p.locator('.lib-row').count(), 1);
    await p.click('.lib-row summary');
    await p.waitForSelector('.lib-sheet');
    assert.match(await p.innerText('.lib-sheet'), /12 mois/);
    await p.click('#lib-cancel');
    console.log('OK · Modèle CSV du tableur et annulation de l’import');

    await p.setInputFiles('#lib-file', path.resolve(__dirname, '../exemples/bibliotheque.json'));
    await p.waitForSelector('#lib-save');
    await p.selectOption('#lib-family', 'Alarme');
    assert.equal(await p.locator('[data-lib-item]').count(), 1);
    await p.check('[data-lib-item]');
    await p.selectOption('#lib-family', '');
    await p.locator('.lib-details summary').first().click();
    await p.waitForSelector('.lib-sheet');
    assert.match(await p.innerText('.lib-sheet'), /18 mois/);
    assert.match(await p.innerText('.lib-sheet'), /30 mois/);
    await p.check('#lib-reserve');
    await capture('#lib-manager', 'selection-catalogue');
    await p.click('#lib-save');
    await p.waitForSelector('#lib-disable');
    assert.equal(await p.locator('.lib-row').count(), 2);
    await p.fill('#lib-query', 'DEMO-ALARME-A');
    assert.equal(await p.locator('.lib-row').count(), 1);
    const inspect = () =>
      p.evaluate(async () => {
        const { catalog } = await request('state');
        return catalog
          .filter((o) => o.library)
          .map((o) => [o.model, o.library.active])
          .sort();
      });
    assert.deepEqual(await inspect(), [
      ['DEMO-ALARME-A', true],
      ['DEMO-VIDEO-B', false],
    ]);
    await p.setViewportSize({ width: 390, height: 844 });
    await p.click('.lib-row summary');
    await p.waitForSelector('.lib-sheet');
    await fits('dialog[open]');
    await capture('.lib-sheet', 'fiche-mobile');
    for (const [key, expected] of [
      ['disable', false],
      ['enable', true],
    ]) {
      await p.fill('#lib-query', 'DEMO-ALARME-A');
      await p.check('[data-lib-item]');
      await p.click('#lib-' + key);
      await p.waitForFunction(() => document.querySelector('#lib-query')?.value === '');
      assert.deepEqual(await inspect(), [
        ['DEMO-ALARME-A', expected],
        ['DEMO-VIDEO-B', false],
      ]);
    }
    console.log('OK · Import sélectif, fiche sur écran étroit, désactivation et réactivation');
    const clientId = await p.evaluate(async () => {
      const { id: clientId } = await request('clients', {
        name: 'Site de démonstration',
        customerName: 'Client fictif',
        address: 'Adresse de démonstration',
        city: 'Ville fictive',
      });
      const model = (await request('state')).catalog.find((o) => o.model === 'DEMO-ALARME-A');
      const { id: equipmentId } = await request('equipment', {
        clientId,
        catalogId: model.id,
        installed: shift(now(), -31),
        location: 'Entrée',
      });
      await request('jobs', {
        clientId,
        userId: db.me.id,
        date: now(),
        time: '09:00',
        duration: 30,
        type: 'Maintenance',
        status: 'done',
        summary: 'Exemple fictif',
        lines: [{ equipmentId, changes: [{ kind: 'pile', ref: 'DEMO-PILE-A', qty: 3 }] }],
      });
      return clientId;
    });
    await open('consumption');
    await p.selectOption('#usage-site', clientId);
    await p.selectOption('#usage-origin', 'fabricant');
    await p.selectOption('#usage-reason', 'delay');
    const alerts = await p.innerText('#usage-rows');
    assert.match(alerts, /3 au lieu de 2/);
    assert.match(alerts, /18 mois/);
    await p.waitForSelector('#toast.shown', { state: 'detached' });
    await capture('#usage-rows', 'surconsommation');
    console.log(
      'OK · Trois piles enregistrées pour deux prévues, remplacement précoce selon la fiche fictive',
    );
    await p.evaluate(() => Sms.open());
    await p.waitForSelector('#sms-admin');
    assert.match(await p.innerText('#sms-admin'), /Envois désactivés/);
    await p.evaluate(() => {
      hide();
      return Fabricants.open();
    });
    await p.waitForSelector('#fab-form');
    await p.selectOption('#fab-form [name=clientId]', clientId);
    await p.selectOption('#fab-form [name=brand]', 'Dahua');
    assert.equal(await p.locator('#fab-video-box').isVisible(), false);
    console.log('OK · Envoi de SMS et lecture réseau indisponibles en démonstration');
    await p.evaluate(() => {
      hide();
      return Facturation.open();
    });
    const click = (k) => p.locator(`[data-bill="${k}"]`).first().click();
    const field = (name, v) => p.fill(`#bill-form [name=${name}]`, v);
    const submit = () => p.click('#bill-form button[type=submit]');
    await click('seller');
    for (const [key, value] of Object.entries({
      name: 'Atelier fictif',
      registration: '0'.repeat(14),
      address: 'Adresse fictive',
      legal: 'Exemple sans valeur commerciale',
      terms: 'Pas d’escompte. Pénalités de retard : exemple de démonstration.',
    }))
      await field(key, value);
    await submit();
    await click('new');
    await p.selectOption('#bill-form [name=clientId]', clientId);
    await p.selectOption('#bill-form [name=buyerType]', 'pro');
    await p.selectOption('#bill-form [name=origin]', { index: 1 });
    await p.selectOption('#bill-form [name=unit]', 'minutes');
    await field('qty', '45');
    await field('price', '80');
    await field('vat', '20');
    await field('discount', '10');
    await fits('dialog[open]');
    await submit();
    await p.waitForSelector('.bill-preview');
    assert.match(await p.innerText('.bill-preview'), /64,80/);
    await fits('dialog[open]');
    await p.setViewportSize({ width: 1366, height: 1100 });
    await capture('.bill-preview', 'facture');
    await p.check('#bill-form input[type=checkbox]');
    await submit();
    await p.waitForSelector('.bill-item');
    const [download] = await Promise.all([
      p.waitForEvent('download'),
      p.locator('.bill-item a').first().click(),
    ]);
    const bytes = fs.readFileSync(await download.path());
    assert.equal(bytes.toString('ascii', 0, 5), '%PDF-');
    if (out) fs.writeFileSync(path.join(out, 'facture-demonstration.pdf'), bytes);
    await click('share');
    await p.getByText('Retirer de l’espace client', { exact: true }).waitFor();
    const exact = await p.evaluate(
      async ({ clientId, expected }) => {
        const { token } = await request('espace/issue', { clientId, previous: null, days: 1 });
        const post = (path, b) =>
          fetch('/api/espace/client/' + path, {
            method: 'POST',
            credentials: 'omit',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify(b),
          });
        const { invoices } = await (await post('view', {})).json();
        if (invoices?.length !== 1) return false;
        const pdf = await post('invoice', { id: invoices[0].id });
        const data = await crypto.subtle.digest('SHA-256', await pdf.arrayBuffer());
        return Array.from(new Uint8Array(data)).join() === expected;
      },
      {
        clientId,
        expected: Array.from(require('node:crypto').createHash('sha256').update(bytes).digest()).join(),
      },
    );
    assert.equal(exact, true);
    await click('payment');
    await field('amount', '20');
    await submit();
    await p
      .getByText(/À régler.*44,80/)
      .first()
      .waitFor();
    await click('credit');
    await field('reason', 'Correction de démonstration');
    await submit();
    await p.check('#bill-form input[type=checkbox]');
    await submit();
    await p
      .getByText(/À rembourser.*20,00/)
      .first()
      .waitFor();
    await click('payment');
    await submit();
    await p.getByText('Soldée', { exact: true }).first().waitFor();
    assert.deepEqual(errs, []);
    console.log(
      'OK · Tarif horaire, PDF identique dans l’espace client, règlement partiel, avoir et remboursement',
    );
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}
run().catch((e) => {
  console.error(
    e.message.slice(0, 320),
    e.stack
      .split('\n')
      .filter((l) => l.includes('recette.js:'))
      .join('\n'),
  );
  process.exitCode = 1;
});
