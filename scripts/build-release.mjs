#!/usr/bin/env node
/* Builds the files to test and to upload, from extension/ (and extension-edge/) after node scripts/sync-browser-copies.mjs:
 *
 *   node scripts/build-release.mjs
 *
 *   zips/PinyinConverter_TEST_<version>/            unpacked folder for chrome://extensions → Load unpacked (shows "<version> TEST" there)
 *   zips/PinyinConverter_TEST_<version>.zip         the same, packed (to hand to a tester)
 *   zips/PinyinConverter_FINAL_chrome_<version>.zip for the Chrome Web Store upload
 *   zips/PinyinConverter_FINAL_edge_<version>.zip   for Microsoft Edge Add-ons
 *
 * Before anything is built it checks that the models are there, that every locale is complete and within the store limits, and that the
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
  const files = JSON.parse(readFileSync(path.join(dir, 'speech/models/manifest.json'), 'utf8')).packages;
  for (const [name, pkg] of Object.entries(files)) for (const f of pkg.files) {
    const file = path.join(dir, 'speech/models', name, f.path);
    if (!existsSync(file) || statSync(file).size !== f.size) fail(`${path.basename(dir)}: model file missing or wrong size: ${name}/${f.path} (run node scripts/fetch-local-models.mjs)`);
  }
  for (const f of ['translate/bergamot.wasm', 'translate/bergamot.js', 'translate/worker.js', 'translate/models/zhen/model.bin', 'translate/models/enzh/model.bin', 'translate/models/zhen/lex.bin', 'translate/models/enzh/lex.bin']) {
    if (!existsSync(path.join(dir, f))) fail(`${path.basename(dir)}: missing ${f}`);
  }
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

const chrome = check(path.join(root, 'extension'));
const edge = check(path.join(root, 'extension-edge'));
const version = chrome.manifest.version;
console.log(`version ${version}, ${chrome.locales} locales`);
mkdirSync(out, { recursive: true });

// test build: a copy that says "TEST" next to the version, so it cannot be taken for the store copy
const testDir = path.join(out, `PinyinConverter_TEST_${version}`);
rmSync(testDir, { recursive: true, force: true });
cpSync(path.join(root, 'extension'), testDir, { recursive: true, filter: p => !/\.DS_Store$/.test(p) });
const testManifest = JSON.parse(readFileSync(path.join(testDir, 'manifest.json'), 'utf8'));
testManifest.version_name = `${version} TEST`;
writeFileSync(path.join(testDir, 'manifest.json'), JSON.stringify(testManifest, null, 2) + '\n');
console.log(`✓ ${path.relative(root, testDir)}/`);
pack(testDir, path.join(out, `PinyinConverter_TEST_${version}.zip`));

pack(path.join(root, 'extension'), path.join(out, `PinyinConverter_FINAL_chrome_${version}.zip`));
pack(path.join(root, 'extension-edge'), path.join(out, `PinyinConverter_FINAL_edge_${version}.zip`));
