// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Produit les versions PDF des notices d’utilisation (public/aide/*.pdf) avec Chrome ou Edge sans fenêtre.
// Usage : node scripts/notices-pdf.js   (variable CHROME_PATH pour un autre navigateur Chromium)
// Les pages sont servies par un petit serveur local en lecture seule, le temps de l’impression,
// pour que la police et les images se chargent comme dans Terrain. Aucune donnée n’est lue.
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

const root = path.resolve(__dirname, '../public');
const notices = ['responsable', 'technicien', 'faq'];
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function browser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const found = candidates.find((file) => fs.existsSync(file));
  if (!found) throw new Error('Chrome introuvable : définissez CHROME_PATH.');
  return found;
}

function serve() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const file = path.join(root, pathname);
    const type = types[path.extname(file)];
    if (!type || !file.startsWith(root + path.sep) || !fs.existsSync(file)) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': type });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function print(chrome, url, output) {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-pdf-header-footer',
    '--virtual-time-budget=8000',
    '--print-to-pdf=' + output,
    url,
  ];
  return new Promise((resolve, reject) =>
    execFile(chrome, args, { windowsHide: true, timeout: 120000 }, (error) =>
      error ? reject(error) : resolve(),
    ),
  );
}

async function main() {
  const chrome = browser();
  const server = await serve();
  const { port } = server.address();
  try {
    for (const name of notices) {
      const output = path.join(root, 'aide', name + '.pdf');
      await print(chrome, `http://127.0.0.1:${port}/aide/${name}.html`, output);
      const size = fs.statSync(output).size;
      if (size < 10000) throw new Error('PDF incomplet : ' + name);
      console.log(`${name}.pdf · ${Math.round(size / 1024)} Kio`);
    }
  } finally {
    server.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
