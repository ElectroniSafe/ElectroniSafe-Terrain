// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { inflateSync } = require('node:zlib');
const { store } = require('../lib/store');
const { mutate, state } = require('../lib/business');
const { createPdf } = require('../lib/rapports');
const { service, snapshot } = require('../lib/marque');
const { ink } = require('../public/marque');
// Un pixel gris JPEG séquentiel, généré en mémoire avec une table de quantification paramétrable.
function image({ width = 1, height = 1, meta = false, quality = 1, tail = [] } = {}) {
  const block = (tag, data) => [255, tag, 0, data.length + 2, ...data];
  const table = (kind) => block(0xc4, [kind, 1, ...Array(15).fill(0), 0]);
  return Buffer.from([
    255,
    216,
    ...(meta ? block(0xe1, [65, 66, 67, 68]) : []),
    ...block(0xdb, [0, ...Array(64).fill(quality)]),
    ...block(0xc0, [8, height >> 8, height % 256, width >> 8, width % 256, 1, 1, 17, 0]),
    ...table(0),
    ...table(16),
    ...block(0xda, [1, 1, 0, 0, 63, 0]),
    63,
    ...tail,
    255,
    217,
  ]);
}
const data = (opts) => 'data:image/jpeg;base64,' + image(opts).toString('base64');
const color = '#123456';
function fixture(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  s.set('company', 'Société test');
  const customerId = s.insert('customers', { name: 'Compte test' });
  s.insert('clients', { customerId, name: 'Site test', address: 'Adresse test' }, 's1');
  for (const id of ['admin', 't1', 't2'])
    s.insert('users', { name: 'Compte ' + id, role: id === 'admin' ? 'admin' : 'tech', active: true }, id);
  const log = [];
  const route = service({
    database: s,
    signedIn: (req) => s.get('users', req.userId),
    security: { log: (...fields) => log.push(fields) },
  });
  async function request(action, body, userId = 'admin') {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'content-type': 'application/json' };
    req.method = body ? 'POST' : 'GET';
    req.userId = userId;
    let result, headers;
    const res = {
      writeHead(status, h) {
        assert.equal(status, 200);
        headers = h;
      },
      end(v) {
        result = Buffer.isBuffer(v) ? { headers, bytes: v } : JSON.parse(v);
      },
    };
    await route(req, res, '/api/marque/' + action);
    return result;
  }
  const save = async (fields = {}) =>
    request('save', { version: (await request('state')).version, color, ...fields });
  function close() {
    const job = {
      clientId: 's1',
      date: '2020-05-04',
      time: '10:00',
      type: 'Maintenance',
      duration: 60,
      userId: 't1',
      summary: 'Terminé',
      status: 'done',
      lines: [],
      snapshot: { brand: { color: '#ff0000' } },
    };
    const { id } = s.atomic(() => mutate(s, s.get('users', 'admin'), 'jobs', 'POST', null, job));
    return s.get('jobs', id);
  }
  const count = () => s.db.prepare('SELECT count(*) n FROM report_logos').get().n;
  return { request, save, s, log, close, count };
}
test('Réglages et logo courant réservés au responsable, contrôle concurrent et retrait des métadonnées', async (t) => {
  const { request, save, s, log, count } = fixture(t);
  assert.equal(snapshot(s), undefined);
  await assert.rejects(request('state', undefined, 't1'), { status: 403 });
  await assert.rejects(request('save', { version: 0, color }, 't1'), { status: 403 });
  await assert.rejects(request('logo/current'), { status: 404 });
  const initial = await save({ color: '#ABCDEF', logo: data({ meta: true }) });
  assert.equal(initial.color, '#abcdef');
  assert.equal(initial.logo, true);
  assert.equal(count(), 1);
  assert.ok(snapshot(s).ink !== initial.color);
  const { bytes, headers } = await request('logo/current');
  assert.deepEqual(bytes, image());
  assert.equal(headers['Content-Type'], 'image/jpeg');
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(JSON.stringify(initial).includes('base64'), false);
  assert.equal(JSON.stringify(log).includes('base64'), false);
  assert.equal(log[0][1], 'marque-rapport');
  await assert.rejects(request('logo/current', undefined, 't2'), { status: 403 });
  await assert.rejects(save({ version: 0 }), { status: 409 });
  await save({ color });
  assert.deepEqual((await request('logo/current')).bytes, image());
  await save({ logo: null });
  assert.equal(count(), 0);
  assert.equal(snapshot(s).color, color);
});
test('Refus des couleurs injectées, images non JPEG, dimensions excessives et données ajoutées après le premier scan', async (t) => {
  const { save, count, s } = fixture(t);
  for (const invalid of ['#ff', 'red', '#ffffff;display:none', false, null, {}, '012345'])
    await assert.rejects(save({ color: invalid }), { status: 400 });
  for (const logo of [
    'data:image/svg+xml,<svg/>',
    'data:image/jpeg;base64,ZZ',
    data() + '!!',
    data({ width: 721 }),
    data({ height: 241 }),
    data({ height: 0 }),
    data({ tail: [255, 225, 0, 2] }),
    {},
    false,
  ])
    await assert.rejects(save({ logo }), { status: 400 });
  await assert.rejects(save({ logo: 'data:image/jpeg;base64,' + '0'.repeat(240 * 1024 + 4) }), {
    status: 413,
  });
  assert.equal(count(), 0);
  assert.equal(snapshot(s), undefined);
});
test('Logo et couleur figés à la clôture, y compris dans la vue technicien, accès aux images par rapport', async (t) => {
  const { save, s, request, close } = fixture(t);
  const legacy = close();
  assert.equal(legacy.snapshot.brand, undefined);
  await save({ logo: data() });
  const job = close();
  assert.equal(job.snapshot.brand.color, color);
  const tech = state(s, s.get('users', 't1'), false);
  assert.deepEqual(tech.jobs.find((j) => j.id === job.id).snapshot.brand, job.snapshot.brand);
  assert.equal(JSON.stringify(tech).includes(image().toString('base64')), false);
  await save({ color: '#ff5500', logo: data({ quality: 2 }) });
  const next = close();
  assert.notEqual(job.snapshot.brand.logoId, next.snapshot.brand.logoId);
  assert.deepEqual((await request('logo/' + job.id, undefined, 't1')).bytes, image());
  assert.deepEqual((await request('logo/' + next.id)).bytes, image({ quality: 2 }));
  await assert.rejects(request('logo/' + job.id, undefined, 't2'), { status: 403 });
  await assert.rejects(request('logo/' + legacy.id), { status: 404 });
  s.update('jobs', job.id, { ...job, archivedOn: '2025-01-01' });
  await assert.rejects(request('logo/' + job.id, undefined, 't1'), { status: 403 });
  assert.deepEqual((await request('logo/' + job.id)).bytes, image());
});
test('Mêmes octets dans le PDF et l’aperçu, ancien rendu sans logo et couleur du filet personnalisée', async (t) => {
  const { save, s, close } = fixture(t);
  const legacy = close();
  await save({ color: '#ff0000', logo: data() });
  const job = close();
  await save({ reset: true });
  const plain = await createPdf(s.db, legacy, null, false);
  const custom = await createPdf(s.db, job, null, false);
  assert.equal(plain.includes(image()), false);
  assert.ok(custom.includes(image()));
  const streams = [...custom.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)];
  const operators = streams
    .flatMap(([, v]) => {
      try {
        return [inflateSync(Buffer.from(v, 'latin1')).toString()];
      } catch {
        return [];
      }
    })
    .join('');
  assert.match(operators, /1 0 0 (?:SCN|RG)/);
  assert.equal(ink(color), color);
  assert.equal(ink('#ffffff'), '#757575');
});
test('Une seule copie par image et suppression au retrait du dernier rapport lié', async (t) => {
  const { save, close, count, s } = fixture(t);
  await save({ logo: data() });
  const first = close(),
    second = close();
  await save({ logo: data({ meta: true }) });
  assert.equal(count(), 1);
  await save({ logo: data({ quality: 2 }) });
  assert.equal(count(), 2);
  await save({ reset: true });
  assert.equal(count(), 1);
  s.remove('jobs', first.id);
  assert.equal(count(), 1);
  s.remove('jobs', second.id);
  assert.equal(count(), 0);
});
test('L’aperçu applique la teinte archivée et référence le logo via le rapport autorisé', () => {
  const { runInNewContext } = require('node:vm');
  const { readFileSync } = require('node:fs');
  let logo;
  const header = {
    style: {},
    querySelector: () => ({
      prepend: (element) => {
        logo = element;
      },
    }),
  };
  const title = { style: {} };
  const sheet = { querySelector: () => header, querySelectorAll: () => [title] };
  const source = readFileSync(require.resolve('../public/marque'), 'utf8');
  const browser = runInNewContext(source + '\nMarque;', {
    document: { createElement: () => ({ style: {} }) },
  });
  browser.decorate(sheet, { snapshot: {} });
  assert.equal(logo, undefined);
  browser.decorate(sheet, {
    id: 'j1',
    snapshot: { brand: { color: '#ffffff', ink: '#757575', logoId: 'hidden' } },
  });
  assert.equal(logo.src, '/api/marque/logo/j1');
  assert.equal(header.style.borderBottomColor, '#ffffff');
  assert.equal(title.style.color, '#757575');
});
