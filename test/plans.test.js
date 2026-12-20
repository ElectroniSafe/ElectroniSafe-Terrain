// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { state, today } = require('../lib/business');
const { prepare } = require('../lib/tournee');
const { service } = require('../lib/plans');
const seed = require('../seed');

function image(width = 10, height = 10) {
  const comment = Buffer.from('Position à supprimer');
  const bytes = Buffer.concat([
    Buffer.from([255, 216, 255, 225, 0, comment.length + 2]),
    comment,
    Buffer.from([
      255,
      192,
      0,
      8,
      8,
      height >> 8,
      height & 255,
      width >> 8,
      width & 255,
      1,
      255,
      218,
      0,
      2,
      255,
      217,
    ]),
  ]);
  return 'data:image/jpeg;base64,' + bytes.toString('base64');
}
function setup(t) {
  const db = store(':memory:', seed);
  t.after(() => db.db.close());
  const admin = db.get('users', 'u0'),
    tech = db.get('users', 'u2'),
    other = db.get('users', 'u3');
  const logs = [];
  const route = service({
    database: db,
    signedIn: (req) => req.user,
    security: { log: (u, ...args) => logs.push([u.id, ...args]) },
  });
  async function call(user, path = 'site/c1', body, method = body ? 'PUT' : 'GET') {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, {
      method,
      user,
      url: '/api/plans/' + path,
      headers: {
        'content-type': 'application/json',
        'content-length': body ? Buffer.byteLength(JSON.stringify(body)) : 0,
      },
    });
    let result;
    const headers = {};
    await route(
      req,
      {
        setHeader(k, v) {
          headers[k] = v;
        },
        writeHead(status, h) {
          assert.equal(status, 200);
          Object.assign(headers, h);
        },
        end(data) {
          result = headers['Content-Type'] === 'image/jpeg' ? { headers, bytes: data } : JSON.parse(data);
        },
      },
      req.url.split('?')[0],
    );
    return result;
  }
  const create = () => call(admin, 'site/c1', { rev: '', image: image() });
  const grant = (rev, granted = true, userId = tech.id) =>
    call(admin, 'site/c1/acces', { rev, userId, granted });
  return { admin, tech, other, db, call, logs, create, grant };
}

