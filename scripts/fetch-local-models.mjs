#!/usr/bin/env node
/* Fetches the models that are packaged with the extension (voices, dictation, translation: ~190 MB) into extension/, from their public
 * sources listed in scripts/local-models.json, and checks every file against its sha256. They are not kept in git; run this once after
 * cloning, then node scripts/sync-browser-copies.mjs.
 *
 *   node scripts/fetch-local-models.mjs
 *
 * Needs `tar` (with bzip2) for the two .tar.bz2 voice archives. Files that are already there and match are left alone.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync, rmSync, copyFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(readFileSync(path.join(root, 'scripts/local-models.json'), 'utf8')).files;
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const work = mkdtempSync(path.join(tmpdir(), 'ctp-models-'));
const downloads = new Map();

async function download(url, name) {
  if (downloads.has(url)) return downloads.get(url);
  const target = path.join(work, name);
  process.stdout.write(`  downloading ${url.split('/').slice(-1)[0]} … `);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
  console.log('ok');
  downloads.set(url, target);
  return target;
}
const extracted = new Map();
function extract(archive) {
  if (!extracted.has(archive)) {
    const dir = archive + '.d';
    mkdirSync(dir, { recursive: true });
    execFileSync('tar', ['xjf', archive, '-C', dir]);
    extracted.set(archive, dir);
  }
  return extracted.get(archive);
}
// The CMU dictionary: first pronunciation of every word (the packaged file is smaller and the voice needs one).
function firstPronunciations(text) {
  const seen = new Set(), out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const space = line.indexOf(' '), word = line.slice(0, space);
    if (word.endsWith(')') || seen.has(word)) continue;
    seen.add(word); out.push(word + ' ' + line.slice(space + 1).trim());
  }
  return out.join('\n') + '\n';
}

let fetched = 0, kept = 0;
for (const item of spec) {
  const dest = path.join(root, 'extension', item.dest);
  if (existsSync(dest) && sha(dest) === item.sha256) { kept++; continue; }
  mkdirSync(path.dirname(dest), { recursive: true });
  if (item.archive) {
    const archive = await download(item.archive, item.archive.split('/').slice(-1)[0]);
    copyFileSync(path.join(extract(archive), item.entry), dest);
  } else if (item.transform === 'cmudict-first-pronunciation') {
    const file = await download(item.url, 'cmudict.dict');
    writeFileSync(dest, firstPronunciations(readFileSync(file, 'latin1')));
  } else {
    copyFileSync(await download(item.url, item.dest.replace(/\//g, '_')), dest);
  }
  if (sha(dest) !== item.sha256) throw new Error(`${item.dest}: sha256 does not match (the source changed?)`);
  fetched++;
}
rmSync(work, { recursive: true, force: true });
// The list of files of each speech model, which the extension reads at run time (speech/engine/local-models.js).
const packages = {};
for (const item of spec) {
  const m = /^speech\/models\/([^/]+)\/(.+)$/.exec(item.dest);
  if (!m) continue;
  (packages[m[1]] ||= { files: [], size: 0 }).files.push({ path: m[2], size: item.size });
  packages[m[1]].size += item.size;
}
for (const name of Object.keys(packages)) packages[name].files.sort((a, b) => a.path.localeCompare(b.path));
writeFileSync(path.join(root, 'extension/speech/models/manifest.json'), JSON.stringify({ schema: 2, packages }, null, 1));
console.log(`models: ${fetched} fetched, ${kept} already in place`);
