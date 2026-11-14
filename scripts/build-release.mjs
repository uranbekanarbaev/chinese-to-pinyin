#!/usr/bin/env node
/* Builds the files to test and to upload, from extension/ (and extension-edge/) after node scripts/sync-browser-copies.mjs:
 *
 *   node scripts/build-release.mjs
 *
 *   zips/ChineseToPinyin_TEST_<version>/            unpacked folder for chrome://extensions → Load unpacked (shows "<version> TEST" there)
 *   zips/ChineseToPinyin_TEST_<version>.zip         the same, packed (to hand to a tester)
 *   zips/ChineseToPinyin_FINAL_chrome_<version>.zip for the Chrome Web Store upload
 *   zips/ChineseToPinyin_FINAL_edge_<version>.zip   for Microsoft Edge Add-ons
 *
 *   node scripts/build-release.mjs --brand=pinyin-converter
 *
 *   the same four files with another name and its store listings (brands/<name>/: _locales and brand.json), in zips/<name>/
 *
 * Before anything is built it checks that the model catalog is there and no model is packaged, that every locale is complete and within the store limits, and that the
 * manifest points at files that exist.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync, rmSync, mkdirSync, cpSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'zips');
const fail = message => { console.error('✗ ' + message); process.exit(1); };

function check(dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  // the models are not in the package (they are downloaded once, on first use): the catalog is, and nothing heavy may be left in
  const catalog = JSON.parse(readFileSync(path.join(dir, 'models/catalog.json'), 'utf8'));
  if (catalog.schema !== 1 || !Object.keys(catalog.packages).length) fail(`${path.basename(dir)}: models/catalog.json is empty`);
  for (const [id, pkg] of Object.entries(catalog.packages)) for (const f of pkg.files) if (!/^[0-9a-f]{64}$/.test(f.sha256) || !(f.size > 0)) fail(`${path.basename(dir)}: bad catalog entry ${id}/${f.path}`);
  for (const f of ['translate/bergamot.wasm', 'translate/bergamot.js', 'translate/worker.js', 'lib/model-store.js', 'ocr/ocr.worker.js', 'speech/worker/tts.worker.js']) {
    if (!existsSync(path.join(dir, f))) fail(`${path.basename(dir)}: missing ${f}`);
  }
  for (const heavy of ['translate/models', 'ocr/models', 'speech/models']) if (existsSync(path.join(dir, heavy))) fail(`${path.basename(dir)}: ${heavy} must not be in the package (the models are downloaded)`);
  const locales = readdirSync(path.join(dir, '_locales'));
  for (const code of locales) {
    const m = JSON.parse(readFileSync(path.join(dir, '_locales', code, 'messages.json'), 'utf8'));
    for (const key of ['name', 'description', 'actionTitle', 'storeDesc']) if (!m[key] || !m[key].message) fail(`${code}: ${key} is empty`);
    if ([...m.name.message].length > 75) fail(`${code}: name is longer than 75 characters`);
    if ([...m.description.message].length > 132) fail(`${code}: description is longer than 132 characters`);
  }
  if (!locales.includes(manifest.default_locale)) fail('default_locale has no folder');
  const refs = [(manifest.action.default_popup || manifest.side_panel.default_path).split('?')[0], manifest.background.service_worker, ...manifest.content_scripts.flatMap(c => c.js), ...Object.values(manifest.icons)];
  for (const r of refs) if (!existsSync(path.join(dir, r))) fail(`${path.basename(dir)}: manifest points at a missing file: ${r}`);
  return { manifest, locales: locales.length };
}

function pack(dir, zip) {
  rmSync(zip, { force: true });
  execFileSync('zip', ['-qr', zip, '.', '-x', '*.DS_Store'], { cwd: dir });
  console.log(`✓ ${path.relative(root, zip)}  ${(statSync(zip).size / 1048576).toFixed(0)} MB`);
}

const brandArg = process.argv.find(arg => arg.startsWith('--brand='));
const chrome = brandArg ? null : check(path.join(root, 'extension'));
const version = JSON.parse(readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8')).version;

// a copy of an extension folder with another name: its store listings instead of _locales, and the name replaced in the files brand.json lists
function branded(brand, brandDir, source, to) {
  rmSync(to, { recursive: true, force: true });
  cpSync(source, to, { recursive: true, filter: p => !/\.DS_Store$/.test(p) });
  rmSync(path.join(to, '_locales'), { recursive: true, force: true });
  cpSync(path.join(brandDir, '_locales'), path.join(to, '_locales'), { recursive: true });
  for (const file of brand.files) {
    const target = path.join(to, file);
    let text = readFileSync(target, 'utf8');
    for (const [from, into] of brand.replace) text = text.split(from).join(into);
    writeFileSync(target, text);
  }
  return to;
}

if (brandArg) {
  const name = brandArg.slice('--brand='.length), brandDir = path.join(root, 'brands', name);
  if (!existsSync(path.join(brandDir, 'brand.json'))) fail(`no brand folder: brands/${name}`);
  const brand = JSON.parse(readFileSync(path.join(brandDir, 'brand.json'), 'utf8'));
  const target = path.join(out, name);
  mkdirSync(target, { recursive: true });
  const chromeDir = branded(brand, brandDir, path.join(root, 'extension'), path.join(target, `${brand.prefix}_TEST_${version}`));
  const edgeDir = branded(brand, brandDir, path.join(root, 'extension-edge'), path.join(target, '.edge-work'));
  const checked = check(chromeDir); check(edgeDir);
  console.log(`${brand.name}: version ${version}, ${checked.locales} locales`);
  pack(chromeDir, path.join(target, `${brand.prefix}_FINAL_chrome_${version}.zip`));
  pack(edgeDir, path.join(target, `${brand.prefix}_FINAL_edge_${version}.zip`));
  rmSync(edgeDir, { recursive: true, force: true });
  const manifest = JSON.parse(readFileSync(path.join(chromeDir, 'manifest.json'), 'utf8'));
  manifest.version_name = `${version} TEST`;
  writeFileSync(path.join(chromeDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`✓ ${path.relative(root, chromeDir)}/`);
  pack(chromeDir, path.join(target, `${brand.prefix}_TEST_${version}.zip`));
  process.exit(0);
}

const edge = check(path.join(root, 'extension-edge'));
console.log(`version ${version}, ${chrome.locales} locales`);
mkdirSync(out, { recursive: true });

// test build: a copy that says "TEST" next to the version, so it cannot be taken for the store copy
const testDir = path.join(out, `ChineseToPinyin_TEST_${version}`);
rmSync(testDir, { recursive: true, force: true });
cpSync(path.join(root, 'extension'), testDir, { recursive: true, filter: p => !/\.DS_Store$/.test(p) });
const testManifest = JSON.parse(readFileSync(path.join(testDir, 'manifest.json'), 'utf8'));
testManifest.version_name = `${version} TEST`;
writeFileSync(path.join(testDir, 'manifest.json'), JSON.stringify(testManifest, null, 2) + '\n');
console.log(`✓ ${path.relative(root, testDir)}/`);
pack(testDir, path.join(out, `ChineseToPinyin_TEST_${version}.zip`));

pack(path.join(root, 'extension'), path.join(out, `ChineseToPinyin_FINAL_chrome_${version}.zip`));
pack(path.join(root, 'extension-edge'), path.join(out, `ChineseToPinyin_FINAL_edge_${version}.zip`));
