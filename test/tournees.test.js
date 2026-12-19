// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('../server');

const day = { date: '2099-02-04', userId: 'u1' };
const request = (ids, options) => ({ ...day, ids, start: '08:30', end: '17:30', limit: 5, ...options });
const base = { city: 'Chambéry', lat: 45.565, lng: 5.918 };
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const clock = ({ time }) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

async function fixture(t) {
  // Seul le client de test peut joindre le serveur local. Aucun appel de cartographie externe.
  const send = globalThis.fetch;
  const external = t.mock.method(globalThis, 'fetch', () => assert.fail('Requête externe inattendue.'));
  const server = createServer({ filename: ':memory:', demo: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.close();
    await once(server, 'close');
    assert.equal(external.mock.callCount(), 0);
  });
  function session() {
    let cookie;
    return async (path, body, status = 200, method = body === undefined ? 'GET' : 'POST') => {
      const headers = { origin, 'content-type': 'application/json' };
      if (cookie) headers.cookie = cookie;
      const res = await send(origin + '/api/' + path, { method, headers, body: JSON.stringify(body) });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      const data = await res.json();
      assert.equal(res.status, status, method + ' ' + path + ' → ' + JSON.stringify(data).slice(0, 200));
      return data;
    };
  }
  const boss = session(),
    tech = session();
  const { me } = await boss('state');
  await tech('demo', { id: day.userId });
  const site = async (n, fields = {}) =>
    (
      await boss('clients', {
        name: 'Site ' + n,
        city: 'Chambéry',
        zip: '73000',
        address: n + ' rue de test',
        contact: 'Contact confidentiel',
        maintenanceMinutes: 45,
        installationMinutes: 100,
        ...fields,
      })
    ).id;
  const visit = async (clientId, fields = {}) =>
    (
      await boss('jobs', {
        clientId,
        type: 'Maintenance',
        status: 'planned',
        userId: null,
        date: '2099-02-05',
        time: '09:00',
        notes: 'Consigne confidentielle',
        ...fields,
      })
    ).id;
  const jobs = async (ids) => (await boss('state')).jobs.filter((j) => ids.includes(j.id));
  const audit = async (action) =>
    (await boss('security/audit')).items.filter((e) => e.action === action && e.actor === me.id);
  return { boss, tech, site, visit, jobs, audit };
}

test('six sites à Chambéry et un à Albertville, cinq arrêts proches proposés sans réservation préalable', async (t) => {
  const { boss, tech, site, visit, jobs, audit } = await fixture(t);
  const far = await visit(await site(1, { city: 'Albertville', zip: '73200' }));
  const ids = [far];
  for (let n = 2; n <= 7; n++) ids.push(await visit(await site(n)));
  const before = await jobs(ids);
  assert.ok(before.every((j) => j.userId === null));
  const plan = await boss('routes/preview', request(ids));
  assert.ok(plan.token);
  assert.equal(plan.stops.length, 5);
  assert.equal(new Set(plan.stops.map((s) => s.clientId)).size, 5);
  for (const stop of plan.stops) {
    assert.ok(stop.proposed && ids.includes(stop.id) && stop.id !== far);
    assert.equal(stop.precision, 'city');
    assert.equal(stop.city, 'Chambéry');
    assert.equal(stop.date, day.date);
    assert.equal(stop.due, '2099-02-05');
  }
  assert.equal(plan.work, 5 * 45);
  assert.equal(plan.legs.length, 4);
  assert.ok(plan.km > 0 && plan.minutes > 0);
  assert.equal(plan.km, sum(plan.legs, 'km'));
  assert.equal(plan.minutes, sum(plan.legs, 'minutes'));
  for (const [i, leg] of plan.legs.entries()) {
    const a = plan.stops[i],
      b = plan.stops[i + 1];
    assert.equal(leg.from, a.id);
    assert.equal(leg.to, b.id);
    assert.ok(clock(a) + a.duration + leg.minutes <= clock(b));
  }
  assert.deepEqual(await jobs(ids), before);
  assert.deepEqual((await tech('routes/day', day)).stops, []);
  assert.deepEqual(await audit('affectation-tournee'), []);
  const { token } = plan;
  await tech('routes/apply', { token }, 403);
  const result = await boss('routes/apply', { token });
  assert.equal(result.count, 5);
  await boss('routes/apply', { token }, 409);
  const after = await jobs(ids);
  const log = await audit('affectation-tournee');
  assert.equal(log.length, 5);
  for (const j of before) {
    const updated = after.find((a) => a.id === j.id);
    const stop = plan.stops.find((s) => s.id === j.id);
    if (!stop) assert.deepEqual(updated, j);
    else {
      assert.equal(updated.version, j.version + 1);
      assert.equal(updated.userId, day.userId);
      assert.equal(updated.date, day.date);
      assert.equal(updated.time, stop.time);
      assert.ok(log.some((e) => e.resource === 'jobs' && e.target === j.id));
    }
  }
  const route = await tech('routes/day', day);
  assert.deepEqual(route, await boss('routes/day', day));
  assert.deepEqual(
    route.stops.map((s) => s.id),
    plan.stops.map((s) => s.id),
  );
  assert.deepEqual(route.legs, plan.legs);
  assert.equal(route.work, plan.work);
  assert.doesNotMatch(JSON.stringify(route), /confidenti|hourlyRate|contact|email|notes/);
});

