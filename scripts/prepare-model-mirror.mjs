#!/usr/bin/env node
/* Prepares a mirror of the voice / dictation models for GitHub (and jsDelivr, which serves GitHub repositories).
 *
 *   node scripts/prepare-model-mirror.mjs [outDir]          (default: dist/hsk-speech-models)
 *   node scripts/prepare-model-mirror.mjs --dry-run         (only reads the manifest, downloads nothing)
 *
 * It downloads manifest.json and every piece from the main source, checks each piece against its sha256 and lays them out as
 *   <outDir>/models/manifest.json
 *   <outDir>/models/<package>/<version>/<piece>.bin
 * which is exactly what extension/speech/sources.js expects at
 *   https://raw.githubusercontent.com/<owner>/hsk-speech-models/main/models   and   https://cdn.jsdelivr.net/gh/<owner>/hsk-speech-models@main/models
 * Nothing is uploaded: create the repository yourself, commit <outDir> to it and push (the pieces are 16 MB each, ~262 MB in all). */
import { createHash } from 'node:crypto';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

const MAIN = 'https://speech.hsk-tutor.com/models';
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const out = path.resolve(args.find(a => !a.startsWith('--')) || 'dist/hsk-speech-models');

const manifestText = await (await fetch(MAIN + '/manifest.json')).text();
const manifest = JSON.parse(manifestText);
if (manifest.schema !== 1) throw new Error('unknown manifest schema ' + manifest.schema);
let total = 0;
for (const [name, pkg] of Object.entries(manifest.packages)) total += pkg.size;
console.log(`${Object.keys(manifest.packages).length} packages, ${(total / 1048576).toFixed(0)} MB`);
if (dry) { for (const [name, pkg] of Object.entries(manifest.packages)) console.log(` ${name} v${pkg.version}: ${pkg.chunks.length} pieces`); process.exit(0); }

await mkdir(path.join(out, 'models'), { recursive: true });
await writeFile(path.join(out, 'models', 'manifest.json'), manifestText);
for (const [name, pkg] of Object.entries(manifest.packages)) {
  const dir = path.join(out, 'models', name, String(pkg.version));
  await mkdir(dir, { recursive: true });
  for (const chunk of pkg.chunks) {
    const file = path.join(dir, chunk.name);
    const have = await stat(file).catch(() => null);
    if (have && have.size === chunk.size) { console.log(' kept   ', name, chunk.name); continue; }
    const bytes = Buffer.from(await (await fetch(`${MAIN}/${name}/${pkg.version}/${chunk.name}`)).arrayBuffer());
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (bytes.length !== chunk.size || sha !== chunk.sha256) throw new Error(`bad piece ${name}/${chunk.name}`);
    await writeFile(file, bytes);
    console.log(' fetched', name, chunk.name);
  }
}
await writeFile(path.join(out, 'README.md'), '# HSK speech models mirror\n\nSame files as https://speech.hsk-tutor.com/models, split into 16 MB pieces and verified by sha256. Used as a fallback source by the Chinese to Pinyin extension.\n');
console.log('Done. Commit and push', out, 'to the GitHub repository hsk-speech-models (branch main).');
