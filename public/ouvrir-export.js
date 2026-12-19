// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

// Utilitaire autonome pour Node.js 24 ou plus récent (essayé avec la 26). Aucun accès au réseau ni paquet à installer.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { promisify } = require('node:util');
const { Writable } = require('node:stream');
const { createInterface } = require('node:readline');
const magic = Buffer.from('Terrain-Export-v1\n');
const frameSize = 1024 * 1024;
const saltLength = 16;
const tagLength = 16;

async function derive(phrase, salt) {
  return promisify(crypto.scrypt)(phrase, salt, 32, { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 });
}
function nonce(index) {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(index), 4);
  return iv;
}
const damaged = () => Error('Phrase incorrecte ou archive endommagée, incomplète ou modifiée.');
async function decrypt(filename, phrase, destination = filename + '.tar') {
  const input = await fs.open(filename, 'r');
  let key,
    out,
    complete = false;
  async function read(length) {
    const buffer = Buffer.allocUnsafe(length);
    let pos = 0;
    while (pos < length) {
      const { bytesRead } = await input.read(buffer, pos, length - pos, null);
      if (!bytesRead) throw damaged();
      pos += bytesRead;
    }
    return buffer;
  }
  try {
    const header = await read(magic.length + saltLength);
    if (!header.subarray(0, magic.length).equals(magic)) throw damaged();
    key = await derive(phrase, header.subarray(magic.length));
    for (let i = 0; ; i++) {
      const length = await read(4);
      const n = length.readUInt32BE();
      if (n > frameSize) throw damaged();
      const cipher = crypto.createDecipheriv('aes-256-gcm', key, nonce(i));
      cipher.setAAD(Buffer.concat([header, length]));
      const chunk = await read(n);
      cipher.setAuthTag(await read(tagLength));
      let clear;
      try {
        clear = Buffer.concat([cipher.update(chunk), cipher.final()]);
      } catch {
        throw damaged();
      }
      // Le bloc vide authentifié est obligatoire. Tout octet après lui est une erreur.
      if (n === 0) {
        if (!out || (await input.read(Buffer.alloc(1), 0, 1, null)).bytesRead) throw damaged();
        await out.sync();
        complete = true;
        return destination;
      }
      out ??= await fs.open(destination, 'wx', 0o600);
      try {
        await out.writeFile(clear);
      } finally {
        clear.fill(0);
      }
    }
  } finally {
    key?.fill(0);
    await input.close();
    if (out) {
      try {
        await out.close();
      } finally {
        if (!complete) await fs.unlink(destination);
      }
    }
  }
}
async function prompt() {
  const input = process.stdin;
  const terminal = !!input.isTTY;
  const muted = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const rl = createInterface({ input, terminal, output: muted, historySize: 0 });
  if (terminal) process.stderr.write('Phrase de déchiffrement (saisie masquée) : ');
  try {
    return await new Promise((resolve, reject) => {
      rl.once('line', resolve);
      rl.once('SIGINT', () => reject(Error('Annulé.')));
      rl.once('close', () => reject(Error('Phrase absente.')));
    });
  } finally {
    rl.close();
    if (terminal) process.stderr.write('\n');
  }
}
async function main() {
  if (process.argv.length !== 3) throw Error('Utilisation : node ouvrir-export.js fichier.terrain');
  const destination = await decrypt(process.argv[2], await prompt());
  console.log(
    `Archive vérifiée et déchiffrée dans ${destination}. Ouvrez-la avec un lecteur TAR et consultez LIRE-MOI.txt.`,
  );
}
if (require.main === module)
  main().catch((error) => {
    console.error(
      error.code === 'EEXIST'
        ? 'Fichier de sortie déjà présent. Déplacez-le avant de recommencer.'
        : error.message,
    );
    process.exitCode = 1;
  });
module.exports = { magic, frameSize, saltLength, derive, nonce, decrypt };