test('aucune fuite du plan, opt-in individuel et révocation sur chaque lecture', async (t) => {
  const { admin, tech, other, db, call, logs, create, grant } = setup(t);
  const saved = await create();
  assert.deepEqual((await call(admin, 'liste')).sites, ['c1']);
  assert.deepEqual((await call(tech, 'liste')).sites, []);
  await assert.rejects(call(tech), { status: 403 });
  await assert.rejects(call(tech, 'site/c1/image'), { status: 403 });
  const allowed = await grant(saved.rev);
  const file = await call(tech, 'site/c1/image');
  assert.doesNotMatch(file.bytes.toString(), /Position/);
  assert.equal(file.headers['Cache-Control'], 'private, no-store');
  assert.equal(file.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(file.headers['Cross-Origin-Resource-Policy'], 'same-origin');
  assert.deepEqual((await call(tech, 'liste')).sites, ['c1']);
  assert.equal((await call(tech)).grants, undefined);
  await assert.rejects(call(other, 'site/c1/image'), { status: 403 });
  await assert.rejects(call(tech, 'site/c1/acces', { rev: allowed.rev, userId: other.id, granted: true }), {
    status: 403,
  });
  await assert.rejects(call(tech, 'site/c1', { rev: allowed.rev, image: image() }), { status: 403 });
  await assert.rejects(call(tech, 'site/c1/points', { rev: allowed.rev, points: [] }), { status: 403 });
  await assert.rejects(call(tech, 'site/c1', { rev: allowed.rev }, 'DELETE'), { status: 403 });
  const j = db.get('jobs', 'j002');
  for (const scope of [state(db, tech, false), state(db, admin, false), prepare(db, tech, j.date)])
    assert.doesNotMatch(
      JSON.stringify(scope),
      /site_plans|plan_access|\/api\/plans|data:image\/jpeg|Position à supprimer/,
    );
  await grant(allowed.rev, false);
  await assert.rejects(call(tech, 'site/c1/image'), { status: 403 });
  await assert.rejects(call(tech), { status: 403 });
  assert.ok(logs.some(([, event]) => event === 'plan-vu'));
  assert.ok(logs.some(([, event]) => event === 'plan-retire'));
});
test('les repères sont bornés et liés aux seuls équipements actifs du site, versions concurrentes bloquées', async (t) => {
  const { db, admin, call, create } = setup(t);
  const { rev } = await create();
  const point = { equipmentId: 'e1-1', x: 2000, y: 10000 };
  const invalid = [
    { ...point, x: -1 },
    { ...point, y: 10001 },
    { ...point, x: 12.4 },
    { ...point, equipmentId: 'e2-1' },
  ];
  for (const p of invalid)
    await assert.rejects(call(admin, 'site/c1/points', { rev, points: [p] }), { status: 400 });
  await assert.rejects(call(admin, 'site/c1/points', { rev, points: [point, point] }), { status: 400 });
  const next = await call(admin, 'site/c1/points', { rev, points: [{ ...point, note: 'injecté' }] });
  assert.deepEqual((await call(admin)).points, [point]);
  await assert.rejects(call(admin, 'site/c1/points', { rev, points: [] }), { status: 409 });
  await assert.rejects(call(admin, 'site/c1/image?rev=' + rev), { status: 409 });
  await call(admin, 'site/c1/image?rev=' + next.rev);
  const e = db.get('equipment', point.equipmentId);
  db.update('equipment', e.id, { ...e, retiredOn: today() });
  assert.deepEqual((await call(admin)).points, []);
  await assert.rejects(call(admin, 'site/c1/points', { rev: next.rev, points: [point] }), { status: 400 });
});
test('la permission explicite seule ne donne pas accès au site et une désactivation révoque le plan', async (t) => {
  const { db, tech, admin, call, create, grant } = setup(t);
  await grant((await create()).rev);
  for (const j of db.where('SELECT * FROM jobs WHERE userId=? AND clientId=?', tech.id, 'c1'))
    db.update('jobs', j.id, { ...j, status: 'done' });
  await assert.rejects(call(tech), { status: 403 });
  await assert.rejects(call(tech, 'site/c1/image'), { status: 403 });
  assert.deepEqual((await call(tech, 'liste')).sites, []);
  db.update('users', tech.id, { ...tech, active: false });
  assert.deepEqual((await call(admin)).grants, []);
  await assert.rejects(call(tech, 'liste'), { status: 403 });
  await assert.rejects(grant((await call(admin)).rev), { status: 400 });
});
test('contrôle des images et suppression automatique des repères et accès au remplacement ou à l’archivage', async (t) => {
  const { db, tech, admin, call, create, grant } = setup(t);
  for (const invalid of ['data:image/svg+xml,<svg/>', image(2049), image(10, 3000), image(0)])
    await assert.rejects(call(admin, 'site/c1', { rev: '', image: invalid }), { status: 400 });
  const allowed = await grant((await create()).rev);
  const points = await call(admin, 'site/c1/points', {
    rev: allowed.rev,
    points: [{ equipmentId: 'e1-1', x: 50, y: 0 }],
  });
  await assert.rejects(call(admin, 'site/c1', { rev: points.rev, image: image(4096) }), { status: 400 });
  assert.equal((await call(tech)).points.length, 1);
  const replaced = await call(admin, 'site/c1', { rev: points.rev, image: image() });
  assert.deepEqual(await call(admin), { rev: replaced.rev, grants: [], points: [] });
  await assert.rejects(call(tech), { status: 403 });
  await call(admin, 'site/c1', { rev: replaced.rev }, 'DELETE');
  assert.equal((await call(admin)).rev, '');
  await grant((await create()).rev);
  db.update('clients', 'c1', { ...db.get('clients', 'c1'), archivedOn: today() });
  for (const table of ['site_plans', 'plan_access'])
    assert.equal(db.db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 0);
  await assert.rejects(call(admin, 'site/c1/image'), { status: 403 });
});
