// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const script = new vm.Script(readFileSync(join(__dirname, '../public/journee.js'), 'utf8') + '\nJournee;');
// Le vrai échappement de l'application, extrait de public/app.js, et non une doublure.
const appSource = readFileSync(join(__dirname, '../public/app.js'), 'utf8');
const escSource = /^const esc = \(s\) =>[\s\S]*?\n {2}\);$/m.exec(appSource)[0];
const realEsc = vm.runInNewContext(escSource + '\nesc;');
const date = '2030-01-02';
function visit(id, extra = {}) {
  return { id, date, time: '09:00', clientId: 's', userId: 't', status: 'planned', duration: 30, ...extra };
}
function fixture(jobs = []) {
  const db = {
    me: { id: 't' },
    clients: [
      { id: 's', name: 'Site test' },
      { id: 'r', archivedOn: date },
    ],
    jobs,
    simplicite: { modules: { stocks: true } },
  };
  const esc = realEsc;
  const ctx = {
    db,
    Event,
    admin: false,
    byDate: (a, b) => (a.date + a.time).localeCompare(b.date + b.time),
    esc,
    join: (...items) => items.map(esc).join(' · '),
    btn: (a, label) => label,
    badge: esc,
    many: (n, label) => `${n} ${label}`,
    titlebar: esc,
    longDate: esc,
    format: esc,
    dur: String,
    empty: esc,
    now: () => date,
    fullAddress: () => '',
    directions: () => 'Itinéraire',
    forSite: () => [],
    customer: (job) => db.clients.find((c) => c.id === job.clientId),
    jobRow: (j) => j.id,
    can: () => false,
  };
  return { db, ctx, ui: script.runInNewContext(ctx) };
}
test('Journée désactivée par défaut, sans appel de stock ni préparation de la tournée', () => {
  const { db, ui } = fixture();
  delete db.simplicite;
  assert.equal(ui.render(), '');
  ui.bind({});
  ui.open();
  ui.bindMission({});
  ui.compare({});
});
test('Ma journée choisit la première visite et exclut le planning des collègues, les archives et les sites hors périmètre', () => {
  const { db, ui } = fixture([
    visit('après', { time: '11:00' }),
    visit('première'),
    visit('futur', { date: '2030-01-03' }),
    visit('autre', { userId: 't2' }),
    visit('équipe', { teamOnly: true }),
    visit('affecter', { userId: '' }),
    visit('absent', { clientId: 'inconnu' }),
    visit('archive', { archivedOn: date }),
    visit('ancien', { clientId: 'r' }),
  ]);
  const plan = ui.planning(db, date);
  assert.equal(plan.next.id, 'première');
  assert.deepEqual(
    Array.from(plan.today, (j) => j.id),
    ['première', 'après'],
  );
  assert.match(ui.render(), /Itinéraire/);
  assert.equal(db.jobs[0].id, 'après');
  db.jobs = [visit('clos', { status: 'done' }), visit('futur', { date: '2030-01-03' })];
  assert.equal(ui.planning(db, date).next.id, 'futur');
  assert.match(ui.render(), /2030-01-03/);
});
test('Reprise même le lendemain, chronomètre en cours prioritaire, retrait immédiat après réaffectation', () => {
  const active = { status: 'active', date: '2030-01-01' };
  const { db, ui } = fixture([
    visit('prévue'),
    visit('pause', active),
    visit('chrono', { ...active, timer: { state: 'running' } }),
  ]);
  const plan = ui.planning(db, date);
  assert.equal(plan.next.id, 'chrono');
  assert.equal(plan.previous[0].id, 'pause');
  assert.match(ui.render(), /Reprendre l’intervention/);
  db.jobs[2].userId = 't2';
  assert.equal(ui.planning(db, date).next.id, 'pause');
  db.jobs[1].status = 'done';
  assert.doesNotMatch(ui.render(), /Reprendre l’intervention/);
});
test('Consignes séparées, échappées, absentes si non transmises', () => {
  const { ui } = fixture();
  const text = ui.notices(
    { notes: 'Échelle <b>stationnement</b> & "code" l\'entrée' },
    { notes: 'Chien <img src=x onerror="alert(1)">' },
  );
  assert.match(text, /Échelle &lt;b&gt;/);
  assert.match(text, /&amp; &quot;code&quot; l&#39;entrée/);
  assert.match(text, /Chien &lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.doesNotMatch(text, /<img|<b>|"code"|onerror="/);
  assert.equal(ui.notices({}, {}), '');
});
test('Aucun bouton de proximité ni de tournée sans autorisation, stocks masqués sans requête', () => {
  const { db, ctx, ui } = fixture();
  db.simplicite.modules.stocks = false;
  assert.doesNotMatch(ui.render(), /jr-near|jr-load|hors ligne/);
  db.simplicite.proximite = true;
  ctx.can = (name) => name === 'tournee_hors_ligne';
  ctx.TerrainMobile = { tourButton: () => 'Tournée hors ligne' };
  let opened = 0;
  ctx.Proximite = { open: () => opened++ };
  const button = {};
  ui.bind({ querySelector: () => ({ querySelector: (s) => (s === '.jr-near' ? button : {}) }) });
  assert.match(ui.render(), /jr-near/);
  assert.match(ui.render(), /Tournée hors ligne/);
  button.onclick();
  db.simplicite.proximite = false;
  button.onclick();
  assert.equal(opened, 1);
});
test('Chargement du matin, quantités calculées côté serveur, sans prix ni informations du dépôt', () => {
  const { ui } = fixture();
  const text = ui.loadingList({
    list: [
      {
        kind: 'pile',
        ref: 'P',
        target: 7,
        carried: 2,
        take: 3,
        short: 2,
        itemId: 'p',
        cost: 'prix-interdit',
      },
      { kind: 'batterie', ref: '<B>', target: 1, carried: 0 },
      { kind: 'piece', ref: 'Support', target: 1, carried: 1, itemId: 's', take: 0 },
    ],
  });
  for (const label of [
    'Pile',
    'Batterie',
    '&lt;B&gt;',
    'Pièce',
    'Support',
    'Besoin 7',
    'Véhicule 2',
    '3 à charger',
    'Manque 2',
    'Non suivi',
  ])
    assert(text.includes(label));
  assert.doesNotMatch(text, /prix-interdit|<B>/);
});
test('Une réponse de stock tardive, d’un autre jour ou d’un autre technicien ne s’affiche pas', async () => {
  for (const incident of ['déconnexion', 'autre compte', 'autre jour', 'inactif', 'module masqué']) {
    const { db, ctx, ui } = fixture();
    const controls = {
      '[data-jr-stock]': { isConnected: true },
      '[data-jr-load]': {},
      '[data-jr-refresh]': {},
    };
    const output = controls['[data-jr-stock]'];
    const root = { querySelector: () => ({ querySelector: (key) => controls[key] }) };
    let sent;
    ctx.request = async (path) => {
      sent = path;
      if (incident === 'déconnexion') ctx.db = null;
      if (incident === 'inactif') output.isConnected = false;
      if (incident === 'module masqué') db.simplicite.modules.stocks = false;
      return {
        date: incident === 'autre jour' ? '2030-01-03' : date,
        userId: incident === 'autre compte' ? 'autre' : 't',
        list: [{ ref: 'exclu' }],
      };
    };
    ui.bind(root);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(sent, 'stocks/state/t/' + date);
    assert.equal(output.innerHTML, undefined);
  }
});
test('Le guide conserve les six étapes et respecte le droit de clôturer sans signature', () => {
  const { ui } = fixture();
  assert.deepEqual(
    Array.from(ui.stages(false), (s) => s[0]),
    ['Arrivée', 'Contrôles', 'Remplacements', 'Photos', 'Signature', 'Clôture'],
  );
  assert.match(ui.stages(false)[5][2], /review/);
  assert.match(ui.stages(false)[5][1], /obligatoire/);
  assert.match(ui.stages(true)[5][2], /submit/);
});
test('Tout contrôlé demande confirmation et préserve défauts, non testés, notes et photos', () => {
  const { ui, ctx } = fixture();
  const events = [];
  function row(value, note = '', proof = 0) {
    const fields = {
      '[data-result]': { value, dispatchEvent: (event) => events.push(event.type) },
      '[data-proof]': { value: proof },
      '[data-fixed]': { checked: false },
      '[data-check-note]': { value: note },
      span: { textContent: 'Point' },
    };
    return { querySelector: (s) => fields[s] };
  }
  const rows = [row(''), row('defaut'), row('non_teste'), row('', 'Réserve'), row('', '', 1), row('')];
  const panel = {
    querySelectorAll: () => rows,
    closest: () => ({ querySelector: () => ({ textContent: 'Appareil fictif' }) }),
  };
  const values = () => rows.map((r) => r.querySelector('[data-result]').value);
  ctx.confirm = () => false;
  ui.completeChecks(panel);
  assert.deepEqual(events, []);
  assert.deepEqual(values(), ['', 'defaut', 'non_teste', '', '', '']);
  ctx.confirm = (message) => message.includes('Appareil fictif') && message.includes('Point');
  ui.completeChecks(panel);
  assert.deepEqual(events, ['input', 'change']);
  assert.deepEqual(values(), ['conforme', 'defaut', 'non_teste', '', '', 'conforme']);
});
test('Avant et après restent deux photos distinctes de la même ligne', () => {
  const { ui } = fixture();
  assert.equal(ui.pair(1, 0, 0, false), null);
  assert.deepEqual([...ui.pair(2, 1, 1, true)], [1, 0]);
  assert.deepEqual([...ui.pair(3, 0, 0, false)], [2, 0]);
  assert.deepEqual([...ui.pair(6, 2, 4, true)], [2, 4]);
});
test('Les actions groupées sur piles et batteries respectent les annulations et les références réellement configurées', () => {
  const moduleSource = readFileSync(join(__dirname, '../public/remplacements.js'), 'utf8');
  for (const kind of ['pile', 'batterie']) {
    let accepted = false,
      asked = 0;
    const remplacements = new vm.Script(moduleSource + '\nRemplacements;').runInNewContext({
      many: String,
      icon: () => '',
      confirm: () => {
        asked++;
        return accepted;
      },
    });
    const gear = [{ id: 'a', power: [{ kind, qty: 2, ref: 'Fictif' }] }, { id: 'b' }];
    assert.match(remplacements.heading(gear, [], true), /remplacées/);
    assert.doesNotMatch(remplacements.heading(gear, [], false), /remplacées/);
    assert.doesNotMatch(
      remplacements.heading(gear, [{ equipmentId: 'a', replacement: true }], true),
      /data-bulk/,
    );
    const check = { checked: false },
      control = { dataset: { bulk: kind } };
    const box = {
      dataset: { repl: 'a' },
      closest: () => ({ querySelector: () => ({}) }),
      querySelectorAll: (s) => (s === '.repl-row' ? [row] : []),
    };
    const row = {
      dataset: { kind },
      closest: () => box,
      querySelector: (s) =>
        ({
          'input[type=checkbox]': check,
          '.repl-fields': {},
          '[data-qty]': { value: '2', validity: { valid: true } },
          '[data-ref]': { value: 'Fictif' },
        })[s],
      querySelectorAll: () => [],
    };
    const events = {};
    const root = {
      querySelector: () => ({}),
      querySelectorAll: (s) => (s === '[data-bulk]' ? [control] : s === '[data-repl]' ? [box] : [row]),
      addEventListener: (name, fn) => (events[name] = fn),
    };
    remplacements.bind(root, true);
    const change = (checked) => {
      control.checked = checked;
      events.input({ target: control, stopPropagation() {} });
    };
    change(true);
    assert.equal(check.checked, false);
    assert.equal(control.checked, false);
    accepted = true;
    change(true);
    assert.equal(remplacements.collect(root).records.get('a').changes[0].qty, 2);
    accepted = false;
    change(false);
    assert.equal(check.checked, true);
    assert.equal(asked, 3);
  }
});
test('La dictée par ligne n’ouvre qu’un moteur local et ignore les résultats après fermeture', async () => {
  const source = readFileSync(join(__dirname, '../public/dictee.js'), 'utf8');
  const dialog = {
    open: true,
    addEventListener(key, fn) {
      this[key] = fn;
    },
    removeEventListener() {},
  };
  const created = [];
  class Voice {
    static available = async (opts) => (opts.processLocally ? 'available' : 'unavailable');
    abort() {
      this.aborted = true;
    }
    start() {
      created.push(this);
    }
  }
  Voice.prototype.processLocally = false;
  const document = {
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    createElement: () => ({
      setAttribute() {},
      append(button) {
        this.button = button;
      },
    }),
  };
  const api = new vm.Script(source + '\nDictee;').runInNewContext({
    Event,
    document,
    db: { simplicite: {} },
    window: { SpeechRecognition: Voice },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  function field() {
    const input = {
      value: 'Test',
      maxLength: 90,
      isConnected: true,
      dispatchEvent() {},
      closest: (selector) =>
        selector === 'dialog' ? dialog : { after: (line) => (input.button = line.button) },
    };
    api.bind(input, 'Dicter les travaux');
    return input;
  }
  const first = field(),
    second = field();
  await first.button.onclick();
  await second.button.onclick();
  assert.equal(created.length, 1);
  assert.equal(created[0].processLocally, true);
  const event = { results: [{ 0: { transcript: 'sur site' }, isFinal: true }] };
  created[0].onresult(event);
  assert.equal(first.value, 'Test sur site');
  assert.equal(second.value, 'Test');
  dialog.open = false;
  dialog.close();
  assert(created[0].aborted);
  dialog.open = true;
  await second.button.onclick();
  assert.equal(created.length, 2);
  created[0].onresult(event);
  created[0].onend();
  assert.equal(first.value, 'Test sur site');
  assert.equal(first.button.textContent, 'Dicter les travaux');
});
test('L’étape de reprise est suggérée à partir des travaux enregistrés, sans validation automatique', () => {
  const { ui } = fixture();
  const work = { lines: [{}], summary: '' };
  assert.equal(ui.resume(work), 0);
  work.lines[0].checks = [{ state: 'defaut' }];
  assert.equal(ui.resume(work), 1);
  work.lines[0].changes = [{ kind: 'pile' }];
  assert.equal(ui.resume(work), 2);
  work.lines[0].photos = ['test'];
  assert.equal(ui.resume(work), 3);
  work.summary = 'Rapport fictif';
  assert.equal(ui.resume(work), 4);
  assert.equal(work.lines[0].checks[0].state, 'defaut');
  assert.equal(work.status, undefined);
});
test('Une ancienne réponse ne remplace jamais le nouveau chargement après confirmation', async () => {
  const { ui, ctx } = fixture();
  const output = { isConnected: true },
    button = {};
  const controls = { '[data-jr-stock]': output, '[data-jr-load]': {}, '[data-jr-refresh]': button };
  const pending = [];
  ctx.request = () => new Promise((resolve) => pending.push(resolve));
  ui.bind({ querySelector: () => ({ querySelector: (key) => controls[key] }) });
  const latest = button.onclick();
  pending[1]({ date, userId: 't', list: [{ ref: 'Référence actuelle' }] });
  await latest;
  pending[0]({ date, userId: 't', list: [{ ref: 'Ancienne référence' }] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(output.innerHTML, /Référence actuelle/);
  assert.doesNotMatch(output.innerHTML, /Ancienne référence/);
});
