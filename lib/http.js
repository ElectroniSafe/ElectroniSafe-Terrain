// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const path = require('node:path');
const net = require('node:net');
const fs = require('node:fs/promises');
const { ensure, object } = require('./validation');

const assets = path.resolve(__dirname, '../public');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function headers(res, secure) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(), geolocation=(), camera=(self)');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "form-action 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
    ].join('; '),
  );
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function checkOrigin(req, publicOrigin) {
  const localPort = req.socket.localPort;
  const origins = publicOrigin
    ? [publicOrigin]
    : ['127.0.0.1', 'localhost', '[::1]'].map((host) => new URL('http://' + host + ':' + localPort));
  const origin = origins.find((url) => url.host === req.headers.host);
  ensure(origin, 403, 'Hôte non autorisé.');
  const source = req.headers.origin;
  const write = !['GET', 'HEAD'].includes(req.method);
  if (write || source) ensure(source === origin.origin, 403, 'Origine non autorisée.');
  const from = req.headers['sec-fetch-site'];
  if (write) ensure(!from || from === 'same-origin', 403, 'Origine non autorisée.');
}

// Adresse du visiteur pour les limites de tentatives. Derrière le proxy HTTPS de la même machine,
// le socket ne montre que le proxy : toutes les limites « par adresse » seraient alors communes à
// tous les visiteurs. Dans ce seul cas (proxy déclaré et connexion venue de la boucle locale), la
// dernière adresse de X-Forwarded-For, écrite par le proxy lui-même, est retenue. Les adresses
// placées avant par le visiteur sont ignorées. Une plage IPv6 /64 compte pour un seul visiteur.
function clientAddress(req, proxied) {
  const peer = String(req.socket.remoteAddress || '');
  let address = peer;
  if (proxied && (peer === '::1' || /^(::ffff:)?127\./.test(peer))) {
    const last = String(req.headers['x-forwarded-for'] || '')
      .split(',')
      .pop()
      .trim();
    if (net.isIP(last)) address = last;
  }
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!net.isIPv6(address)) return address;
  const [head, tail] = address.split('%')[0].split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const groups =
    tail === undefined ? start : [...start, ...Array(8 - start.length - end.length).fill('0'), ...end];
  return (
    groups
      .slice(0, 4)
      .map((group) => parseInt(group, 16).toString(16))
      .join(':') + '::/64'
  );
}

// Fichiers propres à la suite métier. Sans TERRAIN_SUITE, l’interface reste celle de la 0.6 :
// ils ne sont ni servis, ni référencés par la page, ni mis en cache par le service worker.
const suiteAssets = [
  '/portail.js',
  '/gouvernance.js',
  '/chantiers.js',
  '/chantiers.css',
  '/engagements.js',
  '/engagements.css',
  '/patrimoine.js',
  '/patrimoine.css',
];

const simpleAssets = [
  '/simplicite.js',
  '/proximite.js',
  '/bureau.js',
  '/journee.js',
  '/simplicite.css',
  '/bureau.css',
  '/journee.css',
];
async function serveAsset(res, pathname, suite = false, simplicite = false) {
  if (pathname === '/') pathname = '/index.html';
  const disabled = [...(suite ? [] : suiteAssets), ...(simplicite ? [] : simpleAssets)];
  ensure(!disabled.includes(pathname.toLowerCase()), 404, 'Fichier introuvable.');
  const type = types[path.extname(pathname)];
  ensure(type && /^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.[a-z0-9]+$/i.test(pathname), 404, 'Fichier introuvable.');
  const filename = path.join(assets, pathname);
  let file;
  try {
    const realpath = await fs.realpath(filename);
    ensure(realpath.startsWith(assets + path.sep), 404, 'Fichier introuvable.');
    file = await fs.readFile(realpath);
  } catch (error) {
    if (error.code === 'ENOENT') ensure(false, 404, 'Fichier introuvable.');
    throw error;
  }
  if (pathname.toLowerCase() === '/index.html' && disabled.length) {
    const lines = file.toString('utf8').split('\n');
    file = lines.filter((line) => !disabled.some((name) => line.includes('"' + name + '"'))).join('\n');
  }
  // Un cache distinct avec la suite : l’activer ou la retirer réinstalle l’interface hors ligne.
  if (pathname === '/sw.js' && suite)
    file = file
      .toString('utf8')
      .replace(/^(const CACHE = '[a-z0-9-]+)';$/m, simplicite ? "$1-suite-simple';" : "$1-suite';");
  res.setHeader('Content-Type', type);
  res.end(file);
}

function json(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJson(req, limit = 64 * 1024) {
  if (
    req.method === 'DELETE' &&
    !req.headers['transfer-encoding'] &&
    !Number(req.headers['content-length'])
  ) {
    return {};
  }
  ensure(
    /^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''),
    415,
    'Format JSON attendu.',
  );
  const tooLarge = 'Envoi trop volumineux. Enregistrez les photos en plusieurs fois.';
  ensure(!(Number(req.headers['content-length']) > limit), 413, tooLarge);
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    ensure(size <= limit, 413, tooLarge);
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    ensure(false, 400, 'Corps JSON invalide.');
  }
  return object(body);
}

module.exports = { headers, checkOrigin, clientAddress, serveAsset, json, readJson };
