// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { demo } = require('./essai');
async function run() {
  const app = demo(true, true);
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
    p.setDefaultTimeout(10500);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('response', (resp) => {
      if (resp.status() >= 400) errors.push([resp.status(), new URL(resp.url()).pathname]);
    });
    p.on('dialog', (d) => {
      errors.push('Confirmation imprévue');
      d.dismiss();
    });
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
    // Le portail client est éteint par défaut : le responsable le coche dans Configurer l’entreprise.
    await p.evaluate(async () => {
      await request('simplicite/agence', {
        version: db.simplicite.version,
        modules: { ...db.simplicite.modules, portail: true },
      });
      await load();
    });
    if (!(await p.evaluate(() => db.simplicite.modules.portail))) throw Error('Portail non activé');

    await p.evaluate(async () => {
      await load();
      await Portail.open();
    });
    const width = async (sel = 'body') => {
      assert(
        await p.locator(sel).evaluate((el) => el.scrollWidth <= el.clientWidth + 2),
        'Débordement sur téléphone ' + sel,
      );
    };
    await p.locator('#pt-welcome').click();
    await p.locator('#liaison-form input[name=title]').fill('Accueil fictif');
    await p.locator('#liaison-form input[name=color]').fill('#ffffff');
    await p.locator('#liaison-form button[type=submit]').click();
    await p.waitForFunction(
      () => document.querySelector('#liaison-form input[name=title]')?.defaultValue === 'Accueil fictif',
    );
    await p.evaluate(() => Portail.open());
    const form = p.locator('#pt-grant');
    const email = 'essai@example.invalid',
      password = require('node:crypto').randomUUID();
    await form.locator('select[name=clientId]').selectOption('c5');
    await form.locator('input[name=name]').fill('Compte fictif');
    await form.locator('input[name=email]').fill(email);
    for (const k of ['visits', 'support', 'reports']) await form.locator('input[value=' + k + ']').check();
    await form.locator('input[name=replaceLink]').check();
    await form.locator('button[type=submit]').click();
    const target = await p.locator('#pt-invitation').inputValue();
    if (!target.startsWith(url + '/espace.html#activation-')) throw Error('Invitation invalide');
    await p.evaluate(() => Portail.open());
    await p.locator('#pt-assistance [data-label=issue]').click();
    await p.waitForSelector('#pt-assistance a[download]');
    await width('dialog[open]');
    const qr = await p.locator('#pt-assistance canvas').evaluate((canvas) => {
      const z = window.ZXing;
      const source = new z.HTMLCanvasElementLuminanceSource(canvas);
      const bitmap = new z.BinaryBitmap(new z.HybridBinarizer(source));
      return new z.QRCodeReader().decode(bitmap).getText();
    });
    const parsed = new URL(qr);
    if (
      parsed.origin !== url ||
      parsed.pathname !== '/espace.html' ||
      parsed.search ||
      !/^#assistance-[a-f0-9-]{36}$/.test(parsed.hash)
    )
      throw Error('Contenu QR invalide');
    const login = async (link) => {
      await p.goto(link);
      await p.locator('#pt-login [name=email]').fill(email);
      assert.equal(new URL(p.url()).hash, '');
      await p.locator('#pt-login [name=password]').fill(password);
      await p.locator('#pt-login button').click();
    };
    await login(target);
    await p.waitForSelector('.es-next span');
    // Le bloc doit occuper la largeur du contenu, pas une colonne écrasée sur le bord.
    assert((await p.locator('.es-next').boundingBox()).width > 300, 'Prochaine maintenance écrasée');
    await width();
    assert.equal(await p.locator('.es-intro small').innerText(), 'Accueil fictif');
    const btn = p.locator('[data-es=confirm]').first();
    assert.equal(await btn.evaluate((el) => getComputedStyle(el).color), 'rgb(0, 0, 0)');
    await btn.click();
    await p.waitForSelector('.es-message:has-text("Rendez-vous confirmé")');
    await p.locator('[data-es=tab][data-id=reports]').click();
    await p.waitForSelector('.es-history [data-es=pdf]');
    await width();
    await p.locator('[data-es=tab][data-id=tickets]').click();
    await p.locator('.es-quote summary').click();
    await p.locator('#es-devis [name=subject]').fill('Extension');
    await p.locator('#es-devis [name=detail]').fill('Besoin fictif');
    await p.locator('#es-devis button').click();
    await p.waitForSelector('article strong:has-text("Demande de devis")');
    await p.locator('[data-es=close]').click();
    await p.goto('about:blank');
    await login(qr);
    await p.waitForSelector('#es-sav');
    await width();
    assert.equal(await p.locator('[data-es=tab]').count(), 1);
    assert.equal(await p.locator('#pt-pick').count(), 0);
    assert.equal(await p.locator('.es-history, .es-next').count(), 0);
    await p.locator('#es-sav [name=subject]').fill('Demande fictive');
    await p.locator('#es-sav [name=detail]').fill('Intervention de test');
    await p.locator('#es-sav button').click();
    await p.waitForSelector('article strong:has-text("Demande fictive")');
    assert.deepEqual(errors, []);
    console.log(
      'Chrome',
      browser.version(),
      '· Relation client à 390 px, QR décodé, connexion, personnalisation, confirmation, historique, devis et SAV vérifiés.',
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
  console.error(
    e.message
      .split('Call log:')[0]
      .replace(/[a-zA-Z0-9_-]{43}/g, '[masqué]')
      .slice(0, 180),
  );
  process.exitCode = 1;
});
