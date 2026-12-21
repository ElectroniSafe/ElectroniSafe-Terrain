// SPDX-License-Identifier: AGPL-3.0-only
// Avec Chrome et playwright-core déjà disponibles, lancer node scripts/recette-mobile.js.
// Le serveur éphémère, la session et les deux images de test sont propres à cette exécution.
'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
let stage = 'initialisation';

async function run() {
  const { chromium } = require('playwright-core');
  const { createServer } = require('../server');
  const example = require('../exemples/bibliotheque.json');
  const model = example.items[0];
  const pass = randomUUID();
  const suite = process.argv.includes('--suite');
  const server = createServer({
    extensions: suite,
    suite,
    demo: true,
    filename: ':memory:',
    hostingEnv: {},
    mapEnv: {},
    mapFetch: null,
  });
  let browser;
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    stage = 'lancement de Chrome';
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
      deviceScaleFactor: 1,
    });
    let blocked = false;
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
      blocked = true;
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('dialog', (dialog) => dialog.accept());
    const box = page.locator('#terrain-mobile');
    const action = (name) => page.locator(`[data-action="${name}"]:visible`).first().click();
    const mobile = (name) => box.locator(`[data-tour="${name}"]`).first().click();

    async function checkCache() {
      assert(
        await page.evaluate(async () => {
          const paths = [];
          for (const key of await caches.keys())
            for (const req of await (await caches.open(key)).keys()) paths.push(new URL(req.url).pathname);
          return paths.includes('/bibliotheque.js') && !paths.some((p) => p.startsWith('/api/'));
        }),
      );
    }
    async function checkSheet(locator) {
      await locator.waitFor();
      const text = await locator.innerText();
      const power = model.power[0];
      for (const expected of [
        model.model,
        model.sheet.description,
        `${power.qty} × ${power.ref}`,
        `${power.replacementMonths} mois`,
        `${power.autonomyMonths} mois`,
        power.source,
      ])
        assert(text.includes(expected));
      assert.equal(await locator.locator('a').count(), 0);
    }
    stage = 'préparation de l’interface installable';
    await page.goto(origin);
    await page.waitForSelector('h1');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const cdp = await context.newCDPSession(page);
    // Le contexte jetable de Playwright interdit volontairement l'installation sur ce poste.
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    assert(installabilityErrors.every((error) => error.errorId === 'in-incognito'));
    await checkCache();

    stage = 'activation du modèle fictif';
    const modelId = await page.evaluate(async (example) => {
      const plan = await request('bibliotheque/preview', example);
      await request('bibliotheque/save', { token: plan.token, selected: [0] });
      const state = await request('state');
      return state.catalog.find((c) => c.library?.active && c.model === example.items[0].model)?.id;
    }, example);
    assert(modelId);
    stage = 'ajout d’une photo avant le téléchargement';
    const image = (color) =>
      page.evaluate((color) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        const g = canvas.getContext('2d');
        g.fillStyle = color;
        g.fillRect(0, 0, 96, 96);
        return canvas.toDataURL('image/jpeg', 0.75);
      }, color);
    await page.evaluate(
      async (photo) => {
        const state = await request('state');
        const job = state.jobs.find((j) => j.userId === 'u2' && j.status === 'active');
        const item = state.equipment.find(
          (e) => e.clientId === job.clientId && !e.retiredOn && !e.archivedOn,
        );
        const lines = job.lines.filter((l) => l.equipmentId !== item.id);
        lines.push({
          equipmentId: item.id,
          action: 'Contrôle avant départ',
          photos: [photo],
          battery: false,
        });
        await request('jobs/' + job.id, { ...job, lines }, 'PUT');
      },
      await image('#00aacc'),
    );

    stage = 'préparation de la tournée';
    await action('profile');
    await action('switch:u2');
    // Les visites du responsable restent visibles pendant la requête de changement de compte.
    await page.waitForFunction(
      () => typeof db !== 'undefined' && db?.me?.id === 'u2' && !document.querySelector('dialog[open]'),
    );
    await page.waitForSelector('.job');
    await page.locator('[data-mobile-open]:visible').first().click();
    await box.locator('#pass').fill(pass);
    await box.locator('#again').fill(pass);
    stage = 'chiffrement de la tournée et lecture des pièces';
    await mobile('prepare');
    await box.locator('.tour-row').first().waitFor();
    await mobile('exit');
    stage = 'réouverture hors connexion';
    await context.setOffline(true);
    // Après le rechargement, Chrome peut conserver navigator.onLine à true malgré la coupure réseau.
    const indicateOffline = (offline) =>
      cdp.send('Network.overrideNetworkState', {
        offline,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    async function reopenOffline() {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await indicateOffline(true);
      await page.waitForFunction(() => !navigator.onLine);
      await box.locator('#pass').fill(pass);
      assert(
        await page.evaluate(
          async () =>
            !navigator.onLine &&
            (await fetch('/api/state', { cache: 'no-store' }).then(
              () => false,
              () => true,
            )),
        ),
      );
      await mobile('unlock');
    }
    await reopenOffline();
    await mobile('edit');

    stage = 'lecture de la photo antérieure';
    const prior = box.locator('img[data-existing-photo]').first();
    await prior.waitFor();
    assert(
      await prior.evaluate(async (img) => {
        await img.decode();
        return img.naturalWidth === 96 && img.src.startsWith('data:image/jpeg;base64,');
      }),
    );
    stage = 'recherche et lecture hors ligne de la fiche du modèle';
    await box.locator('.lib-reader summary').click();
    await box.locator('[data-lib-search]').fill(model.model);
    await checkSheet(box.locator('[data-lib-sheet] .lib-sheet'));
    stage = 'chronomètre hors ligne';
    await mobile('resume');
    await mobile('stop');
    stage = 'pose depuis la bibliothèque locale';
    await box.locator('details.mobile-extras summary').click();
    await box.locator('#mobile-device [name=catalogId]').selectOption(modelId);
    await box.locator('#mobile-sheet summary').click();
    await checkSheet(box.locator('#mobile-sheet .lib-sheet'));
    await box.locator('#mobile-device [name=serial]').fill('ESSAI-HORS-LIGNE');
    await box.locator('#mobile-device [name=location]').fill('Entrée');
    await mobile('add-device');

    stage = 'ajout d’une seconde photo hors connexion';
    const work = box
      .locator('.workline')
      .filter({ has: page.locator('[data-existing-photo]') })
      .first();
    await work.locator('[name^=offline-]').fill('Contrôle effectué');
    const jpeg = await image('#ff9900');
    await work.locator('input[type=file][multiple]').setInputFiles({
      name: 'essai.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(jpeg.split(',')[1], 'base64'),
    });
    await work.locator('.photos img').nth(1).waitFor();
    await box.locator('[name=local-summary]').fill('Essai de clôture hors connexion');
    if (suite) {
      stage = 'reprise du brouillon chiffré automatiquement';
      await box.locator('#local-autosave').filter({ hasText: 'Brouillon chiffré' }).first().waitFor();
      await reopenOffline();
      await mobile('edit');
      assert.equal(await box.locator('[name=local-summary]').inputValue(), 'Essai de clôture hors connexion');
      await work.locator('.photos img').nth(1).waitFor();
    }
    stage = 'relecture des deux photos avant signature';
    await mobile('review');
    await page.waitForFunction(() => !!document.querySelector('#mobile-ink')?.reviewed);
    assert(
      await box
        .locator('[data-review-photo]')
        .evaluateAll(
          (imgs) =>
            imgs.length === 2 &&
            imgs.every((img) => img.complete && img.naturalWidth > 0) &&
            imgs[0].src !== imgs[1].src,
        ),
    );
    stage = 'signature et attente de synchronisation';
    await box.locator('[name=signer]').fill('Essai');
    const pad = box.locator('#mobile-ink');
    await pad.scrollIntoViewIfNeeded();
    const { x, y } = await pad.boundingBox();
    await page.mouse.move(x + 18, y + 28);
    await page.mouse.down();
    await page.mouse.move(x + 64, y + 51, { steps: 10 });
    await page.mouse.move(x + 110, y + 18, { steps: 10 });
    await page.mouse.up();
    await mobile('finish');
    await box.getByText('En attente de synchronisation.', { exact: false }).first().waitFor();
    assert(await page.evaluate(() => !navigator.onLine));

    stage = 'réouverture de la clôture signée hors connexion';
    await reopenOffline();
    await box.getByText('Clôture en attente · signée', { exact: true }).waitFor();
    stage = 'synchronisation automatique au retour du réseau';
    await context.setOffline(false);
    await indicateOffline(false);
    await box.getByText('Synchronisation terminée', { exact: false }).first().waitFor();
    await mobile('exit');
    await page.waitForSelector('h1');
    stage = 'contrôle du rapport archivé';
    assert(
      await page.evaluate(async (modelId) => {
        const state = await request('state');
        const job = state.jobs.find((j) => j.summary === 'Essai de clôture hors connexion');
        if (job?.status !== 'done' || !job.signed || !(job.timer?.elapsedMs > 0)) return false;
        if (!job.snapshot.equipment.some((e) => e.serial === 'ESSAI-HORS-LIGNE' && e.catalogId === modelId))
          return false;
        const line = job.lines.find((l) => l.action === 'Contrôle effectué');
        if (line?.photos?.length !== 2 || new Set(line.photos).size !== 2) return false;
        const pixel = document.createElement('canvas').getContext('2d');
        for (const [index, path] of line.photos.entries()) {
          if (!path.startsWith('/api/photos/')) return false;
          const response = await fetch(path, { cache: 'no-store' });
          if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') return false;
          // La première image bleue et la seconde orange doivent rester sur leur ligne, dans cet ordre.
          const img = await createImageBitmap(await response.blob());
          pixel.drawImage(img, 0, 0);
          img.close();
          const [red, , blue] = pixel.getImageData(0, 0, 1, 1).data;
          if (index === 0 ? blue - red < 150 : red - blue < 150) return false;
        }
        const report = await request('reports/' + job.id + '/info');
        if (report.ink?.source !== 'offline' || !report.ink.strokes.length || report.sentAt) return false;
        const pdf = await fetch('/api/reports/' + job.id + '/pdf', { cache: 'no-store' });
        if (!pdf.ok || pdf.headers.get('content-type') !== 'application/pdf') return false;
        return (await (await pdf.blob()).slice(0, 5).text()) === '%PDF-';
      }, modelId),
    );
    stage = 'contrôle du cache et des accès réseau';
    await checkCache();
    assert(!blocked);
    await context.close();
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}
run().then(
  () => {
    console.log(
      'Recette mobile réussie. Cache de l’interface, fiche hors ligne, pose, chronomètre, photos avant et après déconnexion, signature, synchronisation et PDF vérifiés.',
    );
  },
  () => {
    // Le détail d’une exception du navigateur peut contenir des valeurs saisies ou des URL privées.
    console.error(`Échec de la recette mobile pendant l’étape « ${stage} ».`);
    process.exitCode = 1;
  },
);