test('la tournée personnelle reste privée et la configuration reste réservée au responsable', async (t) => {
  const { boss, tech, site, visit, audit } = await fixture(t);
  const id = await visit(await site(1));
  await boss('droits/assign', {
    id: day.userId,
    profile: 'chef',
    overrides: { creer_modifier_sites_clients: true },
    version: 0,
  });
  const settings = { mode: 'local', base, version: 0 };
  await tech('routes/settings', settings, 403);
  await tech('routes/search', { q: 'Rue de test' }, 403);
  await tech('routes/preview', request([id]), 403);
  await tech('routes/day', { ...day, userId: 'u2' }, 403);
  await tech('routes/day', { ...day, userId: 'u0' }, 403);
  assert.ok(!(await tech('state')).jobs.some((j) => j.id === id));
  await boss('routes/settings', { ...settings, mode: 'inconnu' }, 400);
  await boss('routes/settings', { ...settings, base: { ...base, lat: 100 } }, 400);
  const saved = await boss('routes/settings', settings);
  assert.equal(saved.version, 1);
  await boss('routes/settings', { ...settings, base: null }, 409);
  const proposal = await boss('routes/preview', request([id]));
  assert.equal(proposal.legs.length, 2);
  assert.equal(proposal.legs[0].from, 'base');
  assert.equal(proposal.legs[1].to, 'base');
  assert.ok(proposal.minutes > 0);
  await boss('routes/settings', { version: saved.version, mode: 'ign', base: null });
  await boss('routes/apply', { token: proposal.token }, 409);
  assert.equal((await audit('reglages-tournees')).length, 2);
});

test('les durées par site alimentent la proposition, une modification invalide le calcul', async (t) => {
  const { boss, tech, site, visit, jobs } = await fixture(t);
  const a = await site(1),
    b = await site(2);
  const fixed = await visit(a, { ...day, type: 'Installation', time: '11:00' });
  const pending = await visit(b);
  const assigned = await visit(b, { ...day, date: '2099-02-07' });
  const override = await visit(b, { duration: 35, date: '2099-03-08' });
  const proposal = await boss('routes/preview', request([pending]));
  assert.equal(proposal.work, 145);
  assert.equal(proposal.stops.find((j) => j.id === fixed).time, '11:00');
  assert.equal(proposal.stops.find((j) => j.id === fixed).duration, 100);
  assert.ok(proposal.legs.every((leg) => !leg.conflict));
  const saved = (await boss('state')).clients.find((c) => c.id === b);
  await boss('droits/assign', {
    id: day.userId,
    profile: 'chef',
    overrides: { creer_modifier_sites_clients: true },
    version: 0,
  });
  for (const patch of [{ maintenanceMinutes: 60 }, { installationMinutes: 60 }, { lat: 45.56, lng: 5.92 }])
    await tech('clients/' + b, { ...saved, ...patch }, 403, 'PUT');
  await boss('clients/' + b, { ...saved, maintenanceMinutes: 0 }, 400, 'PUT');
  await boss('clients/' + b, { ...saved, maintenanceMinutes: 65 }, 200, 'PUT');
  await boss('routes/apply', { token: proposal.token }, 409);
  const changed = await jobs([pending, assigned, override]);
  assert.equal(changed.find((j) => j.id === pending).duration, 65);
  assert.equal(changed.find((j) => j.id === assigned).duration, 45);
  assert.equal(changed.find((j) => j.id === override).duration, 35);
  const revised = await boss('routes/preview', request([pending]));
  assert.equal(revised.work, 165);
  await boss('routes/apply', { token: revised.token });
  assert.equal((await tech('routes/day', day)).work, 165);
});

