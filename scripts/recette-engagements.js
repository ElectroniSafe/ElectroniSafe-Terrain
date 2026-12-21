// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
async function run() {
  const app = require('./essai').demo(true);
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
    await p.locator('[data-outil]').filter({ hasText: 'Contrats et organisation' }).click();
    const btn = async (name) => p.locator('#eg').getByRole('button', { name, exact: true }).first().click();
    const fit = async () =>
      assert.equal(
        await p.locator('dialog[open]').evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
        true,
        'Débordement sur mobile',
      );
    const field = (name) => p.locator(`#eg-form [name="${name}"]`);
    const submit = () => p.click('#eg-form button[type=submit]');
    await btn('Définir un cadre');
    const customer = await p.evaluate(() => db.clients.find((c) => c.id === 'c0').customerId);
    await field('customerId').selectOption(customer);
    await field('clientId').selectOption('c0');
    for (const [k, v] of Object.entries({ ack: 15, arrival: 30, restore: 90, maintenance: 2, minutes: 120 }))
      await field(k).fill(String(v));
    await fit();
    await submit();
    await p.waitForSelector('#eg .eg-stats');
    await fit();
    await btn('Dépannage');
    await btn('Qualifier une panne');
    await field('title').fill('Symptôme fictif');
    await field('impact').fill('Aucun');
    await fit();
    await submit();
    await btn('Prise en charge');
    await submit();
    await btn('Assistance');
    await field('minutes').fill('12');
    await field('price').fill('50');
    await field('authorized').check();
    await field('authorization').fill('Accord fictif');
    await field('resolve').check();
    await field('note').fill('Essai de résolution');
    await submit();
    await p.getByText('CLOS · ', { exact: false }).first().waitFor();
    await fit();
    await btn('Équipe');
    await btn('Ajouter une habilitation');
    await field('label').fill('Formation fictive');
    await field('proof').fill('Référence de test');
    await submit();
    await p.getByText('FORMATION FICTIVE', { exact: true }).waitFor();
    await fit();
    await btn('Départs');
    await p.locator('#eg').getByText('Contrôles des 30 prochains jours').waitFor();
    await fit();
    await btn('Encaissements');
    await btn('Factures et avoirs');
    const bill = (name) => p.locator(`#bill-form [name="${name}"]`);
    const submitBill = () => p.click('#bill-form button[type=submit]');
    await p.click('[data-bill=seller]');
    for (const [k, v] of Object.entries({
      name: 'Entreprise fictive',
      registration: '0'.repeat(14),
      address: 'Adresse de test',
      legal: 'Démonstration sans valeur',
    }))
      await bill(k).fill(v);
    await submitBill();
    await p.click('[data-bill=stage]');
    for (const [k, v] of Object.entries({
      lot: 'Lot de test',
      approval: 'Accord fictif',
      budget: '100',
      rate: '20',
      progress: '25',
    }))
      await bill(k).fill(v);
    await fit();
    await submitBill();
    await bill('buyerType').selectOption('pro');
    await submitBill();
    await p.locator('#bill-form input[type=checkbox]').check();
    await fit();
    await submitBill();
    await p.locator('#billing').getByText('Poursuivre le lot', { exact: true }).waitFor();
    await fit();
    assert.deepEqual(errors, []);
    console.log(
      'OK · Contrat, dépannage, assistance, habilitation, départs, encaissements et acompte sur écran mobile.',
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
      .filter((l) => l.includes('recette-engagements.js:'))
      .join('\n'),
  );
  process.exitCode = 1;
});
