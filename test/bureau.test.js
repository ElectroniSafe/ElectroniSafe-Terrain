// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { store } = require('../lib/store');
const { today } = require('../lib/business');
const { records } = require('../lib/dossiers');
const { conservation, plus } = require('../lib/conservation');
const { service } = require('../lib/bureau');
const date = today();
const visit = {
  clientId: 'site',
  date,
  time: '09:00',
  duration: 60,
  type: 'Maintenance',
  status: 'planned',
  userId: null,
  lines: [],
};
const kit = {
  name: 'Alarme fictive',
  lines: [
    { id: 'hub', version: 1, qty: 1 },
    { id: 'cell', version: 1, qty: 2 },
  ],
};
const placement = {
  version: 1,
  jobId: 'pose',
  jobVersion: 1,
  devices: ['hub', 'cell', 'cell'].map((catalogId, index) => ({
    catalogId,
    location: 'Zone ' + index,
    serial: 'TEST-' + index,
  })),
};
const confirm = { id: 'planned', version: 1, userId: 'agent', date, time: '10:00', confirm: true };
function fixture(t) {
  const s = store(':memory:');
  t.after(() => s.db.close());
  s.simplicite = s.suite = s.extensions = true;
  s.insert('users', { role: 'admin', active: true, name: 'Direction' }, 'admin');
  s.insert('users', { role: 'tech', active: true, name: 'Agent' }, 'agent');
  s.insert('customers', { name: 'Compte fictif' }, 'account');
  for (const name of ['site', 'site2']) s.insert('clients', { name, customerId: 'account' }, name);
  s.insert('jobs', visit, 'planned');
  s.insert('jobs', { ...visit, type: 'Installation', status: 'active', userId: 'admin' }, 'pose');
  s.insert('jobs', { ...visit, status: 'done', userId: 'agent', summary: 'Test' }, 'done');
  for (const id of ['hub', 'cell'])
    s.insert('catalog', { name: id, kind: 'Alarme', brand: 'Fictif', model: id, power: [] }, id);
  const logs = [];
  const opts = {
    database: s,
    signedIn: () => s.get('users', 'admin'),
    security: { log: (...x) => logs.push(x) },
    demo: true,
  };
  require('../lib/stocks').service(opts);
  require('../lib/espace').service(opts);
  require('../lib/facturation').service(opts);
  require('../lib/gestion').init(s);
  function call(name, body, options = {}) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = body ? 'POST' : 'GET';
    req.headers = { 'content-type': 'application/json' };
    let data;
    const res = {
      writeHead(n) {
        assert.equal(n, 200);
      },
      end(v) {
        data = JSON.parse(v);
      },
    };
    return service({ ...opts, ...options })(req, res, '/api/bureau/' + name).then(() => data);
  }
  return { s, call, logs, opts };
}

test('Bureau réservé au responsable actif, options et session relues au moment de la modification', async (t) => {
  const { s, call } = fixture(t);
  await assert.rejects(call('state', null, { suspended: true }), { status: 403 });
  for (const k of ['simplicite', 'suite', 'extensions']) {
    s[k] = false;
    await assert.rejects(call('state'), { status: 403 });
    s[k] = true;
  }
  const tech = { signedIn: () => s.get('users', 'agent') };
  for (const name of ['state', 'commandes', 'factures', 'marges', 'modeles'])
    await assert.rejects(call(name, null, tech), { status: 403 });
  for (const name of ['deplacer', 'commande', 'modele', 'retirer', 'installer'])
    await assert.rejects(call(name, {}, tech), { status: 403 });
  let i = 0;
  await assert.rejects(call('modele', kit, { signedIn: () => s.get('users', i++ ? 'agent' : 'admin') }), {
    status: 403,
  });
  assert.equal((await call('modeles')).length, 0);
  records(s, 'simplicite').insert('agence', {
    modules: { stocks: false, facturation: false, alarmes: false },
  });
  assert.deepEqual(await call('state'), {});
  for (const k of ['commandes', 'factures', 'marges']) await assert.rejects(call(k), { status: 403 });
  await assert.rejects(call('commande', {}), { status: 403 });
  await assert.rejects(call('modele', kit), { status: 409 });
});

