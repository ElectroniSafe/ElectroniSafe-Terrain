// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { Script } = require('node:vm');

const source = ['app', 'forms', 'temps', 'mission']
  .map((file) => readFileSync(require.resolve('../public/' + file), 'utf8'))
  .join('\n');

const screen = new Script(
  source +
    `
  db = data;
  admin = db.me.role === 'admin';
  day = '2029-01-30';
  page = 'jobs';
  show = (title, html) => html;
  ({
    Temps, fields, hasFollowup, mission, planning, siteDuration,
    filterBy(value) {
      filter = value;
      return results();
    },
  });
`,
);

const job = {
  id: 'm',
  type: 'Maintenance',
  status: 'planned',
  clientId: 'site',
  userId: null,
  date: '2029-01-30',
  time: '09:00',
  duration: 45,
  lines: [],
};
function fixture(jobs = [], role = 'admin') {
  const noop = () => {};
  const data = {
    me: { role, id: 'user' },
    jobs,
    contracts: [],
    customers: [],
    clients: [
      { id: 'site', name: 'Site', city: 'Chambéry', maintenanceMinutes: 45, installationMinutes: 180 },
      { id: 'autre', name: 'Autre', city: 'Albertville' },
    ],
    users: [{ id: 'user', active: true, name: 'Technicien' }],
  };
  return screen.runInNewContext({
    data,
    icons: {},
    setInterval: noop,
    window: { addEventListener: noop },
    document: { addEventListener: noop, querySelector: () => ({ addEventListener: noop }) },
    Tournees: { planning: () => '<section id="tournees"></section>' },
  });
}

test('la date proposée suit les mois civils, y compris les fins de mois', () => {
  const { nextVisit } = fixture().Temps;
  assert.equal(nextVisit('2028-01-31', 3), '2028-04-30');
  assert.equal(nextVisit('2028-08-31', 6), '2029-02-28');
  assert.equal(nextVisit('2028-02-29', 12), '2029-02-28');
});

test('la liste des échéances reste distincte des créneaux réservés', () => {
  const ui = fixture([job, { ...job, id: 'r', userId: 'user' }]);
  assert.match(ui.filterBy('waiting'), /À affecter/);
  assert.doesNotMatch(ui.filterBy('waiting'), /job:r/);
  assert.match(ui.filterBy('planned'), /job:r/);
  assert.doesNotMatch(ui.filterBy('planned'), /À affecter/);
  assert.match(ui.planning(), /id="tournees"[\s\S]*job:r/);
  assert.doesNotMatch(ui.planning(), /edit:jobs:m|job:m/);
  assert.match(ui.mission(job.id), /Affecter ou modifier/);
  assert.doesNotMatch(ui.mission(job.id), /start:m/);
  assert.match(ui.fields('jobs', job), /<option value="" selected>À affecter/);
  assert.doesNotMatch(ui.fields('jobs', { ...job, status: 'active', userId: 'user' }), /À affecter/);
  assert.doesNotMatch(fixture([], 'tech').fields('jobs', job), /À affecter/);
});

test('une maintenance avancée reste liée au rapport sans recréer de rappel', () => {
  const report = { id: 'rapport', clientId: 'site', next: '2029-02-01' };
  assert.equal(fixture([job]).hasFollowup(report), false);
  assert.equal(fixture([{ ...job, followupId: report.id }]).hasFollowup(report), true);
  assert.equal(fixture([{ ...job, date: '2029-02-01' }]).hasFollowup(report), true);
});

test('le contrat attend l’affectation et reprend la durée définie sur le site', () => {
  const ui = fixture();
  const contract = {
    clientId: 'site',
    start: '2029-01-01',
    end: '2029-12-31',
    visitDuration: 30,
    automatic: true,
  };
  const fields = ui.Temps.fields('contracts', contract);
  assert.doesNotMatch(fields, /visitUserId|<select/);
  assert.match(fields, /name="visitDuration" value="45"/);
  assert.equal(ui.siteDuration('site', 'Installation'), 180);
  assert.equal(ui.siteDuration('site', 'Dépannage'), undefined);
  const elements = {
    automatic: { checked: false },
    clientId: { value: 'site' },
    visitDuration: {},
    firstVisit: {},
    start: { value: contract.start },
    end: { value: contract.end },
  };
  const form = {
    elements,
    querySelector: () => ({ querySelector: () => ({}), querySelectorAll: () => [] }),
    addEventListener(name, fn) {
      this[name] = fn;
    },
  };
  ui.Temps.mount(form, 'contracts', contract);
  assert.equal(elements.visitDuration.readOnly, true);
  assert.equal(elements.visitDuration.value, 45);
  elements.clientId.value = 'autre';
  form.change({ target: elements.clientId });
  assert.equal(elements.visitDuration.readOnly, false);
  assert.equal(elements.visitDuration.value, 30);
});
