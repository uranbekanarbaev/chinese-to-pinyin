#!/usr/bin/env node
/* The models are not in the extension package: they are downloaded the first time a feature needs them (extension/lib/model-store.js),
 * from the first source that answers, and every file is checked against the size and sha256 written in extension/models/catalog.json
 * (which IS in the package). So the servers hold data only: whatever they send, the extension accepts nothing but the exact files
 * that were listed in the reviewed package.
 *
 *   node scripts/build-model-catalog.mjs        reads models-src/<package>/<file>, writes extension/models/catalog.json
 *                                               and the folder dist/model-mirror/<package>/<version>/<file> to upload
 *   node scripts/fetch-local-models.mjs         (first) puts the translation and voice files into models-src/ from their public sources
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIRROR_FOLDER = path.join(root, 'dist/model-mirror');
// id → what the person sees, the version (a new version = a new folder on every source) and the files. `upstream` is a last-resort source of the very same file.
const PACKAGES = {
  'translate-zhen': { label: 'Chinese → English translation', version: 1, files: ['model.bin', 'vocab.spm', 'lex.bin'] },
  'translate-enzh': { label: 'English → Chinese translation', version: 1, files: ['model.bin', 'srcvocab.spm', 'trgvocab.spm', 'lex.bin'] },
  'ocr': { label: 'Text in pictures', version: 1, files: ['det.onnx', 'rec.onnx', 'keys.txt'] },
  'voice-xiaoya': { label: 'Voice Xiao Ya (Chinese)', version: 1, files: ['model.onnx', 'lexicon.txt', 'tokens.txt', 'date.fst', 'number.fst', 'phone.fst'] },
};
const upstream = {};   // 'package/file' → public URL of the original (translation files: Mozilla's CDN; see local-models.json)
for (const f of JSON.parse(readFileSync(path.join(root, 'scripts/local-models.json'), 'utf8')).files) {
  const m = /^translate\/models\/(zhen|enzh)\/(.+)$/.exec(f.dest);
  if (m && f.url) upstream[`translate-${m[1]}/${m[2]}`] = f.url;
}
rmSync(MIRROR_FOLDER, { recursive: true, force: true });
const catalog = { schema: 1, packages: {} };
let total = 0;
for (const [id, spec] of Object.entries(PACKAGES)) {
  const files = [];
  for (const name of spec.files) {
    const file = path.join(root, 'models-src', id, name);
    const bytes = readFileSync(file);
    const entry = { path: name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    if (upstream[`${id}/${name}`]) entry.upstream = upstream[`${id}/${name}`];
    files.push(entry);
    const out = path.join(MIRROR_FOLDER, id, String(spec.version), name);
    mkdirSync(path.dirname(out), { recursive: true });
    copyFileSync(file, out);
  }
  const size = files.reduce((a, f) => a + f.size, 0);
  total += size;
  catalog.packages[id] = { label: spec.label, version: spec.version, size, files };
  console.log(id.padEnd(16), (size / 1048576).toFixed(1).padStart(6), 'MB', files.length, 'files');
}
writeFileSync(path.join(root, 'extension/models/catalog.json'), JSON.stringify(catalog, null, 1) + '\n');
console.log('total', (total / 1048576).toFixed(1), 'MB → extension/models/catalog.json, dist/model-mirror/');
