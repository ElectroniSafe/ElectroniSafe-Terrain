// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const tour = require('../public/mobile');
function sample() {
  const job = {
    id: 'j1',
    status: 'planned',
    date: '2026-01-03',
    time: '09:00',
    clientId: 'c1',
    userId: 't1',
    type: 'Installation',
    lines: [],
    hourlyRate: 5,
    version: 2,
    summary: '',
    next: '',
  };
  return {
    me: { role: 'tech', id: 't1' },
    demo: false,
    jobs: [
      job,
      { ...job, id: 'j2', userId: 't2' },
      { ...job, id: 'j3', date: '2026-01-02' },
      { ...job, id: 'j4', status: 'done' },
    ],
    clients: [{ id: 'c1', name: 'Site test', version: 3, email: 'foo@example.org' }],
    equipment: [
      { id: 'e1', clientId: 'c1', name: 'Sirène', version: 1 },
      { id: 'e2', clientId: 'c2', version: 1 },
    ],
  };
}
test('tournée du jour limitée aux visites ouvertes du technicien', () => {
  const state = sample();
  const copy = tour.prepare(state, '2026-01-03');
  assert.equal(copy.items.length, 1);
  assert.equal(copy.items[0].job.id, 'j1');
  assert.equal(copy.items[0].job.hourlyRate, undefined);
  assert.equal(copy.items[0].site.email, undefined);
  assert.deepEqual(
    copy.items[0].equipment.map((e) => e.id),
    ['e1'],
  );
  state.me.role = 'admin';
  assert.throws(() => tour.prepare(state, '2026-01-03'));
});
test('coffre local authentifié, sans adresse ou photo en clair', async () => {
  const data = tour.prepare(sample(), '2026-01-03');
  data.items[0].job.lines.push({ equipmentId: 'e1', photos: ['photo-fictive'] });
  const pass = randomUUID(),
    salt = tour.random(16),
    key = await tour.derive(pass, salt);
  const record = await tour.seal(data, key, salt),
    next = await tour.seal(data, key, salt);
  assert(!key.extractable);
  assert.notDeepEqual(record.iv, next.iv);
  assert.notDeepEqual(record.encrypted, next.encrypted);
  assert.deepEqual(Object.keys(record).sort(), ['encrypted', 'iv', 'rev', 'salt']);
  assert.deepEqual((await tour.open(record, pass)).data, data);
  await assert.rejects(tour.open(record, randomUUID()));
  new Uint8Array(record.encrypted)[1] ^= 1;
  await assert.rejects(tour.open(record, pass));
});
test('envoi explicite, sans changement de statut, sans fusion à l’aveugle', () => {
  const state = sample(),
    data = tour.prepare(state, '2026-01-03'),
    item = data.items[0];
  assert.throws(() => tour.upload(data, item, state));
  item.job.summary = 'Essai';
  item.job.lines.push({ equipmentId: 'e1', action: 'Essai', battery: false, photos: [] });
  item.dirty = true;
  const payload = tour.upload(data, item, state);
  assert.equal(payload.status, 'planned');
  assert.equal(payload.offlineActor, 't1');
  assert.equal(payload.version, 2);
  assert.equal(payload.summary, 'Essai');
  for (const change of [
    (s) => (s.me = null),
    (s) => (s.me.id = 't2'),
    (s) => (s.me.role = 'admin'),
    (s) => (s.demo = true),
    (s) => (s.jobs[0].userId = 't2'),
    (s) => (s.jobs[0].status = 'done'),
    (s) => s.jobs[0].version++,
    (s) => s.clients[0].version++,
    (s) => s.equipment[0].version++,
    (s) => (s.equipment = []),
  ]) {
    const different = structuredClone(state);
    change(different);
    assert.throws(() => tour.upload(data, item, different));
  }
});
test('service worker limité aux fichiers statiques publiés, sans requêtes ni URL signées', () => {
  const source = fs.readFileSync(join(__dirname, '../public/sw.js'), 'utf8');
  const origin = 'https://terrain.example.org';
  const accepts = vm.runInNewContext(source + '\n(request)=>isStatic(request)', {
    self: { location: { origin }, addEventListener() {} },
    URL,
  });
  for (const path of [
    '/',
    '/index.html',
    '/mobile.js',
    '/mobile.css',
    '/manifest.webmanifest',
    '/vendor/scanner.js',
    '/temps.js',
  ]) {
    assert(accepts({ method: 'GET', url: origin + path }));
    assert(!accepts({ method: 'POST', url: origin + path }));
  }
  for (const path of [
    '/api/state',
    '/api/photos/1',
    '/api/state.json',
    '/facture.pdf',
    '/rapport.html',
    '/?secret=' + randomUUID(),
    '/index.html?token=' + randomUUID(),
    '/source.tar.gz',
    '/photos/client.jpg',
    '/public/secret.key',
  ]) {
    assert(!accepts({ method: 'GET', url: origin + path }));
  }
  assert(!accepts({ method: 'GET', url: 'https://example.net/mobile.js' }));
});
test('manifeste installable et images déclarées aux bonnes dimensions', () => {
  const dir = join(__dirname, '../public/');
  const manifest = JSON.parse(fs.readFileSync(join(dir, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((i) => i.sizes === `${size}x${size}` && i.purpose === 'any');
    const bytes = fs.readFileSync(join(dir, icon.src));
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
});
test('lecteur local, extraction du numéro, rejet des liens et caractères de contrôle', () => {
  const z = require('../public/vendor/scanner');
  assert.equal(typeof z.MultiFormatReader, 'function');
  assert.equal(tour.cleanSerial('S/N: 109-7A'), '109-7A');
  assert.equal(tour.cleanSerial('0000007'), '0000007');
  assert.equal(tour.cleanSerial('https://example.org'), '');
  assert.equal(tour.cleanSerial('SN-00\nSN-11'), '');
  assert.equal(tour.cleanSerial('a'.repeat(181)), '');
});

function sessionMobile() {
  const events = {},
    messages = [],
    calls = [];
  const previous = { me: { id: randomUUID() }, jobs: [] };
  const doc = { hidden: false };
  const modal = {
    open: true,
    innerHTML: 'Fiche de test',
    close() {
      this.open = false;
    },
    addEventListener() {},
  };
  const app = {
    content: 'Planning',
    replaceChildren() {
      this.content = '';
    },
  };
  const env = {
    document: {
      documentElement: doc,
      addEventListener() {},
      querySelector: (selector) => (selector === '#modal' ? modal : app),
      activeElement: { tagName: 'INPUT' },
    },
    window: {
      addEventListener(name, fn) {
        events[name] = fn;
      },
      TerrainMobile: {
        endSession: async () => {
          calls.push('verrouillage');
        },
      },
    },
    BroadcastChannel: class {
      constructor() {
        events.channel = this;
      }
      postMessage(value) {
        messages.push(value);
      }
    },
    setInterval() {},
    location: {
      reload() {
        calls.push('rechargement');
      },
    },
    previous,
    draft: {},
    clearTimeout,
    fetch: async (target) => {
      calls.push(target);
      return { ok: true, json: async () => ({ me: null, jobs: [] }) };
    },
  };
  vm.createContext(env);
  const run = (script) => vm.runInContext(script, env);
  run(fs.readFileSync(join(__dirname, '../public/app.js'), 'utf8'));
  run('db = previous; editing = true');
  function locked() {
    assert.equal(doc.hidden, true);
    assert.equal(modal.open, false);
    assert.equal(modal.innerHTML, '');
    assert.equal(app.content, '');
    assert.equal(run('db'), null);
    assert.equal(run('editing'), false);
    assert.equal(env.draft, null);
    assert.deepEqual(calls.slice(-2), ['verrouillage', 'rechargement']);
  }
  return { events, calls, run, messages, doc, locked };
}
test('déconnexion confirmée, fermeture des vues et signal sans donnée personnelle', async () => {
  const { run, calls, messages, locked } = sessionMobile();
  await run("action('logout')");
  assert.deepEqual(calls, ['/api/logout', 'verrouillage', 'rechargement']);
  assert.deepEqual(messages, ['logout']);
  locked();
});
test('un autre onglet et une page restaurée depuis l’historique ne réaffichent pas le dossier', async () => {
  for (const reason of ['onglet', 'historique']) {
    const { events, messages, doc, locked } = sessionMobile();
    if (reason === 'onglet') events.channel.onmessage({ data: 'logout' });
    else {
      events.pagehide({ persisted: true });
      assert.equal(doc.hidden, true);
      events.pageshow({ persisted: true });
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(messages, []);
    locked();
  }
});
test('session expirée détectée même avec une fiche en cours de saisie', async () => {
  const { calls, run, locked } = sessionMobile();
  await run('refresh()');
  assert.equal(calls[0], '/api/state');
  locked();
});

test('la copie des photos accepte seulement les références de la visite et refuse un téléchargement incomplet', async () => {
  const data = tour.prepare(sample(), '2026-01-03'),
    item = data.items[0];
  const ref = '/api/photos/' + randomUUID();
  const bytes = new Uint8Array([255, 216, 1, 2, 255, 217]);
  item.dirty = true;
  item.ticket = randomUUID();
  item.job.lines.push({ equipmentId: 'e1', photos: [ref] });
  await assert.rejects(tour.reviewDigest(item), /manquante/);
  await assert.rejects(
    tour.collectProofs(data, async () => new Uint8Array([1, 2])),
    /illisible/,
  );
  assert.equal(item.proofs, undefined);
  await tour.collectProofs(data, async (url) => {
    assert.equal(url, ref);
    return bytes;
  });
  assert.equal(
    tour.photoSource(item, ref),
    'data:image/jpeg;base64,' + Buffer.from(bytes).toString('base64'),
  );
  assert.deepEqual(tour.bundle(item).lines[0].photos, [ref]);
  assert.equal(tour.bundle(item).proofs, undefined);
  assert.ok(await tour.reviewDigest(item));
  for (const invalid of [
    'https://exemple.invalid/image',
    '/api/photos/../state',
    '/api/plans/site/id/image',
  ]) {
    item.job.lines[0].photos = [invalid];
    await assert.rejects(
      tour.collectProofs(data, () => assert.fail('Aucune lecture externe attendue')),
      /Référence/,
    );
  }
});
test('un ancien brouillon ne peut pas faire signer un remplacement masqué', async () => {
  const item = tour.prepare(sample(), '2026-01-03').items[0];
  item.job.lines.push({ equipmentId: 'e1', photos: [], replacement: { description: 'Remplacement prévu' } });
  await assert.rejects(tour.reviewDigest(item), /nouvelle tournée/);
});

test('fiche constructeur du parc lisible hors ligne sans lien actif, avec trois durées distinctes', () => {
  const js = fs.readFileSync(join(__dirname, '../public/bibliotheque.js'), 'utf8');
  const esc = (v) =>
    String(v || '')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  const ui = vm.runInNewContext(js + '\nBibliotheque', {
    esc,
    join: (...items) => items.map(esc).join(' · '),
    URL,
  });
  const model = {
    id: 'a',
    library: { active: false },
    sheet: { description: 'Diagnostic <script>test</script>', url: 'https://example.invalid/fiche' },
    power: [
      {
        ref: 'AA',
        kind: 'pile',
        qty: 2,
        months: 12,
        autonomyMonths: 25,
        replacementMonths: 18,
        source: 'Notice fictive',
      },
    ],
  };
  const device = { catalogId: 'a', power: [{ ref: 'AA', kind: 'pile', months: 6 }] };
  assert.equal(ui.active(model), false);
  assert.equal(ui.reader([model]), '');
  const detail = ui.forDevice(device, [model], true);
  assert.match(detail, /6 mois/);
  assert.match(detail, /25 mois/);
  assert.match(detail, /18 mois/);
  assert.match(detail, /Notice fictive/);
  assert.match(detail, /désactivée/);
  assert.doesNotMatch(detail, /<a |<script>/);
  assert.match(ui.forDevice(device, [model]), /rel="noopener noreferrer"/);
  model.sheet.url = 'http://example.invalid';
  assert.doesNotMatch(ui.forDevice(device, [model]), /<a /);
});
