#!/usr/bin/env node
/* Fetches the translation and voice models (~110 MB) into models-src/<package>/, from their public sources listed in
 * scripts/local-models.json, and checks every file against its sha256. The models are not in the extension package and not in git:
 * they are downloaded by the extension on first use from our mirrors (Cloudflare R2 / GitHub, see lib/model-store.js).
 * Run this to rebuild the mirror: then node scripts/build-model-catalog.mjs and upload dist/model-mirror/.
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

// the old layout of local-models.json → models-src/<package>/<file>
function destFor(d) {
  let m = /^translate\/models\/(zhen|enzh)\/(.+)$/.exec(d); if (m) return `translate-${m[1]}/${m[2]}`;
  m = /^speech\/models\/tts-zh\/(.+)$/.exec(d); if (m) return `voice-xiaoya/${m[1]}`;
  return null;
}
let fetched = 0, kept = 0;
for (const item of spec.filter(i => destFor(i.dest))) {
  const dest = path.join(root, 'models-src', destFor(item.dest));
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
console.log(`models: ${fetched} fetched, ${kept} already in place`);
