// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { service, budgets, published } = require('../lib/chantiers');
const { mutate, today } = require('../lib/business');
const { plus } = require('../lib/conservation');
const { records } = require('../lib/dossiers');
const e = require('../lib/etudes');
function setup(t) {
  const s = store(':memory:', () => ({
    company: 'FICTIF',
    users: ['u0', 'u1', 'u2', 'u3'].map((id) => ({
      id,
      name: id,
      role: id === 'u0' ? 'admin' : 'tech',
      active: true,
    })),
  }));
  s.extensions = true;
  s.suite = true;
  const admin = s.get('users', 'u0'),
    log = [];
  const route = service({
    database: s,
    signedIn: (req) => s.get('users', req.actor),
    security: { log: (...args) => log.push(args) },
  });
  t.after(() => s.db.close());
  const site = (name) =>
    mutate(s, admin, 'clients', 'POST', null, { name, address: 'Adresse fictive', city: 'Ville' }).id;
  const a = site('A'),
    b = site('B');
  const model = (name) =>
    s.insert('catalog', { name, kind: 'Alarme', model: 'FICTIF-' + name, brand: 'FICTIF', power: [] });
  const m = model('A'),
    other = model('B');
  async function call(key, body, user = 'u0') {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = Object.assign(Readable.from(body ? [bytes] : []), {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
      actor: user,
    });
    let result;
    await route(
      req,
      {
        writeHead() {},
        end(data) {
          result = JSON.parse(data);
        },
      },
      '/api/chantiers/' + key,
    );
    return result;
  }
  const plan = {
    width: 1000,
    height: 500,
    meters: 20,
    scale: [
      { x: 0, y: 0 },
      { x: 10000, y: 0 },
    ],
    cables: [
      {
        label: 'Ligne',
        path: [
          { x: 0, y: 0 },
          { x: 0, y: 5000 },
        ],
        rise: 1,
        reserve: 2,
      },
    ],
  };
  const item = {
    modelId: m,
    x: 1000,
    y: 1000,
    minutes: 20,
    prep: 10,
    config: 15,
    price: 200,
    extras: [{ label: 'Support', price: 25, qty: 2 }],
  };
  const design = {
    title: 'Implantation',
    building: 'Bâtiment',
    level: 'RDC',
    plan,
    zones: [{ label: 'Entrée', visited: false }],
    items: [item],
  };
  const study = async () => {
    const { id } = await call('study', { clientId: a, data: design });
    return call('study/' + id);
  };
  const quoteBody = (x, number, extra = {}) => ({
    id: x.id,
    version: x.version,
    kind: 'Initial',
    terms: 'Conditions',
    validUntil: plus(today(), 0, 15),
    number,
    vat: 20,
    rate: 60,
    cablePrice: 1,
    ...extra,
  });
  async function quote(b) {
    const { stamp } = await call('preview', b);
    return (await call('quote', { ...b, stamp, confirm: true })).id;
  }
  const accept = (id) =>
    s.atomic(() =>
      require('../lib/gestion').action(s, admin, 'agreement', { id, proof: 'JUSTIFICATIF FICTIF' }),
    );
  async function project() {
    const x = await study();
    const q = await quote(quoteBody(x, 'D1'));
    accept(q);
    const { id } = await call('create', {
      title: 'FICTIF',
      quoteId: q,
      hourly: 35,
      phases: [
        { label: 'Pose', qty: 1, unit: 'lot', after: null },
        { label: 'Essais', qty: 1, unit: 'lot', after: 0 },
      ],
    });
    return call('project/' + id);
  }
  const schedule = (x, more = {}) =>
    call('schedule', {
      id: x.id,
      version: x.version,
      phaseId: x.phases[0].id,
      date: today(),
      time: '09:00',
      duration: 60,
      leader: 'u1',
      team: ['u1', 'u2'],
      ...more,
    });
  const get = (id) => call('project/' + id);
  return {
    s,
    call,
    admin,
    a,
    b,
    m,
    other,
    log,
    study,
    item,
    design,
    quoteBody,
    quote,
    accept,
    project,
    schedule,
    get,
  };
}
const version = (x) => ({ id: x.id, version: x.version });
const lead = {
  name: 'Entreprise fictive',
  origin: 'Formulaire',
  need: 'Alarme',
  stage: 'Contact',
  next: today(),
  owner: 'u0',
};
test('F001 et F002 · prospect sans site, perte motivée et retrait des relances', async (t) => {
  const { call, s } = setup(t);
  const initial = s.list('clients').length;
  const { id } = await call('lead', lead);
  await assert.rejects(call('lead', { ...lead, id, version: 1, stage: 'Perdue' }), { status: 400 });
  await call('lead', { ...lead, id, version: 1, stage: 'Perdue', reason: 'Sans suite' });
  const closed = (await call('state')).leads[0];
  assert.equal(closed.reason, 'Sans suite');
  assert.equal(closed.next, '');
  assert.equal(initial, s.list('clients').length);
  await assert.rejects(call('convert', { ...version(closed), sites: [{}] }), { status: 409 });
});
test('F003 · conversion multisite atomique, refus des doublons et du rattachement à un autre titulaire', async (t) => {
  const { call, s, a, b } = setup(t);
  const { id } = await call('lead', { ...lead, name: 'A' });
  const item = { id, version: 1, sites: [{ name: 'Atelier', address: 'Essai', city: 'Ville' }] };
  await assert.rejects(call('convert', item), { status: 409 });
  const customerId = s.get('clients', a).customerId;
  await assert.rejects(call('convert', { ...item, customerId, sites: item.sites.concat({ siteId: b }) }), {
    status: 409,
  });
  assert.equal(s.list('clients').length, 2);
  const result = await call('convert', { ...item, customerId, sites: item.sites.concat({ siteId: a }) });
  assert.equal(result.ids.length, 2);
  assert.equal((await call('state')).leads[0].stage, 'Gagnée');
  await assert.rejects(call('convert', { ...item, customerId, version: 2 }), { status: 409 });
});
test('F004 et F005 · variantes, révision, accord unique et avenant soumis à acceptation', async (t) => {
  const { s, call, study, quote, quoteBody, accept } = setup(t);
  const x = await study();
  const first = await quote(quoteBody(x, 'D1'));
  const second = await quote(quoteBody(x, 'D2', { kind: 'Variante', parent: first }));
  const third = await quote(quoteBody(x, 'D3', { kind: 'Révision', parent: second }));
  assert.throws(() => accept(second));
  accept(third);
  assert.throws(() => accept(first));
  await assert.rejects(quote(quoteBody(x, 'A1', { kind: 'Avenant', parent: third })), { status: 409 });
  const add = await quote(quoteBody(await study(), 'A1', { kind: 'Avenant', parent: third }));
  const { id } = await call('create', {
    title: 'Chantier',
    quoteId: third,
    hourly: 12,
    phases: [{ after: null, label: 'Pose', unit: 'lot', qty: 1 }],
  });
  const initial = budgets(s)[0];
  assert.equal(initial.id, id);
  assert.deepEqual(initial.quoteIds, [third]);
  accept(add);
  assert.equal(budgets(s)[0].net, initial.net * 2);
});
test('F006 · relance du devis uniquement en attente avec retrait et accord', async (t) => {
  const { call, study, quote, quoteBody, accept } = setup(t);
  const id = await quote(quoteBody(await study(), 'D1'));
  await call('remind', { id, next: today() });
  assert.deepEqual((await call('state')).reminders, [id]);
  await call('remind', { id, next: today(), opposed: true });
  assert.deepEqual((await call('state')).reminders, []);
  accept(id);
  await assert.rejects(call('remind', { id, next: today() }), { status: 409 });
});
test('F007 à F012 · visite, plan et câbles, quantités, minutes et conversion sans engagement en double', async (t) => {
  const { s, call, study, quote, quoteBody, a } = setup(t);
  const x = await study();
  assert.deepEqual((await call('state')).studies[0].unvisited, ['Entrée']);
  assert.equal(x.totals.cableMeters, 8);
  assert.equal(x.totals.minutes, 45);
  assert.equal(x.totals.materials[1].qty, 2);
  assert.equal(s.list('equipment').length, 0);
  const q = quoteBody(x, 'D1');
  const id = await quote(q);
  assert.equal(e.quotes(s, a).find((o) => o.id === id).amount, 303);
  await assert.rejects(call('preview', quoteBody(x, 'D2')), { status: 409 });
  x.items[0].x = 0;
  x.plan.scale = [];
  const result = await call('study', { ...version(x), clientId: a, data: x });
  assert.equal(result.materials.length, 2);
  assert.equal(result.cableMeters, null);
  x.items = [];
  x.plan.cables[0].manual = 20;
  const without = await call('study', { ...version(x), version: 2, clientId: a, data: x });
  assert.equal(without.materials.length, 0);
  assert.equal(without.cableMeters, 23);
});
test('F013 à F019 · calculs dimensionnés sur des hypothèses saisies, PoE par port et inconnues explicites', async (t) => {
  const { call } = setup(t);
  const b = {
    hours: 24,
    days: 10,
    storageTB: 1,
    uplink: 3,
    poeBudget: 25,
    channels: 2,
    recorderRate: 20,
    baseWatts: 40,
    backupWh: 100,
    efficiency: 80,
    zones: 3,
    zoneLimit: 2,
    cameras: [{ label: 'Essai', rate: 8, views: 2, remote: 1, poe: true, watts: 10, port: 8 }],
  };
  const { estimates: v, checks } = await call('sizing', b);
  assert.ok(Math.abs(v.requested - 0.864) < 1e-10);
  assert.equal(v.local, 16);
  assert.equal(v.remote, 8);
  assert.equal(v.poe, 10);
  assert.equal(v.watts, 50);
  assert.equal(v.energy24h, 1.2);
  assert.equal(v.backupHours, 1.6);
  const status = (k) => checks.find((x) => x.label.includes(k)).level;
  assert.equal(status('Port de'), 'Dépassé');
  assert.equal(status('Zones'), 'Dépassé');
  assert.equal(status('Disques'), 'Inconnu');
  b.cameras[0].rate = null;
  assert.equal((await call('sizing', b)).estimates.availableDays, null);
});

