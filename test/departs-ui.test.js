// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { Script } = require('node:vm');
const script = new Script(readFileSync(require.resolve('../public/tournees'), 'utf8') + '\nTournees;');
function ui(options = {}) {
  return script.runInNewContext({
    document: { addEventListener() {} },
    db: { routing: { base: null, personal: ['u1'] } },
    field: (name) => `<input name="${name}">`,
    check: (_, label, on) => `<input type="checkbox" ${on ? 'checked' : ''}>${label}`,
    esc: String,
    ...options,
  });
}
test('fiche technicien, choix explicite du point et aucune adresse postale dans la requête', () => {
  const t = ui();
  assert.match(t.departureFields({ id: 'u1' }), /checked.*domicile/);
  assert.doesNotMatch(t.departureFields({ id: 'u2' }), / checked/);
  const elements = {
    personal: { checked: true },
    country: { value: 'fr' },
    lat: { value: '45.61' },
    lng: { value: '5.9' },
    address: { value: 'Adresse sans résultat' },
  };
  const form = { elements, querySelector: () => ({ disabled: false }) };
  const data = {
    name: 'Test',
    personal: true,
    address: 'Recherche privée',
    lat: 45.61,
    lng: 5.9,
    country: 'fr',
  };
  assert.throws(() => t.readDeparture({ ...data }, form), /Sélectionnez/);
  elements.address.value = '';
  t.readDeparture(data, form);
  assert.deepEqual(JSON.parse(JSON.stringify(data)), {
    name: 'Test',
    departure: { lat: 45.61, lng: 5.9, country: 'FR' },
  });
  elements.personal.checked = false;
  t.readDeparture(data, form);
  assert.equal(data.departure, null);
});
test('la fiche ne peut pas écraser le point personnel sur une version périmée', async () => {
  const fields = {};
  const loading = {};
  const dummy = { addEventListener() {}, checked: true };
  const form = {
    elements: { personal: dummy },
    isConnected: true,
    querySelector: (k) => (k === '.rt-point' ? fields : k === '.rt-loading' ? loading : form),
  };
  const t = ui({ request: async () => ({ version: 2, point: { country: 'FR', lat: 45, lng: 5 } }) });
  await t.mountDeparture(form, { id: 'u1', version: 1 });
  assert.match(loading.textContent, /Actualisez/);
  assert.throws(() => t.readDeparture({}, form), /indisponible/);
});
test('le planning mobile affiche les deux heures, le changement de jour et le retour personnel', async () => {
  const box = { isConnected: true };
  const stop = {
    id: 'j',
    userId: 'u1',
    date: '2030-01-03',
    time: '23:30',
    name: 'Site',
    type: 'Installation',
    duration: 20,
  };
  const host = { dataset: { worker: 'u1', date: stop.date }, querySelector: () => box };
  const t = ui({
    admin: false,
    db: { jobs: [stop] },
    $: (k) => (k === '#rt' ? host : k === '#rt-date' ? {} : null),
    CarteTournee: { render: () => '' },
    dur: (n) => n + ' min',
    join: (...items) => items.filter(Boolean).join(' · '),
    icon: () => '',
    request: async () => ({
      stops: [stop],
      base: { personal: true, name: 'Point personnel' },
      legs: [
        { from: 'base', to: 'j', minutes: 15, km: 10 },
        { from: 'j', to: 'base', minutes: 25, km: 15 },
      ],
      service: { start: 1395, end: 1455, span: 60, idle: 0 },
      work: 20,
      minutes: 40,
      km: 25,
    }),
  });
  t.mount();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(box.innerHTML, /23:15.*00:15 \(J\+1\)/);
  assert.match(box.innerHTML, /Amplitude prévue.*60 min/);
  assert.match(box.innerHTML, /25 km/);
  assert.match(box.innerHTML, /Retour 00:15 \(J\+1\) · Point personnel/);
  assert.doesNotMatch(box.innerHTML, /agence/i);
});
