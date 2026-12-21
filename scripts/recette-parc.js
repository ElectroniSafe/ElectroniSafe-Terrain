// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const seed = require('../seed');
// Variante locale de démonstration, isolée dans ce processus en mémoire.
require.cache[require.resolve('../seed')].exports = () => {
  const s = seed();
  const j = s.jobs.find((j) => j.status === 'done' && j.clientId === 'c0');
  if (!j) throw Error('dossier manquant');
  j.type = 'Installation';
  const visit = s.jobs.find((job) => job.id === 'j016');
  Object.assign(visit, { clientId: 'c0', contractId: '', date: '2030-02-01', lines: [] });
  return s;
};
const { createServer } = require('../server');
async function run() {
  const server = createServer({ filename: ':memory:', demo: true, extensions: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  let browser, p;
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
    console.log(browser.version());
    p = await browser.newPage({
      locale: 'fr-FR',
      serviceWorkers: 'allow',
      viewport: { width: 1366, height: 1100 },
    });
    p.setDefaultTimeout(8500);
    const problems = [];
    p.on('pageerror', (err) => problems.push(err.name));
    p.on('response', (resp) => {
      if (resp.status() >= 400) problems.push('HTTP ' + resp.status());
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
    await p.evaluate(() => Parc.open('c0', 'e0-1'));
    const fits = async () =>
      assert.ok(await p.locator('.parc').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await fits();
    const submit = (selector) => p.click(selector + ' [type=submit]');
    await p.click('[data-ref="e0-1"][data-parc=add]');
    await p.fill('#pc-cycle [name=component]', 'Disque fictif');
    await p.fill('#pc-cycle [name=months]', '12');
    await p.fill('#pc-cycle [name=base]', await p.evaluate(() => now()));
    await submit('#pc-cycle');
    await p.waitForSelector('[data-parc=cycle]');
    console.log('cycle ok');
    await p.click('[data-ref="e0-1"][data-parc=qr]');
    const code = await p.textContent('.pc-sticker span');
    assert.match(code, /^ET-[0-9A-F]{24}$/);
    await p.evaluate(() => Parc.open('c0'));
    await p.click('.pc-scan summary');
    await p.fill('#pc-scan [name=serial]', code);
    await submit('#pc-scan');
    await p.waitForSelector('[data-health="e0-1"][open]');
    console.log('étiquette ok');
    await p.evaluate(() => Parc.open('c0', 'plans'));
    await p.click('[data-parc=newmap]');
    await p.fill('#pc-settings [name=building]', 'Fictif');
    await p.fill('#pc-settings [name=floor]', 'Essai');
    const src = await p.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 830;
      canvas.height = 420;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ccc';
      ctx.fillRect(0, 0, 830, 420);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    await p.setInputFiles('#pc-upload', {
      name: 'plan.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(src, 'base64'),
    });
    await p.click('#pc-settings summary');
    await p.check('[name=offline]');
    await p.check('[data-grant=u2]');
    await submit('#pc-settings');
    await p.selectOption('[name=pcDevice]', 'e0-2');
    await p.click('.pc-board img');
    await p.check('[name=cone]');
    await p.fill('#pc-cone [name=angle]', '123');
    await submit('#pc-settings');
    await p.click('[data-parc=map]');
    await p.selectOption('[name=pcDevice]', 'e0-2');
    assert.equal(await p.inputValue('#pc-cone [name=angle]'), '123');
    console.log('plan ok');
    await p.setViewportSize({ width: 390, height: 844 });
    await fits();
    await p.evaluate(() => Parc.open('c0'));
    await fits();
    await p.click('.pc-areas details:last-child summary');
    await p.locator('[data-parc=pv]').first().click();
    await p.check('#pc-pv [data-map]');
    await submit('#pc-pv');
    await p.fill('#pc-sign [name=signer]', 'Essai');
    await p.check('#pc-sign [required][type=checkbox]');
    await p.locator('#pc-pad').scrollIntoViewIfNeeded();
    const box = await p.locator('#pc-pad').boundingBox();
    await p.mouse.move(box.x + 10, box.y + 10);
    await p.mouse.down();
    await p.mouse.move(box.x + 140, box.y + 40, { steps: 10 });
    await p.mouse.up();
    await submit('#pc-sign');
    await p.waitForSelector('.parc [download]');
    const pdf = await p.evaluate(async () => {
      const r = await fetch(document.querySelector('.parc [download]').href);
      return [r.status, r.headers.get('content-type'), (await r.arrayBuffer()).byteLength];
    });
    assert.equal(pdf[1], 'application/pdf');
    console.log('PV ok', pdf);
    await p.evaluate(() =>
      report(db.jobs.find((j) => j.type === 'Installation' && j.status === 'done' && j.clientId === 'c0')),
    );
    await p.getByRole('button', { name: 'Réception d’installation' }).click();
    await p.waitForSelector('.parc [download]');
    console.log('PV depuis le rapport ok');
    await p.click('[data-parc=revoke]');
    await p.fill('#pc-revoke [name=reason]', 'Décision saisie par erreur');
    await submit('#pc-revoke');
    await p.getByRole('button', { name: 'Réception d’installation' }).click();
    await p.waitForSelector('#pc-pv');
    assert.equal(await p.locator('.parc [download]').count(), 1);
    await p.evaluate(() => Parc.open('c0'));
    await p.click('.pc-areas details:last-child summary');
    assert.equal(await p.locator('[data-parc=revoke]').count(), 0);
    assert.equal(await p.locator('[data-parc=pv]').count(), 1);
    console.log('annulation du PV ok');
    await p.evaluate(async () => {
      hide();
      await request('demo', { id: 'u2' });
      await load();
      navigate('planning');
    });
    const opener = p.locator('[data-mobile-open]:visible').first();
    await opener.click();
    await p.selectOption('#tour-date', '2030-02-01');
    await p.check('#tour-levels');
    const local = await p.evaluate(() => crypto.randomUUID());
    await p.fill('#pass', local);
    await p.fill('#again', local);
    await p.click('[data-tour=prepare]');
    await p.waitForSelector('[data-tour=edit]');
    await p.click('[data-tour=exit]');
    await p.context().setOffline(true);
    await opener.click();
    await p.fill('#pass', local);
    await p.click('[data-tour=unlock]');
    await p.click('[data-tour=edit]');
    await p.click('.pc-offline summary');
    await p.selectOption('.pc-offline select', { index: 1 });
    await p.waitForSelector('.pc-offline .pc-pin');
    assert.deepEqual(problems, []);
    console.log('plan dans la tournée déverrouillée sans connexion ok');
  } catch (e) {
    if (p)
      console.log(
        await p.evaluate(() => document.querySelector('.tour-msg,.parc .error')?.textContent?.slice(0, 120)),
      );
    throw e;
  } finally {
    await browser?.close();
    server.close();
  }
}
run().catch((e) => {
  console.log(e.stack.split('\n').slice(0, 5).join('\n'));
  process.exitCode = 1;
});
