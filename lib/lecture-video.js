// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { spawn } = require('node:child_process');
const { isIPv4 } = require('node:net');
const { join } = require('node:path');
const { ensure, identifier } = require('./validation');
const soap = 'http://www.w3.org/2003/05/soap-envelope';
const device = 'http://www.onvif.org/ver10/device/wsdl';
const command = `<s:Envelope xmlns:s="${soap}" xmlns:tds="${device}"><s:Body><tds:GetDeviceInformation/></s:Body></s:Envelope>`;
const limit = 64 * 1024;
const failure =
  'Lecture vidéo indisponible. Vérifiez le certificat, les droits ONVIF, le modèle et la cible du site.';
function check(condition) {
  if (!condition) throw Error(failure);
}
function privateAddress(ip) {
  if (typeof ip !== 'string' || !isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function credential(value) {
  return typeof value === 'string' && value.trim() && value.length <= 256 && !/[\p{Cc}\p{Cf}]/u.test(value);
}
// L'adresse et le nom TLS sont tous deux imposés par l'exploitant. Aucune
// résolution automatique, redirection ou configuration de cible par le client.
function targets(env, clientId) {
  try {
    if (!env.TERRAIN_VIDEO_TARGETS) return [];
    const map = JSON.parse(env.TERRAIN_VIDEO_TARGETS);
    check(map && typeof map === 'object' && !Array.isArray(map));
    const addresses = new Set(),
      origins = new Set(),
      ids = new Set(),
      matches = [];
    for (const [site, rows] of Object.entries(map)) {
      identifier(site);
      check(Array.isArray(rows) && rows.length <= 250);
      for (const row of rows) {
        check(
          Object.keys(row).every((key) =>
            ['id', 'brand', 'origin', 'address', 'auth', 'expected'].includes(key),
          ),
        );
        const { id, brand, origin, address, auth, expected } = row;
        check(typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(id));
        check(['Hikvision', 'Dahua'].includes(brand));
        check(typeof auth === 'string' && /^[A-Z][A-Z0-9_]{0,39}$/.test(auth));
        check(
          expected === undefined ||
            (typeof expected === 'string' && /^[A-Za-z0-9._/-]{1,180}$/.test(expected)),
        );
        check(privateAddress(address));
        check(typeof origin === 'string' && /^https:\/\/[a-zA-Z0-9.-]+(?::[1-9]\d{0,4})?\/?$/.test(origin));
        const url = new URL(origin);
        const host = url.hostname;
        const port = url.port || '443';
        check(
          url.protocol === 'https:' &&
            url.origin === origin.replace(/\/$/, '').replace(/:443$/, '').toLowerCase(),
        );
        if (isIPv4(host)) check(host === address);
        else
          check(
            host.length <= 253 &&
              host.includes('.') &&
              !/(^|\.)localhost$/i.test(host) &&
              host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
          );
        const endpoint = address + ':' + port;
        const siteKey = site + ':' + id.toLowerCase();
        check(!addresses.has(endpoint) && !origins.has(url.origin) && !ids.has(siteKey));
        addresses.add(endpoint);
        origins.add(url.origin);
        ids.add(siteKey);
        if (site !== clientId) continue;
        const user = env[`TERRAIN_VIDEO_${auth}_USER`],
          password = env[`TERRAIN_VIDEO_${auth}_PASSWORD`];
        if (
          !credential(user) ||
          user.includes(':') ||
          !credential(password) ||
          user === id ||
          password === id
        )
          continue;
        matches.push({
          id,
          brand,
          address,
          host,
          port,
          expected,
          user,
          password,
          url: url.origin + '/onvif/device_service',
        });
      }
    }
    return matches;
  } catch {
    return [];
  }
}
// Tout contenu variable passe par stdin. Les contrôles et les retours à la
// ligne sont refusés dès la configuration, les guillemets sont échappés ici.
const quote = (s) => '"' + s.replace(/[\\"]/g, '\\$&') + '"';
function options(target) {
  const { url, host, address, port, user, password } = target;
  return (
    [
      'url = ' + quote(url),
      ...(host === address ? [] : ['resolve = ' + quote(`${host}:${port}:${address}`)]),
      'user = ' + quote(user + ':' + password),
      'header = ' +
        quote(`Content-Type: application/soap+xml; charset=utf-8; action="${device}/GetDeviceInformation"`),
      'header = "Accept: application/soap+xml"',
      'data-binary = ' + quote(command),
    ].join('\n') + '\n'
  );
}
async function request(target, launch) {
  const windows = process.platform === 'win32';
  const env = windows ? { SystemRoot: process.env.SystemRoot } : {};
  const executable = windows ? join(env.SystemRoot, 'System32', 'curl.exe') : '/usr/bin/curl';
  const args = [
    '-q',
    '--silent',
    '--fail',
    '--digest',
    '--no-location',
    '--max-redirs',
    '0',
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '--globoff',
    '--noproxy',
    '*',
    '--tlsv1.2',
    '--connect-timeout',
    '4',
    '--max-time',
    '12',
    '--max-filesize',
    String(limit),
    '--write-out',
    '\n%{http_code}\t%{content_type}',
    '--config',
    '-',
  ];
  return new Promise((resolve, reject) => {
    const child = launch(executable, args, {
      shell: false,
      windowsHide: true,
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let bytes = 0,
      ended = false;
    const chunks = [];
    const fail = () => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      child.kill();
      reject(Error(failure));
    };
    const timer = setTimeout(fail, 13000);
    child.once('error', fail);
    child.stdin.once('error', fail);
    child.stdout.once('error', fail);
    child.stdout.on('data', (chunk) => {
      if (ended) return;
      bytes += chunk.byteLength;
      if (bytes > limit + 256) return fail();
      chunks.push(chunk);
    });
    child.once('close', (code) => {
      if (ended) return;
      if (code !== 0) return fail();
      const payload = Buffer.concat(chunks);
      const trailer = payload.lastIndexOf(10);
      if (
        trailer < 1 ||
        trailer > limit ||
        !/^200\t(?:application\/soap\+xml|text\/xml)(?:\s*;[^\r\n]*)?$/i.test(
          payload.subarray(trailer + 1).toString('ascii'),
        )
      )
        return fail();
      ended = true;
      clearTimeout(timer);
      resolve(payload.subarray(0, trailer));
    });
    child.stdin.end(options(target));
  });
}

// Sous-ensemble XML fermé pour la seule réponse attendue. Aucune DTD,
// référence externe, entité personnalisée, instruction ou donnée binaire.
function information(bytes, brand) {
  const source = new TextDecoder('utf-8', { fatal: true })
    .decode(bytes)
    .replace(
      /^\s*<\?xml\s+version\s*=\s*['"]1\.0['"](?:\s+encoding\s*=\s*['"]utf-8['"])?(?:\s+standalone\s*=\s*['"](?:yes|no)['"])?\s*\?>/i,
      '',
    );
  const root = { nodes: [], text: '', ns: new Map() },
    stack = [root];
  const attr = /\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/y;
  let offset = 0,
    count = 0;
  while (offset < source.length) {
    const element = stack.at(-1);
    if (source[offset] !== '<') {
      const next = source.indexOf('<', offset);
      const end = next === -1 ? source.length : next;
      element.text += source.slice(offset, end);
      offset = end;
      continue;
    }
    const end = source.indexOf('>', offset);
    check(end > offset && end - offset <= 8192);
    const raw = source.slice(offset + 1, end).trimEnd();
    offset = end + 1;
    if (raw.startsWith('/')) {
      check(stack.length > 1 && raw.slice(1) === element.tag);
      stack.pop();
      continue;
    }
    const tag = /^(?:[a-zA-Z_][\w.-]*:)?[a-zA-Z_][\w.-]*/.exec(raw)?.[0];
    check(tag && stack.length <= 9 && ++count <= 96);
    const ns = new Map(element.ns),
      seen = new Set();
    let i = tag.length;
    while (i < raw.length) {
      attr.lastIndex = i;
      const match = attr.exec(raw);
      if (!match) break;
      const name = match[1],
        value = match[2] ?? match[3];
      check(!seen.has(name));
      seen.add(name);
      if (name === 'xmlns') ns.set('', value);
      else if (name.startsWith('xmlns:')) ns.set(name.slice(6), value);
      i = attr.lastIndex;
    }
    const suffix = raw.slice(i).trim();
    check(suffix === '' || suffix === '/');
    const [prefix, name] = tag.includes(':') ? tag.split(':') : ['', tag];
    const node = { tag, name, namespace: ns.get(prefix), ns, nodes: [], text: '' };
    element.nodes.push(node);
    if (!suffix) stack.push(node);
  }
  check(stack.length === 1 && root.nodes.length === 1 && !root.text.trim());
  function one(parent, name, namespace) {
    const matches = parent.nodes.filter((n) => n.name === name);
    check(matches.length === 1 && matches[0].namespace === namespace && !parent.text.trim());
    return matches[0];
  }
  const envelope = one(root, 'Envelope', soap);
  check(envelope.nodes.every((n) => n.namespace === soap && ['Header', 'Body'].includes(n.name)));
  const body = one(envelope, 'Body', soap);
  check(body.nodes.length === 1);
  const result = one(body, 'GetDeviceInformationResponse', device);
  function field(name) {
    const entry = one(result, name, device);
    const value = entry.text.trim();
    check(!entry.nodes.length && value.length <= 180 && /^[\p{L}\d][\p{L}\d _.,+()/-]*$/u.test(value));
    return value;
  }
  const manufacturer = field('Manufacturer').toUpperCase();
  check(
    brand === 'Hikvision'
      ? /^(?:HANGZHOU )?HIKVISION(?: DIGITAL TECHNOLOGY(?: CO\.?,? LTD\.?)?)?$/.test(manufacturer)
      : /^(?:ZHEJIANG )?DAHUA(?: TECHNOLOGY(?: CO\.?,? LTD\.?)?)?$/.test(manufacturer),
  );
  return { serial: field('SerialNumber'), model: field('Model'), online: true };
}
async function read(target, launch = spawn) {
  try {
    const result = information(await request(target, launch), target.brand);
    check(!target.expected || result.serial.toUpperCase() === target.expected.toUpperCase());
    for (const key of [target.user, target.password])
      for (const field of [result.serial, result.model]) {
        check(key !== field && (key.length < 5 || !field.includes(key)));
      }
    return [result];
  } catch {
    ensure(false, 502, failure);
  }
}
module.exports = { targets, read };
