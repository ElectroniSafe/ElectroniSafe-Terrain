// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { demo } = require('./essai');
async function run() {
  const app = demo(true);
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.address().port}`;
  let browser;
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
    const p = await browser.newPage({
      locale: 'fr-FR',
      serviceWorkers: 'block',
      viewport: { width: 390, height: 844 },
    });
    const errors = [];
    p.setDefaultTimeout(7500);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]);
    });
    await p.route('**/*', (r) =>
      r
        .request()
        .url()
        .startsWith(origin + '/')
        ? r.continue()
        : r.abort(),
    );
    await p.goto(origin);
    await p.waitForSelector('h1');
    await p.evaluate(async () => {
      await load();
      Outils.open();
    });
    await p.locator('[data-outil]').filter({ hasText: 'Parc et atelier' }).click();
    const root = p.locator('.patrimoine');
    const click = (text) => root.getByRole('button', { name: text, exact: true }).first().click();
    const fit = async () =>
      assert.ok(await root.evaluate((x) => x.scrollWidth <= x.clientWidth + 1), 'Débordement sur mobile');
    const see = async (text) => {
      await root.getByText(text, { exact: true }).first().waitFor();
      await fit();
    };
    const input = (name) => root.locator(`[name="${name}"]`);
    await see('Dossier du site');
    await click('Ouvrir le site');
    await see('Raccordements');
    await click('Valider un document');
    await input('category').selectOption('Notice');
    await input('building').fill('Bâtiment fictif');
    await input('title').fill('Notice fictive');
    await input('body').fill('Contenu autorisé de démonstration');
    await input('shared').check();
    await input('confirm').check();
    await click('Valider');
    await see('Composer le dossier client');
    await click('Composer le dossier client');
    await input('documents').check();
    await click('Prévisualiser');
    await see('Télécharger ce texte');
    assert.match(await root.innerText(), /Contenu autorisé/);
    await p.evaluate(() => Patrimoine.open());
    for (const [tab, head] of [
      ['Passations', 'Changement de conducteur'],
      ['Références', 'Références documentées'],
      ['Fiabilité', 'Défauts et durées observés'],
      ['Procédures', 'Procédures par référence'],
      ['Achats', 'Achats à partir des devis acceptés'],
      ['Rappels', 'Lots et quarantaine'],
      ['Dépôts', 'Dépôts et véhicules'],
    ]) {
      await click(tab);
      await see(head);
    }
    await click('Nouveau dépôt');
    await input('label').fill('Dépôt fictif');
    await click('Valider');
    await see('Dépôt fictif');
    await click('Prêt et atelier');
    await see('Prêts et réparations');
    await click('Inscrire une série');
    await input('serial').fill('SERIE-FICTIVE');
    await input('model').fill('Essai fictif');
    await click('Valider');
    await see('Prêter');
    await click('Prêter');
    await input('clientId').selectOption({ index: 1 });
    const date = await p.evaluate(async () => (await request('patrimoine/state')).date);
    await input('due').fill(date);
    await input('condition').fill('État fictif');
    await input('name').fill('Signataire fictif');
    await input('confirm').check();
    const canvas = root.locator('canvas');
    await canvas.scrollIntoViewIfNeeded();
    const c = await canvas.boundingBox();
    await p.mouse.move(c.x + 12, c.y + 12);
    await p.mouse.down();
    await p.mouse.move(c.x + 132, c.y + 36, { steps: 10 });
    await p.mouse.up();
    await click('Valider');
    await see('Bon signé PDF');
    await click('Enregistrer le retour');
    await input('note').fill('Retour fictif');
    await input('confirm').check();
    await click('Valider');
    await see('Valider le contrôle');
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} · 390 × 844 · navigation, remise de documents, dépôt, bon signé et retour vérifiés en mémoire.`,
    );
  } finally {
    await browser?.close();
    app.closeAllConnections();
    await new Promise((resolve) => app.close(resolve));
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
