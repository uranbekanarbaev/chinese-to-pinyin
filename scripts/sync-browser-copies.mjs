#!/usr/bin/env node
// extension/ is the source. extension-edge/ and extension-firefox/ are generated from it: the whole folder is copied and the few
// differences that belong to a browser are applied on top (listed below, each one checked, the script stops if a place is not found).
// Run from the repository root:  node scripts/sync-browser-copies.mjs
import { cpSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'extension');

function patch(file, edits) {
  let text = readFileSync(file, 'utf8');
  for (const [from, to] of edits) {
    if (!text.includes(from)) throw new Error(`${file}: place not found: ${from.slice(0, 70)}`);
    text = text.replace(from, to);
  }
  writeFileSync(file, text);
}
const targets = {
  'extension-edge': target => {
    patch(join(target, 'background.js'), [
      ["'https://pinyinconvert.com/welcome-page/chinese-to-pinyin'", "'https://pinyinconvert.com/welcome-page/chinese-to-pinyin-edge'"],
      ["UNINSTALL_URL + '?amp_device_id=' + deviceId)", "UNINSTALL_URL + '?amp_device_id=' + deviceId + '&browser=edge')"],
    ]);
    patch(join(target, 'lib/amplitude.js'), [
      ["platform:         'Chrome Extension'", "platform:         'Edge Extension'"],
      ["os_name:          'Chrome'", "os_name:          'Edge'"],
      ['event_properties: { ..._ampEnv(), ...properties },', "user_properties: { $set: { browser: 'Edge' } },\n          event_properties: { ..._ampEnv(), ...properties },"],
    ]);
    patch(join(target, 'popup-v2.js'), [["/reviews'", "?authuser=0&hl=en'"]]);
  },
  'extension-firefox': target => {
    patch(join(target, 'background.js'), [["importScripts('lib/amplitude.js');\nimportScripts('lib/ga4.js');\nimportScripts('i18n/catalog.js');\nimportScripts('lib/i18n.js');", "if (typeof importScripts === 'function') {\n  importScripts('lib/amplitude.js');\n  importScripts('lib/ga4.js');\n  importScripts('i18n/catalog.js');\n  importScripts('lib/i18n.js');\n}"]]);
    patch(join(target, 'manifest.json'), [['"service_worker": "background.js"', '"service_worker": "background.js",\n    "scripts": ["lib/amplitude.js", "lib/ga4.js", "i18n/catalog.js", "lib/i18n.js", "background.js"]']]);
    // Firefox has no side panel API: it keeps the toolbar popup.
    patch(join(target, 'manifest.json'), [
      ['"default_title": "__MSG_actionTitle__",', '"default_title": "__MSG_actionTitle__",\n    "default_popup": "popup-v2.html",'],
      [', "sidePanel"]', ']'],
      ['  "side_panel": {\n    "default_path": "popup-v2.html?panel=1"\n  },\n', ''],
      ['  "minimum_chrome_version": "116",\n', ''],
    ]);
    patch(join(target, 'lib/amplitude.js'), [
      ["platform:         'Chrome Extension'", "platform:         'Firefox Extension'"],
      ["os_name:          'Chrome'", "os_name:          'Firefox'"],
      ['event_properties: { ..._ampEnv(), ...properties },', "user_properties: { $set: { browser: 'Firefox' } },\n          event_properties: { ..._ampEnv(), ...properties },"],
    ]);
    patch(join(target, 'popup-v2.js'), [["/reviews'", "?authuser=0&hl=en'"]]);
  },
};
for (const [name, apply] of Object.entries(targets)) {
  const target = join(root, name);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true, filter: p => !/\.DS_Store$/.test(p) });
  apply(target);
  console.log(`${name}: synced`);
}
