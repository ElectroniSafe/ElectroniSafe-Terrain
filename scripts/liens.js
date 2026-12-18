// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const posix = path.posix;
const ignored = new Set(['.git', 'node_modules', 'data', 'coverage', 'dist', 'build', 'tmp', '.cache']);

// Conserver la casse exacte, même quand le système de fichiers l’ignore.
function inventory(root) {
  const paths = new Set(['.']);
  const documents = new Map();
  function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ignored.has(entry.name) || entry.name.endsWith('.sqlite.photos'))
        continue;
      const name = posix.join(dir, entry.name);
      paths.add(name);
      if (entry.isDirectory()) walk(name);
      else if (/\.(md|markdown)$/i.test(name))
        documents.set(name, parse(fs.readFileSync(path.join(root, name), 'utf8')));
    }
  }
  walk('.');
  return { paths, documents };
}

function linesOf(source) {
  let fence;
  return source
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => {
      const text = line.replace(/^\s*(?:>\s*)+/, '');
      if (fence) {
        if (fence.test(text)) fence = null;
        return '';
      }
      const start = /^ {0,3}(`{3,}|~{3,})/.exec(text);
      if (start) {
        fence = new RegExp('^ {0,3}' + start[1][0] + '{' + start[1].length + ',}\\s*$');
        return '';
      }
      return /^(\t| {4})/.test(text) ? '' : text;
    })
    .join('\n')
    .replace(/<!--[\s\S]*?(?:-->|$)|<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi, (block) =>
      block.replace(/[^\n]/g, ''),
    )
    .split('\n');
}

function slug(title) {
  return title
    .trim()
    .replace(/\s+#+$/, '')
    .replace(/<[^>]*>/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/&(?:amp|lt|gt|quot|apos);/gi, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
    .replaceAll(' ', '-');
}

// Cibles entre chevrons, chemins échappés et parenthèses dans un nom de fichier.
const destination = /^\s*(?:<([^>]+)>|((?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+))/;
const label = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
function parse(source) {
  const anchors = new Set(),
    definitions = new Set(),
    references = [],
    links = [];
  const lines = linesOf(source);
  for (const [i, text] of lines.entries()) {
    const title =
      /^ {0,3}#{1,6}\s+(.+)/.exec(text)?.[1] || (/^ {0,3}(?:=+|-+)\s*$/.test(lines[i + 1]) && text.trim());
    if (title) {
      const base = slug(title);
      let id = base;
      for (let n = 1; anchors.has(id); n++) id = base + '-' + n;
      anchors.add(id);
    }
    const line = text.replace(/(`+).*?\1(?!`)/g, 'code').replace(/\\\[/g, '');
    const add = (url) => links.push({ url, line: i + 1 });
    const target = (tail) => {
      const match = destination.exec(tail.trim() || lines[i + 1] || '');
      if (match) add(match[1] || match[2]);
    };
    const def = /^ {0,3}\[([^\]]+)\]:\s*(.*)/.exec(line);
    if (def) {
      definitions.add(label(def[1]));
      target(def[2]);
      continue;
    }
    if (line.includes('[')) {
      for (const match of line.matchAll(/\]\(/g)) target(line.slice(match.index + 2));
      for (const [, name, ref] of line.matchAll(/\[([^\[\]]+)\]\[([^\[\]]*)\]/g))
        references.push({ label: label(ref || name), line: i + 1 });
    }
    for (const [, name, , value] of line.matchAll(
      /<(?:a|img|h[1-6])\b[^>]*?\s(href|src|name|id)\s*=\s*(["'])(.*?)\2/gi,
    )) {
      if (/^(id|name)$/i.test(name)) anchors.add(value);
      else add(value);
    }
  }
  return { links, anchors, missing: references.filter((ref) => !definitions.has(ref.label)) };
}

function checkLinks(root = path.resolve(__dirname, '..')) {
  const { paths, documents } = inventory(root);
  const errors = [];
  let links = 0;
  for (const [name, doc] of documents) {
    for (const ref of doc.missing)
      errors.push(name + ' (ligne ' + ref.line + ') — référence non définie [' + ref.label + ']');
    for (const { url, line } of doc.links) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) continue;
      links++;
      const fail = (reason) => errors.push(name + ' (ligne ' + line + ') — ' + reason + ' « ' + url + ' »');
      const [raw, fragment = ''] = url.split('#', 2);
      let file, anchor;
      try {
        file = decodeURIComponent(raw.split('?')[0].replace(/\\([() ])/g, '$1'));
        anchor = decodeURIComponent(fragment);
      } catch {
        fail('encodage incorrect');
        continue;
      }
      const dir = file.startsWith('/') ? '.' : posix.dirname(name);
      const target = file ? posix.join(dir, file).replace(/\/$/, '') : name;
      if (!paths.has(target)) {
        fail('cible absente');
        continue;
      }
      const page = documents.get(target) || documents.get(posix.join(target, 'README.md'));
      if (anchor && page && !page.anchors.has(anchor)) fail('ancre absente');
    }
  }
  return { documents: documents.size, links, errors };
}

if (require.main === module) {
  const result = checkLinks();
  console.log(result.documents + ' documents Markdown, ' + result.links + ' liens internes vérifiés.');
  for (const error of result.errors) console.error(error);
  if (result.errors.length) process.exitCode = 1;
}
module.exports = { checkLinks };