test('aucune affectation partielle si un rendez-vous a été ajouté après la proposition', async (t) => {
  const { boss, site, visit, jobs, audit } = await fixture(t);
  const ids = [await visit(await site(1)), await visit(await site(2))];
  const before = await jobs(ids);
  const plan = await boss('routes/preview', request(ids));
  assert.equal(plan.stops.length, 2);
  await visit(await site(3), { ...day, time: plan.stops[1].time });
  await boss('routes/apply', { token: plan.token }, 409);
  assert.deepEqual(await jobs(ids), before);
  assert.deepEqual(await audit('affectation-tournee'), []);
});

test('sélection contrôlée, échéance unique par site et aucun jeton si le créneau est insuffisant', async (t) => {
  const { boss, site, visit, jobs } = await fixture(t);
  const clientId = await site(1);
  const first = await visit(clientId),
    second = await visit(clientId, { date: '2099-03-01' });
  const assigned = await visit(await site(2), { ...day, date: '2099-03-02' });
  for (const ids of [[], [first, first], [first, second], Array.from({ length: 31 }, (_, i) => 'q' + i)])
    await boss('routes/preview', request(ids), 400);
  await boss('routes/preview', request([assigned]), 409);
  for (const patch of [{ date: '2001-01-01' }, { end: '07:00' }, { limit: 11 }])
    await boss('routes/preview', request([first], patch), 400);
  const empty = await boss('routes/preview', request([first], { end: '09:00' }));
  assert.equal(empty.token, undefined);
  assert.ok(empty.reason);
  assert.equal(empty.stops.length, 0);
  assert.ok((await jobs([first, second])).every((j) => j.userId === null));
});

test('les échéances du contrat ne sortent pas de sa période et tiennent compte de la durée du site', async (t) => {
  const { boss, site, visit, jobs } = await fixture(t);
  const clientId = await site(1, { maintenanceMinutes: 75 });
  const { scheduled } = await boss('contracts', {
    clientId,
    number: 'SUIVI',
    automatic: true,
    visits: 1,
    amount: 350,
    start: '2099-02-01',
    end: '2099-02-28',
    firstVisit: '2099-02-15',
    visitDuration: 30,
  });
  assert.equal(scheduled.length, 1);
  for (const date of ['2099-01-31', '2099-03-01'])
    await boss('routes/preview', request(scheduled, { date }), 409);
  const plan = await boss('routes/preview', request(scheduled));
  assert.equal(plan.work, 75);
  assert.ok(plan.token);
  await visit(clientId, day);
  await boss('routes/preview', request(scheduled), 409);
  await boss('routes/apply', { token: plan.token }, 409);
  const [unassigned] = await jobs(scheduled);
  assert.equal(unassigned.userId, null);
  assert.equal(unassigned.date, '2099-02-15');
});