test('F014 · un contrôle de débit distant pour chaque liaison déclarée', async (t) => {
  const { call } = setup(t);
  const b = {
    uplink: 10,
    links: [
      { label: 'Fibre', rate: 20 },
      { label: 'Secours 4G', rate: 4 },
      { label: 'Radio', rate: null },
    ],
    cameras: [
      { label: 'Entrée', rate: 4, remote: 1 },
      { label: 'Parking', rate: 6, remote: 2, link: 'Fibre' },
      { label: 'Quai', rate: 3, remote: 2, link: 'Secours 4G' },
      { label: 'Toit', rate: 2, remote: 1, link: 'Radio' },
    ],
  };
  const { estimates, checks } = await call('sizing', b);
  assert.equal(estimates.remote, 24);
  const row = (label) => checks.find((x) => x.label === label);
  assert.deepEqual(
    [row('Débit distant (Mbit/s)').value, row('Débit distant (Mbit/s)').level],
    [4, 'Dans la limite saisie'],
  );
  assert.deepEqual(
    [row('Liaison Fibre (Mbit/s)').value, row('Liaison Fibre (Mbit/s)').level],
    [12, 'Dans la limite saisie'],
  );
  assert.deepEqual(
    [row('Liaison Secours 4G (Mbit/s)').value, row('Liaison Secours 4G (Mbit/s)').level],
    [6, 'Dépassé'],
  );
  assert.equal(row('Liaison Radio (Mbit/s)').level, 'Inconnu');
  // Le bilan de centrale repris dans le devis reste en fin de liste.
  assert.deepEqual(
    checks.slice(-4).map((x) => x.label),
    ['Zones', 'Partitions', 'Extensions', 'Périphériques'],
  );
  await assert.rejects(
    call('sizing', { ...b, cameras: [{ label: 'Hors liste', rate: 1, remote: 1, link: 'Satellite' }] }),
    { status: 400 },
  );
  await assert.rejects(call('sizing', { ...b, links: [b.links[0], b.links[0]] }), { status: 400 });
});
test('F020 à F024 · étapes, équipe atomique, conflit et avancement transmis, compteurs individuels', async (t) => {
  const { s, call, project, schedule, get } = setup(t);
  const c = await project();
  await assert.rejects(schedule(c, { phaseId: c.phases[1].id }), { status: 409 });
  const first = await schedule(c);
  assert.equal(first.jobIds.length, 2);
  const next = await get(c.id);
  await assert.rejects(schedule(next, { team: ['u3', 'u1'], leader: 'u3' }), { status: 409 });
  assert.equal(s.list('jobs').length, 2);
  const team = await call('project/' + c.id, undefined, 'u2');
  assert.equal(team.budget, undefined);
  assert.equal(team.visits[0].crew.length, 1);
  await assert.rejects(call('project/' + c.id, undefined, 'u3'), { status: 403 });
  await call(
    'progress',
    { ...version(next), visitId: first.visitId, qty: 1, area: 'Niveau A', note: 'Terminé' },
    'u2',
  );
  const second = await get(c.id);
  assert.equal(second.phases[0].done, true);
  await schedule(second, { phaseId: c.phases[1].id, time: '13:00', team: ['u1', 'u3'] });
  assert.equal(s.list('jobs').length, 4);
  assert.equal((await call('project/' + c.id, undefined, 'u3')).phases[0].history[0].note, 'Terminé');
});
test('F025 · écart de pose contrôlé par le responsable et absence de série en double', async (t) => {
  const { s, call, project, schedule, get, other } = setup(t);
  const c = await project();
  const visit = await schedule(c);
  const j = s.get('jobs', visit.jobIds[0]);
  s.update('jobs', j.id, { ...j, status: 'active' });
  const x = await get(c.id);
  const b = {
    ...version(x),
    visitId: visit.visitId,
    jobId: j.id,
    key: x.positions[0].key,
    modelId: other,
    serial: 'ESSAI-FICTIF',
    location: 'Zone témoin',
  };
  await assert.rejects(call('install', { ...b, approved: true }, 'u1'), { status: 403 });
  await assert.rejects(call('install', b), { status: 409 });
  const item = await call('install', { ...b, approved: true });
  assert.equal(s.get('equipment', item.id).serial, b.serial);
  assert.equal((await get(c.id)).positions[0].substitutions, 1);
  await assert.rejects(call('install', { ...b, version: x.version + 1, approved: true }), { status: 409 });
});
test('F026 · rapport commun bloqué tant que les contributions ne sont pas toutes reçues', async (t) => {
  const { s, call, project, schedule, get } = setup(t);
  const c = await project(),
    v = await schedule(c);
  const ref = async () => ({ ...version(await get(c.id)), visitId: v.visitId });
  await call('contribution', { ...(await ref()), work: 'Contribution A' }, 'u1');
  await assert.rejects(call('compose', await ref(), 'u1'), { status: 409 });
  await call('contribution', { ...(await ref()), work: 'Contribution B' }, 'u2');
  await assert.rejects(call('compose', await ref(), 'u2'), { status: 403 });
  await call('compose', await ref(), 'u1');
  const { summary } = (await get(c.id)).visits[0].report;
  assert.match(summary, /Contribution B/);
  const leader = s.get('jobs', v.jobIds[0]);
  const guard = require('../lib/chantiers').closeGuard;
  assert.throws(() => guard(s, { ...leader, summary: 'Non relu' }, leader.id), { status: 409 });
  guard(s, { ...leader, summary }, leader.id);
});
test('F027 · coût horaire cumulé, contrôle des dépenses et des données manquantes', async (t) => {
  const { s, call, project, schedule, get } = setup(t);
  const c = await project(),
    v = await schedule(c);
  const charge = { ...version(await get(c.id)), reference: 'FICTIF', amount: 3.25, category: 'Trajet' };
  await call('cost', charge);
  const pending = await get(c.id);
  assert.equal(pending.budget.margin, null);
  await assert.rejects(call('cost', { ...charge, ...version(pending) }), { status: 409 });
  for (const id of v.jobIds) {
    const j = s.get('jobs', id);
    s.update('jobs', id, { ...j, status: 'done', timer: { elapsedMs: 1800000, state: 'stopped' } });
  }
  await call('cost', { ...version(pending), confirm: true });
  const final = (await get(c.id)).budget;
  assert.equal(final.work, 3500);
  assert.equal(final.margin, final.net - 3825);
});
test('F027 · le matériel posé sans prix compte parmi les coûts manquants jusqu’à son chiffrage', async (t) => {
  const { s, call, project, schedule, get } = setup(t);
  const c = await project(),
    v = await schedule(c);
  const [first] = v.jobIds;
  const j = s.get('jobs', first);
  s.update('jobs', first, { ...j, status: 'active' });
  const x = await get(c.id);
  await call('install', {
    ...version(x),
    visitId: v.visitId,
    jobId: first,
    key: x.positions[0].key,
    modelId: x.positions[0].modelId,
    serial: 'ESSAI-SANS-PRIX',
    location: 'Zone témoin',
  });
  s.atomic(() => {
    for (const id of v.jobIds) {
      const job = s.get('jobs', id);
      const done = { ...job, status: 'done', timer: { elapsedMs: 1800000, state: 'stopped' } };
      require('../lib/stocks').close(s, done, id);
      s.update('jobs', id, done);
    }
  });
  const ready = await get(c.id);
  await call('cost', { ...version(ready), confirm: true });
  const pending = (await get(c.id)).budget;
  assert.deepEqual([pending.durations, pending.unpriced, pending.missing], [0, 1, 1]);
  assert.equal(pending.margin, null);
  const priced = { reference: 'PIECES-FICTIF', amount: 12, category: 'Matières' };
  await assert.rejects(call('cost', { ...version(await get(c.id)), ...priced, jobId: 'inconnu' }), {
    status: 400,
  });
  await assert.rejects(
    call('cost', { ...version(await get(c.id)), ...priced, category: 'Trajet', jobId: first }),
    { status: 400 },
  );
  await call('cost', { ...version(await get(c.id)), ...priced, jobId: first });
  await call('cost', { ...version(await get(c.id)), confirm: true });
  const final = (await get(c.id)).budget;
  assert.deepEqual([final.unpriced, final.missing], [0, 0]);
  assert.equal(final.margin, final.net - 1200 - final.work);
});
test('F028 à F032 · trame conditionnelle figée, test non rétabli, dégradation et levée tracée', async (t) => {
  const { s, call, a, m, admin } = setup(t);
  const { id } = mutate(s, admin, 'jobs', 'POST', null, {
    clientId: a,
    userId: 'u1',
    date: today(),
    time: '10:00',
    duration: 30,
    type: 'Installation',
    status: 'planned',
    lines: [],
  });
  const j = s.get('jobs', id);
  s.update('jobs', id, { ...j, status: 'active' });
  const body = { clientId: a, type: 'Installation', video: true, alarm: true, lines: [], modelId: m };
  await call('template', body);
  assert.equal((await call('control/' + id)).points.length, 0);
  s.insert('equipment', { clientId: a, name: 'Équipement', catalogId: m });
  await call('control', { jobId: id, begin: true, test: true, version: 0 }, 'u1');
  await call('template', { ...body, alarm: false, video: false, lines: ['Complément'] });
  const draft = await call('control/' + id, undefined, 'u1');
  assert.equal(draft.points.length, 10);
  const rows = draft.points.map((p) => ({
    state: p.includes('Relecture') ? 'Défaut' : 'Vérifié',
    detail: 'Essai',
  }));
  const b = { jobId: id, rows, version: draft.version };
  await assert.rejects(call('control', b, 'u1'), { status: 400 });
  const data = {
    ...b,
    notice: 'Avis remis',
    reason: 'Anomalie test',
    due: today(),
    owner: 'u1',
    documents: [{ label: 'Fiche', done: false }],
  };
  await call('control', data, 'u1');
  const check = (await call('state')).tests[0];
  assert.equal(check.faults.length, 2);
  const guard = require('../lib/chantiers').closeGuard;
  assert.throws(() => guard(s, { ...j, summary: 'Opérationnel' }, id), { status: 409 });
  guard(s, { ...j, summary: check.statement }, id);
  await call('resolve', { ...version(check), proof: 'Contrôle de reprise' });
  assert.equal((await call('state')).tests[0].fixed, today());
});
test('F033 à F035 · documents, signature partielle des réserves et strict partage du résumé', async (t) => {
  const { s, call, a, b } = setup(t);
  const job = { clientId: a, userId: 'u1', date: today(), type: 'Installation', status: 'done' };
  const jobId = s.insert('jobs', job);
  const r = records(s, 'parc'),
    pv = r.insert(
      'pv',
      {
        jobId,
        trained: true,
        details: 'Formation',
        reserves: 'A et B',
        decision: 'Avec réserves',
        plans: [{ name: 'Plan non partagé' }],
        ink: { name: 'FICTIF' },
      },
      { days: 3650, clientId: a },
    );
  const initial = r.get('pv', pv);
  const get = async () => (await call('state')).pvs[0];
  const action = async (action, data) =>
    call('aftercare', { action, pv, version: (await get()).version, ...data });
  const docs = () => published(s, s.get('clients', a), [s.get('jobs', jobId)]);
  await action('documents', { documents: [{ label: 'Notice', done: false }] });
  for (const label of ['A', 'B']) await action('add', { label, owner: 'u1', due: today() });
  const issueId = (await get()).issues[0].id;
  await action('proof', { issueId, proof: 'Fait' });
  await action('share', { shared: true });
  assert.equal(docs()[0].documents[0].done, false);
  assert.equal(published(s, s.get('clients', b), [s.get('jobs', jobId)]).length, 0);
  await action('sign', {
    issueId,
    consent: true,
    signature: {
      name: 'FICTIF',
      strokes: [
        [
          [0, 0],
          [1, 1],
          [2, 1],
          [3, 3],
        ],
      ],
    },
  });
  assert.equal(docs().length, 0);
  await action('share', { shared: true });
  const view = docs()[0];
  assert.deepEqual(
    view.issues.map((i) => i.stage),
    ['Levée', 'Ouverte'],
  );
  assert.doesNotMatch(JSON.stringify(view), /Plan non partagé|strokes|owner/);
  assert.deepEqual(r.get('pv', pv), initial);
  r.update(
    'pv',
    pv,
    initial.version,
    { ...initial, cancelled: { on: today(), reason: 'FICTIF' } },
    { days: 3650, clientId: a },
  );
  assert.equal(docs().length, 0);
  assert.equal(await get(), undefined);
  await assert.rejects(call('aftercare', { pv, action: 'share', shared: true }), { status: 404 });
});
test('Droits, traçabilité, purge et cloisonnement des études', async (t) => {
  const { call, study, s, log, a, b } = setup(t);
  await assert.rejects(call('lead', lead, 'u1'), { status: 403 });
  await assert.rejects(call('sizing', {}, 'u1'), { status: 403 });
  const x = await study();
  assert.equal((await call('state', undefined, 'u1')).studies, undefined);
  await assert.rejects(call('study/' + x.id, undefined, 'u1'), { status: 403 });
  await assert.rejects(call('study', { ...version(x), clientId: b, data: x }), { status: 409 });
  assert.ok(log.some((x) => x[1] === 'chantier-study'));
  const row = s.get('clients', a);
  s.update('clients', a, { ...row, archivedOn: today() });
  assert.equal(records(s, 'chantiers').get('etude', x.id), null);
});
test('F013, F017 et F019 · horaires distincts et limites de centrale sans notes privées dans le devis', async (t) => {
  const { s, a, call, design, quote, quoteBody } = setup(t);
  const sizing = {
    baseHours: 4,
    baseWatts: 40,
    cameras: [{ label: 'Caméra fictive', watts: 20, poe: true, runHours: 8 }],
    zones: 4,
    zoneLimit: 3,
    source: 'DOCUMENT-INTERNE',
  };
  const { estimates } = await call('sizing', sizing);
  assert.equal(estimates.energy24h, 0.32);
  await assert.rejects(call('sizing', { ...sizing, baseHours: 25 }), { status: 400 });
  const { id } = await call('study', { clientId: a, data: { ...design, sizing } });
  await quote(quoteBody(await call('study/' + id), 'D1'));
  const [q] = e.quotes(s);
  assert.match(q.description, /Zones dépassé/);
  assert.match(q.description, /Partitions inconnu/);
  assert.doesNotMatch(q.description, /DOCUMENT-INTERNE/);
});
test('F022 · libération atomique de l’équipe, refus d’un déplacement individuel incohérent', async (t) => {
  const { s, admin, project, schedule, call, get } = setup(t);
  const c = await project();
  const v = await schedule(c);
  const j = s.get('jobs', v.jobIds[0]);
  assert.throws(() => s.atomic(() => mutate(s, admin, 'jobs', 'PUT', j.id, { ...j, time: '11:00' })), {
    status: 409,
  });
  assert.throws(() => s.atomic(() => mutate(s, admin, 'jobs', 'DELETE', j.id, { version: j.version })), {
    status: 409,
  });
  const data = { ...version(await get(c.id)), visitId: v.visitId };
  await assert.rejects(call('release', data, 'u1'), { status: 403 });
  await call('release', data);
  assert.equal(s.list('jobs').length, 0);
  assert.equal((await get(c.id)).visits.length, 0);
});
test('F023 · présence commune, pauses, contributions et clôture réelle du binôme', async (t) => {
  const { s, admin, project, schedule, call, get } = setup(t);
  const c = await project();
  const v = await schedule(c);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const change = (i, data) => {
    const id = v.jobIds[i],
      j = s.get('jobs', id);
    return s.atomic(() => mutate(s, admin, 'jobs', 'PUT', id, { ...j, ...data }));
  };
  change(0, { status: 'active' });
  now += 60000;
  change(1, { status: 'active' });
  now += 60000;
  change(0, { timerAction: 'pause' });
  now += 60000;
  change(1, { timerAction: 'stop' });
  now += 60000;
  const view = (await get(c.id)).visits[0];
  assert.equal(view.presenceMs, 180000);
  assert.deepEqual(
    view.crew.map((x) => x.minutes),
    [2, 2],
  );
  const ref = async () => ({ ...version(await get(c.id)), visitId: v.visitId });
  await assert.rejects(call('release', await ref()), { status: 409 });
  assert.throws(() => change(1, { status: 'done', summary: 'Sans contribution' }), { status: 409 });
  for (const user of ['u1', 'u2'])
    await call('contribution', { ...(await ref()), work: 'Essai ' + user }, user);
  await call('compose', await ref(), 'u1');
  const { report } = (await get(c.id)).visits[0];
  change(1, { status: 'done', summary: 'Essai u2' });
  change(0, { status: 'done', summary: report.summary });
  assert.equal(s.list('jobs').filter((j) => j.status === 'done').length, 2);
  assert.equal((await get(c.id)).visits[0].presenceMs, 180000);
});
test('F023 · les chronomètres pointés hors ligne donnent la même présence commune qu’en ligne', async (t) => {
  const { s, project, schedule, get } = setup(t);
  const { prepare, synchronize } = require('../lib/tournee');
  const c = await project();
  const v = await schedule(c);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const copies = ['u1', 'u2'].map((id) => prepare(s, s.get('users', id), today()));
  const start = now + 1000;
  now = start + 240000;
  const send = (i, events) => {
    const item = copies[i].items.find((x) => x.job.id === v.jobIds[i]);
    return synchronize(s, s.get('users', 'u' + (i + 1)), {
      ticket: item.ticket,
      id: item.job.id,
      summary: '',
      lines: [],
      pending: [],
      events,
      finish: null,
    });
  };
  // Même déroulé que l’essai en ligne : 1 min seul, 1 min à deux, 1 min seul, puis arrêt.
  send(0, [
    { op: 'start', at: start },
    { op: 'pause', at: start + 120000 },
  ]);
  send(1, [
    { op: 'start', at: start + 60000 },
    { op: 'stop', at: start + 180000 },
  ]);
  const view = (await get(c.id)).visits[0];
  assert.equal(view.presenceMs, 180000);
  assert.deepEqual(
    view.crew.map((x) => x.minutes),
    [2, 2],
  );
});
test('F023 · une plage hors ligne déjà couverte en ligne n’est pas comptée deux fois', async (t) => {
  const { s, admin, project, schedule, get } = setup(t);
  const { prepare, synchronize } = require('../lib/tournee');
  const c = await project();
  const v = await schedule(c);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const copy = prepare(s, s.get('users', 'u2'), today());
  const start = now + 1000;
  now = start;
  const online = (data) => {
    const j = s.get('jobs', v.jobIds[0]);
    return s.atomic(() => mutate(s, admin, 'jobs', 'PUT', j.id, { ...j, ...data }));
  };
  online({ status: 'active' });
  now = start + 120000;
  online({ timerAction: 'pause' });
  now = start + 300000;
  const item = copy.items.find((x) => x.job.id === v.jobIds[1]);
  synchronize(s, s.get('users', 'u2'), {
    ticket: item.ticket,
    id: item.job.id,
    summary: '',
    lines: [],
    pending: [],
    events: [
      { op: 'start', at: start + 60000 },
      { op: 'pause', at: start + 180000 },
    ],
    finish: null,
  });
  assert.equal((await get(c.id)).visits[0].presenceMs, 180000);
  // Une nouvelle plage commune en ligne s’ajoute sans recompter les précédentes.
  online({ timerAction: 'resume' });
  now += 60000;
  online({ timerAction: 'pause' });
  assert.equal((await get(c.id)).visits[0].presenceMs, 240000);
});
test('F025 · les matériels non utilisés sont distingués des pièces restant à poser', async (t) => {
  const { s, get, project, call } = setup(t);
  const c = await project();
  const row = c.positions[0];
  const data = { ...version(c), key: row.key, qty: 1, reason: 'Non utilisé' };
  await assert.rejects(call('unused', data, 'u1'), { status: 403 });
  await call('unused', data);
  const result = (await get(c.id)).positions[0];
  assert.deepEqual([result.remaining, result.installed, result.unused], [0, 0, 1]);
  assert.equal(s.list('equipment').length, 0);
});
test('Désactiver la suite coupe les accès à la gestion des chantiers', async (t) => {
  const { s, call, project } = setup(t);
  await project();
  s.suite = false;
  assert.deepEqual(budgets(s), []);
  await assert.rejects(call('state'), { status: 403 });
  await assert.rejects(call('lead', lead), { status: 403 });
});
test('F001 et F006 · extrait, effacement tracé sans donnée personnelle et opposition conservée après la purge', async (t) => {
  const { call, s, log } = setup(t);
  const person = {
    ...lead,
    contact: 'Personne fictive',
    email: 'Contact@Exemple.test',
    phone: '06 00 00 00 00',
  };
  const { id } = await call('lead', person);
  await assert.rejects(call('lead-extract', { id, version: 1 }, 'u1'), { status: 403 });
  const { extract } = await call('lead-extract', { id, version: 1 });
  assert.equal(extract.contact, 'Personne fictive');
  assert.equal(extract.email, 'contact@exemple.test');
  assert.equal(extract.need, 'Alarme');
  assert.ok(extract.conservation);
  await call('lead', { ...person, id, version: 1, opposed: true });
  const raw = JSON.stringify(
    s.db.prepare("SELECT data FROM extension_records WHERE kind='opposition'").all(),
  );
  assert.ok(raw.length > 10 && !/exemple|0600|Personne|fictive/i.test(raw));
  await assert.rejects(call('lead-erase', { id, version: 1 }), { status: 409 });
  await call('lead-erase', { id, version: 2 });
  assert.equal((await call('state')).leads.length, 0);
  assert.ok(log.some((x) => x[1] === 'chantier-lead-erase' && x[3] === id));
  assert.ok(!JSON.stringify(log).includes('exemple'));
  // Après l’échéance des prospects, seule la liste d’opposition subsiste.
  const later = plus(today(), 0, 400);
  const engine = require('../lib/conservation').conservation({
    database: s,
    schedule: false,
    clock: () => new Date(later + 'T12:00:00'),
    security: { log() {} },
  });
  t.after(engine.stop);
  engine.run();
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM extension_records WHERE kind='piste'").get().n, 0);
  assert.equal(
    s.db.prepare("SELECT COUNT(*) AS n FROM extension_records WHERE kind='opposition'").get().n,
    2,
  );
  // Une nouvelle saisie par téléphone ou courriel reste opposée et hors relance.
  const again = await call('lead', { ...lead, name: 'Autre saisie', phone: '+33 6 00 00 00 00' });
  assert.equal(again.opposition, true);
  const [x] = (await call('state')).leads;
  assert.equal(x.opposed, true);
  await assert.rejects(call('lead', { ...lead, id: x.id, version: 1, phone: '0600000000', opposed: false }), {
    status: 409,
  });
  const third = await call('lead', { ...lead, name: 'Troisième', email: 'contact@exemple.test' });
  assert.equal(third.opposition, true);
  // Le retrait de l’opposition demande une confirmation explicite.
  await call('lead', { ...lead, id: x.id, version: 1, phone: '0600000000', opposed: false, lift: true });
  assert.equal((await call('state')).leads.find((l) => l.id === x.id).opposed, false);
});
