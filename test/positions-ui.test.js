'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { Script } = require('node:vm');

const source = new Script(readFileSync(require.resolve('../public/positions'), 'utf8') + '\nPositions;');
function ui(options = {}) {
  return source.runInNewContext({
    admin: true,
    editing: false,
    db: { demo: true },
    icon: () => '',
    esc: (s) => String(s).replaceAll('<', '&lt;'),
    join: (...values) => values.filter(Boolean).join(' · '),
    field: (name, title, value) => `<input name="${name}" value="${value}">`,
    ...options,
  });
}
const site = {
  id: 's',
  country: 'FR',
  lat: 45.5,
  lng: 6,
  precision: 'street',
  geoSource: 'ign',
  geoDate: '2030-01-01T10:00:00Z',
};

test('pays, précision, origine, date et alerte selon la qualité de l’adresse', () => {
  const panel = ui();
  const start = panel.fields({});
  assert.match(start, /name="country" value="FR"/);
  assert.match(start, /calculée à l’enregistrement/);
  const precise = panel.panel({ ...site, precision: 'housenumber' });
  assert.match(precise, /Numéro de rue.*IGN.*2030/);
  assert.doesNotMatch(precise, /pos-caution/);
  assert.match(panel.fields(site), /pos-caution.*Rue.*déplacez le repère/);
  assert.match(panel.fields({ ...site, precision: 'city' }), /pos-caution.*Commune/);
  assert.match(panel.panel({ id: 's', country: 'IT', precision: 'unknown' }), /pos-caution.*ce pays/);
  assert.match(
    panel.fields({ ...site, precision: 'manual', geoSource: 'manual' }),
    /Repère manuel.*prioritaire/,
  );
  assert.doesNotMatch(ui({ admin: false }).fields(site), /name="lat"|tabindex="0"/);
});

function fixture() {
  const controls = Object.fromEntries(
    ['lat', 'lng', 'country', 'address', 'city', 'zip'].map((k) => [
      k,
      {
        value: k === 'country' ? 'FR' : '',
        addEventListener(name, fn) {
          this[name] = fn;
        },
      },
    ]),
  );
  const map = {
    clientHeight: 210,
    clientWidth: 360,
    setPointerCapture() {},
    getBoundingClientRect: () => ({ width: 360, height: 210, left: 0, top: 0 }),
  };
  const pin = { style: {}, contains: (el) => el === pin };
  const nodes = {
    '.pos-map': map,
    '.pos-marker': pin,
    '.pos-ground': { style: {} },
    '.pos-info': {},
    '.pos-reset': {},
    '.pos-value': {},
  };
  const host = {
    elements: controls,
    dataset: {},
    querySelector: () => ({ querySelector: (k) => nodes[k], querySelectorAll: () => [{}, {}] }),
  };
  const api = ui();
  const read = () => {
    const body = { ...site };
    api.read(body, host);
    return body;
  };
  return { map, pin, nodes, controls, read, mount: (o) => api.mount(host, o) };
}

test('la carte indicative ne devient jamais une position enregistrée implicitement', () => {
  const { mount, pin, read, nodes } = fixture();
  mount({ id: 's', country: 'FR', geoHint: { lat: 45, lng: 6 } });
  assert.equal(pin.hidden, true);
  assert.match(nodes['.pos-value'].textContent, /indicative/);
  assert.deepEqual(read(), { id: 's', country: 'FR' });
});

test('déplacement du repère à la souris ou au clavier, correction et changement d’adresse', () => {
  const { map, pin, mount, read, controls, nodes } = fixture();
  mount(site);
  assert.equal(pin.hidden, false);
  assert.deepEqual(read(), { id: 's', country: 'FR' });
  const pointer = { pointerId: 1, button: 0, target: pin, isPrimary: true, clientX: 180, clientY: 100 };
  map.onpointerdown(pointer);
  map.onpointermove({ ...pointer, clientX: 202 });
  map.onpointerup({ ...pointer, clientX: 202 });
  const moved = read();
  assert.equal(moved.manualPosition, true);
  assert.equal(moved.lat, site.lat);
  assert.ok(moved.lng > site.lng);
  map.onkeydown({ key: 'ArrowUp', preventDefault() {} });
  assert.ok(read().lat > site.lat);
  nodes['.pos-reset'].onclick();
  assert.deepEqual(read(), { id: 's', country: 'FR' });
  controls.lat.value = '0';
  controls.lng.value = '';
  controls.lng.oninput();
  assert.throws(read, /deux coordonnées/);
  controls.lng.value = '0';
  controls.lng.oninput();
  assert.deepEqual(read(), { id: 's', country: 'FR', manualPosition: true, lat: 0, lng: 0 });
  controls.country.value = 'it';
  controls.country.change();
  assert.deepEqual(read(), { id: 's', country: 'IT' });
  assert.equal(pin.hidden, true);
});

test('recalcul réservé au patron, en lots de cinq identifiants avec bilan des sites à corriger', async () => {
  const clients = Array.from({ length: 12 }, (_, i) => ({ id: String(i), name: 'Site ' + i }));
  const calls = [],
    button = { nextElementSibling: { querySelector: () => ({}), firstElementChild: {}, isConnected: true } };
  const deps = {
    db: { clients, demo: true },
    $: () => ({}),
    many: String,
    confirm: () => true,
    load: async () => {},
    render() {},
    byId: (table, id) => clients[+id],
    fullAddress: () => '<adresse>',
    btn: () => '',
    request: async (path, body) => {
      assert.equal(path, 'positions/recalculate');
      assert.deepEqual(Object.keys(body), ['ids']);
      calls.push(body.ids.length);
      return {
        items: body.ids.map((id) => ({
          id,
          precision: ['manual', 'street', 'city', 'unknown'][+id] || 'housenumber',
        })),
      };
    },
  };
  await ui({ ...deps, admin: false }).recalculate(button);
  assert.deepEqual(calls, []);
  await ui(deps).recalculate(button);
  assert.deepEqual(calls, [5, 5, 2]);
  const report = button.nextElementSibling.innerHTML;
  assert.match(report, /12 \/ 12.*8 au numéro.*1 repère manuel.*3 à vérifier/);
  assert.match(report, /Site 1.*Site 2.*Site 3/s);
  assert.doesNotMatch(report, /<adresse>|Site 0|Site 4/);
});
