// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../server');
const { files } = require('../lib/source');

const aide = path.resolve(__dirname, '../public/aide');
const pages = ['responsable', 'technicien', 'faq'];

async function fixture(t) {
  const server = createServer({ filename: ':memory:', demo: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.close();
    await once(server, 'close');
  });
  let cookie = '';
  const get = (pathname) =>
    fetch(origin + pathname, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  const api = async (pathname, body) => {
    const res = await fetch(origin + '/api/' + pathname, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    assert.equal(res.status, 200);
    return res.json();
  };
  return { get, api };
}

test('notices : sans session, renvoi vers la connexion, aucun contenu servi', async (t) => {
  const { get } = await fixture(t);
  for (const name of [
    ...pages.map((p) => p + '.html'),
    'technicien.pdf',
    'aide.css',
    'img/technicien-ligne.jpg',
  ]) {
    const res = await get('/aide/' + name);
    assert.equal(res.status, 302, name);
    assert.equal(res.headers.get('location'), '/');
    assert.equal((await res.text()).length, 0);
  }
});

test('notices : le technicien lit son guide et la FAQ, jamais le guide du responsable', async (t) => {
  const { get, api } = await fixture(t);
  const state = await api('state');
  const tech = state.users.find((u) => u.role === 'tech' && u.active);
  await api('demo', { id: tech.id });
  assert.equal((await api('state')).me.role, 'tech');
  for (const [name, type] of [
    ['technicien.html', 'text/html'],
    ['faq.html', 'text/html'],
    ['technicien.pdf', 'application/pdf'],
    ['faq.pdf', 'application/pdf'],
    ['aide.css', 'text/css'],
    ['img/technicien-signature.jpg', 'image/jpeg'],
  ]) {
    const res = await get('/aide/' + name);
    assert.equal(res.status, 200, name);
    assert.match(res.headers.get('content-type'), new RegExp('^' + type));
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  }
  for (const name of ['responsable.html', 'responsable.pdf', 'img/responsable-connexion.jpg']) {
    const res = await get('/aide/' + name);
    assert.equal(res.status, 403, name);
    assert.doesNotMatch(await res.text(), /Guide du responsable/);
  }
});

test('notices : le responsable lit les trois notices et leurs PDF', async (t) => {
  const { get, api } = await fixture(t);
  assert.equal((await api('state')).me.role, 'admin');
  for (const name of pages) {
    const html = await get('/aide/' + name + '.html');
    assert.equal(html.status, 200, name);
    const pdf = await get('/aide/' + name + '.pdf');
    assert.equal(pdf.status, 200, name);
    assert.equal(
      Buffer.from(await pdf.arrayBuffer())
        .subarray(0, 5)
        .toString(),
      '%PDF-',
    );
  }
  assert.equal((await get('/aide/img/responsable-tableau-de-bord.jpg')).status, 200);
  assert.equal((await get('/aide/inconnue.html')).status, 404);
});

test('notices : pages statiques compatibles CSP, liens et illustrations présents, sources publiées', () => {
  for (const name of pages) {
    const html = fs.readFileSync(path.join(aide, name + '.html'), 'utf8');
    assert.match(html.split('\n')[1], /SPDX-License-Identifier: AGPL-3\.0-only/);
    // Aucun script, aucun gestionnaire en ligne, aucune ressource externe chargée.
    assert.doesNotMatch(html, /<script|\son[a-z]+=|javascript:/i, name);
    assert.doesNotMatch(html, /(?:src|href)="https?:\/\/[^"]*\.(?:css|js|png|jpg|woff2)"/i, name);
    for (const [, target] of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) {
      if (target === '/') continue;
      const file = path.resolve(aide, target);
      assert.ok(fs.existsSync(file), `${name} : lien absent ${target}`);
      if (/\.(html|css|jpg)$/.test(target))
        assert.ok(
          files.includes(path.relative(path.resolve(aide, '../..'), file).replaceAll('\\', '/')),
          target,
        );
    }
    // Le guide du technicien et la FAQ ne renvoient jamais vers le guide réservé au responsable.
    if (name !== 'responsable') assert.doesNotMatch(html, /responsable\.(html|pdf)/);
    assert.ok(fs.statSync(path.join(aide, name + '.pdf')).size > 10000);
  }
  // Pas d’adresse électronique ni de téléphone autres que ceux, fictifs ou publics, d’ElectroniSafe.
  for (const name of fs.readdirSync(aide).filter((f) => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(aide, name), 'utf8');
    for (const [mail] of html.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g))
      assert.equal(mail, 'contact@electronisafe.fr', name);
  }
});

test('menu Aide : le guide du responsable n’est proposé qu’au responsable', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '../public/app.js'), 'utf8');
  const source = app.slice(app.indexOf('function notices()'), app.indexOf('function help()'));
  const render = (admin) =>
    require('node:vm').runInNewContext(source + ';notices()', { admin, icon: () => '' });
  const links = (html) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(links(render(true)), [
    '/aide/responsable.html',
    '/aide/technicien.html',
    '/aide/faq.html',
  ]);
  assert.deepEqual(links(render(false)), ['/aide/technicien.html', '/aide/faq.html']);
  assert.match(app, /'Aide & support',\s*`\$\{notices\(\)\}/);
});