test('trajet inconnu et temps de route insuffisant sont signalés sur la tournée du technicien', async (t) => {
  const { boss, tech, site, visit } = await fixture(t);
  await visit(await site(1), { ...day, time: '09:00' });
  await visit(await site(2, { city: 'Albertville', zip: '73200' }), { ...day, time: '09:45' });
  const known = await tech('routes/day', day);
  assert.ok(known.legs[0].conflict);
  assert.ok(known.km > 0 && known.minutes > 0);
  const unknown = await site(3, { city: 'Commune fictive', zip: '00000' });
  await visit(unknown, { ...day, time: '14:00' });
  const partial = await tech('routes/day', day);
  assert.equal(partial.work, 135);
  assert.equal(partial.incomplete, true);
  assert.equal(partial.km, null);
  assert.equal(partial.minutes, null);
  assert.equal(partial.service, null);
  assert.equal(partial.legs[1].km, null);
  const candidate = await visit(await site(4));
  const preview = await boss('routes/preview', request([candidate]));
  assert.equal(preview.token, undefined);
  assert.ok(preview.reason);
});

test('la position GPS exige deux valeurs valides et ne suit pas une ancienne adresse', async (t) => {
  const { boss, site } = await fixture(t);
  const id = await site(1, { lat: 45.566, lng: 5.92, manualPosition: true });
  const get = async () => (await boss('state')).clients.find((c) => c.id === id);
  const before = await get();
  assert.equal(before.precision, 'manual');
  for (const patch of [
    { installationMinutes: 1.5 },
    { maintenanceMinutes: 1441 },
    { lat: 91 },
    { lat: null },
    { lng: -181 },
  ])
    await boss('clients/' + id, { ...before, ...patch }, 400, 'PUT');
  await boss('clients/' + id, { ...before, address: 'Autre voie' }, 200, 'PUT');
  const moved = await get();
  assert.equal(moved.lat, undefined);
  assert.equal(moved.lng, undefined);
  assert.equal(moved.installationMinutes, 100);
});

const personal = { lat: 45.618923, lng: 5.978317, country: 'FR' };
test('l’aller-retour personnel prime sur l’agence et l’amplitude inclut les créneaux libres', async (t) => {
  const { boss, tech, site, visit, audit } = await fixture(t);
  const account = async (id) => (await boss('state')).users.find((u) => u.id === id);
  const alice = await account(day.userId);
  await boss('routes/settings', { version: 0, base });
  await boss('users/u1', { ...alice, departure: { ...personal, address: 'Recherche éphémère' } }, 200, 'PUT');
  const current = await account('u1');
  const result = await boss('routes/departure/u1');
  assert.deepEqual(result, { version: current.version, point: personal });
  assert.deepEqual((await boss('state')).routing.personal, ['u1']);
  assert.equal((await tech('routes/day', day)).base, null);
  const first = await site(1);
  await visit(first, { ...day, time: '09:00' });
  await visit(await site(2), { ...day, time: '13:00', type: 'Installation' });
  const plan = await tech('routes/day', day);
  assert.deepEqual(await boss('routes/day', day), plan);
  assert.equal(plan.base.lat, personal.lat);
  assert.equal(plan.base.personal, true);
  assert.equal(plan.legs.length, 3);
  assert.equal(plan.legs.at(-1).to, 'base');
  assert.equal(plan.legs[0].from, 'base');
  assert.equal(plan.km, sum(plan.legs, 'km'));
  const start = 540 - plan.legs[0].minutes;
  const end = 780 + 100 + plan.legs[2].minutes;
  assert.deepEqual(plan.service, {
    start,
    end,
    span: end - start,
    idle: 195 - plan.legs[1].minutes,
    conflict: false,
  });
  assert.equal(plan.service.span, plan.work + plan.minutes + plan.service.idle);
  await visit(first, { ...day, userId: 'u2' });
  const other = await boss('routes/day', { ...day, userId: 'u2' });
  assert.equal(other.base.lat, base.lat);
  assert.equal(other.base.name, 'Agence');
  assert.equal(other.legs.length, 2);
  assert.notEqual(other.legs[0].km, plan.legs[0].km);
  await boss('droits/assign', {
    id: 'u1',
    profile: 'chef',
    overrides: { voir_planning_equipe: true },
    version: 0,
  });
  for (const id of ['u1', 'u2']) {
    await tech('routes/departure/' + id, undefined, 403);
    await tech('users/' + id, { ...(await account(id)), departure: personal }, 403, 'PUT');
  }
  await tech('routes/day', { ...day, userId: 'u2' }, 403);
  for (const data of [
    await boss('state'),
    await tech('state'),
    await tech('tournee?day=' + day.date),
    await boss('security/audit'),
    other,
  ]) {
    assert.doesNotMatch(JSON.stringify(data), /45\.618923|5\.978317|Recherche éphémère/);
  }
  assert.equal((await audit('depart-personnel'))[0].target, 'u1');
  await boss('users/u1', { ...current, phone: '1234' }, 200, 'PUT');
  assert.deepEqual((await boss('routes/departure/u1')).point, personal);
  await boss('users/u1', { ...current, departure: null }, 409, 'PUT');
  await boss('users/u1', { ...(await account('u1')), departure: null }, 200, 'PUT');
  assert.equal((await tech('routes/day', day)).base.name, 'Agence');
  assert.equal((await audit('depart-retire')).length, 1);
  await boss('routes/settings', { version: 1, base: null });
  const plain = await tech('routes/day', day);
  assert.equal(plain.base, null);
  assert.equal(plain.service.start, 540);
  assert.equal(plain.service.end, 880);
});