test('Planning avec contrôle de confirmation, conflits, version et champs limités', async (t) => {
  const { s, call, logs } = fixture(t);
  await assert.rejects(call('deplacer', { ...confirm, confirm: false }), { status: 400 });
  await assert.rejects(call('deplacer', { ...confirm, id: 'pose' }), { status: 409 });
  await assert.rejects(call('deplacer', { ...confirm, date: plus(date, 0, -1) }), { status: 400 });
  await assert.rejects(call('deplacer', { ...confirm, userId: 'admin', time: '09:30' }), { status: 409 });
  await call('deplacer', { ...confirm, clientId: 'site2', duration: 10, hourlyRate: 100 });
  const j = s.get('jobs', 'planned');
  assert.deepEqual(
    [j.userId, j.time, j.duration, j.clientId, j.hourlyRate],
    ['agent', '10:00', 60, 'site', 0],
  );
  assert.equal(logs[0][1], 'bureau-deplacer');
  await assert.rejects(call('deplacer', confirm), { status: 409 });
});

test('Une réservation de ressource interdit le déplacement et une intervention reste attachée à son chantier', async (t) => {
  const { s, call } = fixture(t);
  const r = records(s, 'engagements');
  const id = r.insert('reservation', { jobId: 'planned', date, time: visit.time, duration: visit.duration });
  await assert.rejects(call('deplacer', confirm), { status: 409 });
  r.remove('reservation', id, 1);
  records(s, 'chantiers').insert('chantier', { visits: [{ jobIds: ['planned'] }] }, { clientId: 'site' });
  await assert.rejects(call('deplacer', confirm), { status: 409 });
  assert.equal(s.get('jobs', 'planned').version, 1);
});

test('Résumé et visites à facturer suivent les exclusions, les archives et les pièces déjà émises', async (t) => {
  const { s, call } = fixture(t);
  s.insert('jobs', { ...visit, userId: 'agent', status: 'done', formerOwner: true }, 'ancien');
  assert.deepEqual(await call('state'), { factures: 1, commandes: 0 });
  assert.deepEqual(
    (await call('factures')).map((x) => x.jobId),
    ['done'],
  );
  const r = records(s, 'engagements');
  const id = r.insert('exclusion', { jobId: 'done', reason: 'Couvert' });
  assert.equal((await call('state')).factures, 0);
  r.remove('exclusion', id, 1);
  s.db
    .prepare(
      'INSERT INTO billing_docs (id,clientId,customerId,day,number,reference,data,pdf) VALUES (?,?,?,?,?,?,?,zeroblob(0))',
    )
    .run(
      'invoice',
      'site',
      'account',
      date,
      'TEST',
      'visite/done',
      JSON.stringify({
        clientId: 'site',
        customerId: 'account',
        day: date,
        due: date,
        number: 'TEST',
        reference: 'visite/done',
        total: 1200,
        net: 1000,
        history: [],
      }),
    );
  assert.deepEqual(await call('factures'), []);
});

test('Marge par client multisite non chiffrée tant que les coûts manquent', async (t) => {
  const { s, call } = fixture(t);
  const [before] = await call('marges');
  assert.deepEqual([before.sites, before.visits, before.unpriced, before.invoicedMargin], [2, 1, 1, null]);
  s.atomic(() =>
    require('../lib/gestion').action(s, s.get('users', 'admin'), 'cost', {
      id: 'done',
      minutes: 60,
      drive: 30,
      hour: 20,
      km: 10,
      perKm: 0.5,
      parts: 5,
      extra: false,
    }),
  );
  const [after] = await call('marges');
  assert.deepEqual([after.parts, after.work, after.travel, after.invoicedMargin], [500, 2000, 1500, -4000]);
  records(s, 'simplicite').insert('agence', { modules: { statistiques: false } });
  await assert.rejects(call('marges'), { status: 403 });
});

