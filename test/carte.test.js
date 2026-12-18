// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { render, project, unproject, tuiles } = require('../public/carte');

const first = { id: 'a', name: 'Atelier', city: 'Chambéry', lat: 45.57, lng: 5.92 };
const last = { id: 'b', name: 'Hôtel', city: 'Albertville', lat: 45.67, lng: 6.39, proposed: true };
const share = { id: 'c', city: first.city, lat: first.lat, lng: first.lng };

function maps(input) {
  const html = render(input);
  const views = Array.from(html.matchAll(/<svg [^>]+>(.*?)<\/svg>/gs), (m) => m[1]);
  assert.equal(views.length, 2);
  assert.doesNotMatch(html, /NaN|Infinity|undefined|https?:/);
  return views;
}
const places = (svg) =>
  Array.from(svg.matchAll(/<g transform="translate\(([\d.]+),([\d.]+)\)" class="ct-stop/g), (m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));

test('projection sur grand et petit écrans, nord en haut, échelle proportionnelle, agence et proposition', () => {
  const base = { name: 'Agence', city: 'Cognin', lat: 45.55, lng: 5.87 };
  const stops = [first, last];
  const legs = [
    { from: 'base', to: 'a' },
    { from: 'a', to: 'b' },
    { from: 'b', to: 'base' },
  ];
  for (const view of maps({ stops, base, legs })) {
    const [depot, a, b] = places(view);
    assert(depot.x < a.x && a.x < b.x && depot.y > a.y && a.y > b.y);
    assert.match(view, /class="ct-stop ct-depot"/);
    assert.match(view, /class="ct-stop ct-new"/);
    assert.match(view, /class="ct-compass"[^>]*>\s*<text[^>]+>N<\/text>/);
    assert.match(view, /class="ct-scale".*?\d+ km<\/text>/s);
    assert.equal(view.match(/ct-estimate/g).length, 3);
    assert.doesNotMatch(view, /savoie\.svg/);
  }
});

test('la carte suit les points routiers et distingue une estimation du tracé fourni', () => {
  const stops = [first, last, share];
  const path = [
    [first.lng, first.lat],
    [6.25, 45.46],
    [last.lng, last.lat],
  ];
  const legs = [
    { from: 'a', to: 'b', path },
    {
      from: 'b',
      to: 'c',
      path: [
        [6, 45],
        ['x', null],
      ],
    },
  ];
  for (const view of maps({ stops, legs })) {
    const lines = Array.from(view.matchAll(/<polyline class="([^"]+)" points="([^"]+)"/g));
    assert.equal(lines.length, 2);
    assert.doesNotMatch(lines[0][1], /ct-estimate/);
    const points = lines[0][2].split(' ').map((p) => p.split(',').map(Number));
    assert.equal(points.length, 3);
    assert(points[1][1] > points[0][1] && points[1][1] > points[2][1]);
    assert.match(lines[1][1], /ct-estimate/);
    assert.equal(lines[1][2].split(' ').length, 2);
  }
});

test('dix arrêts au même endroit ont dix repères distincts, un seul nom de ville et aucune position inventée', () => {
  const stops = Array.from({ length: 10 }, (_, i) => ({ ...first, id: String(i) }));
  for (const view of maps({ stops, towns: [first] })) {
    const pins = places(view);
    assert.equal(pins.length, 10);
    for (const [i, p] of pins.entries()) {
      for (const q of pins.slice(i + 1)) assert(Math.hypot(p.x - q.x, p.y - q.y) >= 32);
    }
    assert.equal(view.match(/class="ct-city"/g).length, 1);
    assert.equal(view.match(/<path d="M[\d.]+,[\d.]+L/g).length, 10);
    assert.doesNotMatch(view, /<polyline/);
  }
});

test('absence de position, maintien des numéros et aucun lien fictif à travers l’arrêt inconnu', () => {
  const absent = { id: 'bad', lat: null, lng: null };
  const stops = [first, absent, last];
  const legs = [
    { from: 'a', to: 'bad' },
    { from: 'bad', to: 'b' },
  ];
  for (const view of maps({ stops, legs })) {
    assert.equal(places(view).length, 2);
    assert.match(view, />1<\/text>/);
    assert.match(view, />3<\/text>/);
    assert.doesNotMatch(view, />2<\/text>|<polyline/);
  }
  assert.match(render({ stops, legs }), /arrêt sans position/);
  assert.match(render({ stops: [absent], base: first }), /Aucune position/);
});

test('le texte des fiches et les données de trajet restent du texte sans HTML actif', () => {
  const value = '"><script>alert(1)</script><img src=x>';
  const stops = [
    { ...first, name: value, city: value },
    { ...last, lng: value },
  ];
  for (const view of maps({ stops, towns: [{ ...last, city: value }] })) {
    assert.equal(places(view).length, 1);
    assert.match(view, /&lt;script&gt;/);
    assert.doesNotMatch(view, /<script|<img|<iframe/);
  }
});

test('la démo conserve son fond local et ne demande jamais de tuile', () => {
  const demo = render({ stops: [first], demo: true });
  assert.match(demo, /savoie\.svg#tournee/);
  assert.doesNotMatch(demo, /\/api\/tiles/);
  const production = render({ stops: [first] });
  assert.doesNotMatch(production, /savoie\.svg/);
  assert.match(production, /© IGN/);
  const images = Array.from(production.matchAll(/<image [^>]+href="([^"]+)"/g), (m) => m[1]);
  assert(images.length > 0);
  for (const image of images) assert.match(image, /^\/api\/tiles\/FR\/18\/\d+\/\d+\.png$/);
});

test('mêmes pixels Web Mercator pour les repères, leur déplacement manuel et les tuiles', () => {
  assert.deepEqual(project({ lat: 0, lng: 0 }, 1), { x: 256, y: 256 });
  for (const level of [0, 1, 13, 18]) {
    for (const point of [first, last, { lat: -33.45, lng: 151.1 }]) {
      const { lat, lng } = unproject(project(point, level), level);
      assert(Math.abs(lat - point.lat) < 1e-8);
      assert(Math.abs(lng - point.lng) < 1e-8);
    }
  }
  const center = { lat: 0, lng: 0, width: 256, height: 256, zoom: 1 };
  const tiles = tuiles(center);
  assert.equal(tiles.match(/<img /g).length, 4);
  assert.match(tiles, /src="\/api\/tiles\/FR\/1\/0\/0.png"[^>]+left:-128px;top:-128px/);
  assert.match(tiles, /src="\/api\/tiles\/FR\/1\/1\/1.png"[^>]+left:128px;top:128px/);
  assert.doesNotMatch(tuiles({ ...center, demo: true }), /<img|\/api\/tiles/);
  for (const invalid of [{ lat: NaN }, { width: Infinity }, { zoom: 19 }, { zoom: -1 }])
    assert.equal(tuiles({ ...center, ...invalid }), '');
});

test('aucune requête hors France sans serveur, attribution du fond configuré échappée', () => {
  const site = { ...last, country: 'CH' };
  const input = { ...site, zoom: 15, width: 310, height: 206 };
  for (const view of [render({ stops: [first, site] }), tuiles(input)]) {
    assert.doesNotMatch(view, /\/api\/tiles/);
    assert.match(view, /Aucun fond routier configuré hors de France/);
  }
  const config = { foreignTiles: true, foreignAttribution: '© "Carte" <script>test</script>' };
  for (const view of [render({ stops: [first, site], maps: config }), tuiles({ ...input, maps: config })]) {
    assert.match(view, /\/api\/tiles\/CH\//);
    assert.doesNotMatch(view, /\/api\/tiles\/FR\/|<script>|https?:/);
    assert.match(view, /© &quot;Carte&quot; &lt;script&gt;/);
  }
  assert.doesNotMatch(tuiles({ ...input, maps: config, country: '../' }), /\/api\/tiles/);
});

test('les deux vues gardent tous les sommets routiers et une estimation reste en pointillés', () => {
  const path = Array.from({ length: 1201 }, (_, i) => [
    first.lng + ((last.lng - first.lng) * i) / 1200,
    first.lat + 0.9 * Math.sin((i * Math.PI) / 1200),
  ]);
  path[path.length - 1] = [last.lng, last.lat];
  const legs = [
    { from: 'a', to: 'b', path },
    { from: 'b', to: 'a', estimated: true },
  ];
  for (const view of maps({ stops: [first, last], legs })) {
    const [, shape] = view.match(/<polyline class="ct-leg ct-new" points="([^"]+)"/);
    assert.equal(shape.split(' ').length, path.length);
    assert.match(view, /class="ct-leg ct-new ct-estimate"/);
    const [, bottom] = view.match(/class="ct-scale" transform="translate\(18 ([\d.]+)\)"/);
    for (const point of shape.split(' ')) {
      const [x, y] = point.split(',').map(Number);
      assert(x >= 0 && y >= 0 && y < Number(bottom));
    }
  }
});

test('le passage de la ligne de changement de date garde les tuiles dans leur matrice', () => {
  const stops = [
    { ...first, lng: 179.99 },
    { ...last, lng: -179.99 },
  ];
  const html = render({ stops });
  const images = Array.from(html.matchAll(/\/api\/tiles\/FR\/(\d+)\/(\d+)\/(\d+)\.png/g));
  assert(images.length);
  for (const [, z, x, y] of images) {
    assert(+z >= 10 && +z <= 18);
    assert(+x < 2 ** z && +y < 2 ** z);
  }
});