test('la proposition tient dans la plage domicile compris et doit être recalculée en cas de déménagement', async (t) => {
  const { boss, site, visit } = await fixture(t);
  const user = async () => (await boss('state')).users.find((u) => u.id === 'u1');
  const change = async (departure) => boss('users/u1', { ...(await user()), departure }, 200, 'PUT');
  const id = await visit(await site(1));
  assert.ok((await boss('routes/preview', request([id], { end: '09:15' }))).token);
  await change(personal);
  assert.equal((await boss('routes/preview', request([id], { end: '09:15' }))).token, undefined);
  const plan = await boss('routes/preview', request([id]));
  assert.ok(plan.token);
  assert.equal(plan.base.personal, true);
  assert.equal(plan.service.start, 510);
  assert.equal(clock(plan.stops[0]), 510 + plan.legs[0].minutes);
  assert.equal(plan.service.span, 45 + plan.minutes);
  assert.ok(plan.service.end <= 1050);
  const early = plan.service.end - 1;
  const end = [Math.floor(early / 60), early % 60].map((n) => String(n).padStart(2, '0')).join(':');
  assert.equal((await boss('routes/preview', request([id], { end }))).token, undefined);
  await change({ ...personal, lat: 45.52 });
  await boss('routes/apply', { token: plan.token }, 409);
  const revised = await boss('routes/preview', request([id]));
  await boss('routes/apply', { token: revised.token });
  const saved = await boss('routes/day', day);
  assert.deepEqual(saved.service, revised.service);
  assert.equal(saved.km, revised.km);
});

test('création, validation et effacement du point personnel à la désactivation et à la suppression', async (t) => {
  const { boss, audit } = await fixture(t);
  const { id } = await boss('users', {
    name: 'Test',
    email: 'depart@example.org',
    password: require('node:crypto').randomUUID(),
    departure: personal,
    informed: true,
  });
  const user = async () => (await boss('state')).users.find((u) => u.id === id);
  const created = await user();
  assert.deepEqual((await boss('routes/departure/' + id)).point, personal);
  for (const departure of [
    true,
    {},
    { lat: 12 },
    { ...personal, lat: -91 },
    { ...personal, lng: '10' },
    { ...personal, country: 'x!' },
  ]) {
    await boss('users/' + id, { ...created, departure }, 400, 'PUT');
  }
  assert.deepEqual(await user(), created);
  await boss('users/' + id, { ...created, active: false }, 200, 'PUT');
  assert.deepEqual((await boss('state')).routing.personal, []);
  await boss('routes/departure/' + id, undefined, 404);
  await boss('users/' + id, { ...(await user()), active: true }, 200, 'PUT');
  assert.equal((await boss('routes/departure/' + id)).point, null);
  await boss('users/' + id, { ...(await user()), departure: personal }, 200, 'PUT');
  await boss('users/' + id, { version: (await user()).version }, 200, 'DELETE');
  assert.deepEqual((await boss('state')).routing.personal, []);
  assert.equal((await audit('depart-retire')).length, 2);
});