test('Bon depuis les manques avec quantité révisable, réception, fournisseur et concurrence', async (t) => {
  const { s, call } = fixture(t);
  s.db.exec("INSERT INTO stock_items VALUES('a','piece','A','piece:A','Test','REF',200,300,0,3,0)");
  assert.equal((await call('state')).commandes, 1);
  const d = await call('commandes');
  const b = { revision: d.revision, expected: date, supplier: 'Test', lines: [{ itemId: 'a', qty: 3 }] };
  assert.equal(d.rows[0].qty, 4);
  await assert.rejects(call('commande', { ...b, supplier: 'Autre' }), { status: 400 });
  await assert.rejects(call('commande', { ...b, expected: plus(date, 0, 30) }), { status: 400 });
  await assert.rejects(call('commande', { ...b, lines: [{ itemId: 'a', qty: 5 }] }), { status: 400 });
  const { id, code } = await call('commande', b);
  assert.match(code, /^BC-/);
  assert.equal(records(s, 'logistique').get('order', id).lines[0].qty, 3);
  assert.equal((await call('commandes')).rows[0].qty, 1);
  await assert.rejects(call('commande', b), { status: 409 });
});

test('Ensemble constitué du catalogue uniquement, export et suppression sans toucher aux appareils posés', async (t) => {
  const { s, call, logs } = fixture(t);
  const { id } = await call('modele', { ...kit, serial: 'interdit', clientId: 'site', location: 'interdit' });
  const [m] = await call('modeles');
  assert.equal(m.expires, plus(date, 0, 365));
  assert.equal(m.usable, true);
  assert.doesNotMatch(JSON.stringify(m), /interdit|site/);
  assert.deepEqual(m.lines, kit.lines);
  await call('installer', { ...placement, id });
  assert.equal(s.list('equipment').length, 3);
  assert.equal(s.get('jobs', 'pose').lines.length, 3);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM stock_installations').get().n, 3);
  assert.equal(logs.filter((x) => x[2] === 'equipment').length, 3);
  await assert.rejects(call('installer', { ...placement, id }), { status: 409 });
  await call('retirer', { id, version: 1 });
  assert.deepEqual(await call('modeles'), []);
  assert.equal(s.list('equipment').length, 3);
});

test('Ensemble atomique, références actuelles et identité individuelle de chaque appareil', async (t) => {
  const { s, call } = fixture(t);
  const { id } = await call('modele', kit);
  const devices = placement.devices.map((x) => ({ ...x, serial: 'DOUBLON' }));
  await assert.rejects(call('installer', { ...placement, id, devices }), { status: 409 });
  assert.equal(s.list('equipment').length, 0);
  assert.equal(s.get('jobs', 'pose').version, 1);
  const item = s.get('catalog', 'cell');
  s.update('catalog', 'cell', { ...item, model: 'Cellule révisée' });
  assert.equal((await call('modeles'))[0].usable, false);
  await assert.rejects(call('installer', { ...placement, id }), { status: 409 });
  assert.equal(s.list('equipment').length, 0);
  await call('modele', { ...kit, id, version: 1, lines: [{ id: 'cell', qty: 1, version: 2 }] });
  assert.equal((await call('modeles'))[0].usable, true);
  await assert.rejects(call('retirer', { id, version: 1 }), { status: 409 });
  await assert.rejects(call('modele', { name: 'Trop', lines: [{ id: 'hub', version: 1, qty: 51 }] }), {
    status: 400,
  });
});
test('Les modèles expirés sortent de la liste et passent par la purge commune', async (t) => {
  const { s, call, opts } = fixture(t);
  const { id } = await call('modele', kit);
  s.db.prepare('UPDATE extension_records SET expires=? WHERE id=?').run(date, id);
  assert.deepEqual(await call('modeles'), []);
  conservation({ ...opts, schedule: false }).run();
  assert.equal(s.db.prepare('SELECT 1 FROM extension_records WHERE id=?').get(id), undefined);
});
