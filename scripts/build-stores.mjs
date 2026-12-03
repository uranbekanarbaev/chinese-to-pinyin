#!/usr/bin/env node
/* Builds Pinyin Converter for the four stores from extension/ (the source stays as it is):
 *
 *   node scripts/build-stores.mjs
 *
 *   zips/stores-<version>/PinyinConverter_<store>_<version>/      unpacked folder, to load and test
 *   zips/stores-<version>/PinyinConverter_<store>_<version>.zip   the same files, packed, to upload
 *   stores: chrome, edge, firefox, opera
 *
 * Each package has a locale folder for every language in brands/stores-v2/<store>/ (19 now), the product name Pinyin Converter in every
 * page, and the few changes its browser needs (listed in `variants`; the script stops if a place is not found).
 */
import { cpSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'extension');
const brand = JSON.parse(readFileSync(path.join(root, 'brands/pinyin-converter/brand.json'), 'utf8'));
const version = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8')).version;
const out = path.join(root, 'zips', `stores-${version}`);
// a store whose last published version is already the source version gets a higher one (Chrome Web Store has 2.1.0)
const STORE_VERSION = {};   // the source (2.3.0) is above every published version; Chrome Web Store had 2.2.0
const fail = m => { console.error('✗ ' + m); process.exit(1); };

function patch(dir, file, edits) {
  const target = path.join(dir, file);
  let text = readFileSync(target, 'utf8');
  for (const [from, to] of edits) {
    if (!text.includes(from)) fail(`${file}: place not found: ${from.slice(0, 70)}`);
    text = text.replace(from, to);
  }
  writeFileSync(target, text);
}
const manifestEdit = (dir, fn) => {
  const f = path.join(dir, 'manifest.json');
  const m = JSON.parse(readFileSync(f, 'utf8'));
  fn(m);
  writeFileSync(f, JSON.stringify(m, null, 2) + '\n');
};
const SITE = 'https://pinyinconvert.com/';
const reviews = dir => patch(dir, 'popup-v2.js', [[/STORE_REVIEW_URL='[^']*'/.exec(readFileSync(path.join(dir, 'popup-v2.js'), 'utf8'))[0], `STORE_REVIEW_URL='${SITE}'`]]);
const asBrowser = (dir, name) => patch(dir, 'lib/amplitude.js', [
  ["platform:         'Chrome Extension'", `platform:         '${name} Extension'`],
  ["os_name:          'Chrome'", `os_name:          '${name}'`],
  ['event_properties: { ..._ampEnv(), ...properties },', `user_properties: { $set: { browser: '${name}' } },\n          event_properties: { browser: '${name}', browser_build: '${name.toLowerCase()}-store-build', ..._ampEnv(), ...properties },`],
]);
// no side panel: the toolbar button opens the popup
const popupInstead = dir => manifestEdit(dir, m => {
  m.action.default_popup = 'popup-v2.html';
  m.permissions = m.permissions.filter(p => p !== 'sidePanel');
  delete m.side_panel;
});

// Firefox: no side panel API, but a real sidebar (sidebar_action) that stays open across tabs and, unlike a toolbar popup, keeps focus while a Chinese
// input method is open. Same page as Chrome's side panel (popup-v2.html?panel=1). The toolbar button toggles it.
const sidebarInstead = dir => {
  manifestEdit(dir, m => {
    m.permissions = m.permissions.filter(p => p !== 'sidePanel');
    delete m.side_panel;
    delete m.action.default_popup;
    m.sidebar_action = { default_title: '__MSG_actionTitle__', default_icon: m.action.default_icon || m.icons, default_panel: 'popup-v2.html?panel=1', open_at_install: false };
  });
  patch(dir, 'background.js', [
    ["typeof chrome.sidePanel?.open === 'function' && Number.isInteger(windowId)", "typeof (self.browser || chrome).sidebarAction?.open === 'function'"],
    ["chrome.sidePanel.open({ windowId })", "(self.browser || chrome).sidebarAction.open()"],
  ]);
  writeFileSync(path.join(dir, 'background.js'), readFileSync(path.join(dir, 'background.js'), 'utf8') +
    "\n// Firefox: the toolbar button opens and closes the sidebar\ntry { (self.browser || chrome).action.onClicked.addListener(() => { try { (self.browser || chrome).sidebarAction.toggle(); } catch (_) { /* no sidebar */ } }); } catch (_) { /* no action */ }\n");
};


// In-page dock for browsers without a side panel API (Opera; Firefox when its sidebar cannot open without a click): the same page as Chrome's side panel,
// in an iframe fixed at the right edge, and the page is made narrower so nothing is hidden behind it.
const dockJs = persist => `(() => {
  if (window.top !== window || window.__ctpDock) return;
  window.__ctpDock = true;
  const W = 420; let frame = null; const PERSIST = ${persist};
  const flag = v => { if (PERSIST) { try { chrome.storage.local.set({ ctpDockOpen: v }); } catch (_) { /* no storage */ } } };
  function open(fromStorage) {
    if (frame) return;
    if (!fromStorage) flag(true);
    frame = document.createElement('iframe'); frame.id = 'ctp-dock-frame';
    frame.src = chrome.runtime.getURL('popup-v2.html?panel=1&dock=1');
    frame.style.cssText = 'all:initial;position:fixed;top:0;right:0;width:' + W + 'px;height:100vh;border:0;border-left:1px solid #cfd6e4;background:#fff;z-index:2147483647;box-shadow:-2px 0 10px rgba(0,0,0,.18);color-scheme:light';
    const st = document.createElement('style'); st.id = 'ctp-dock-style';
    st.textContent = 'html{width:calc(100% - ' + W + 'px) !important;min-width:0 !important;overflow-x:auto !important}';
    document.documentElement.appendChild(st); document.documentElement.appendChild(frame);
  }
  function close(fromStorage) { if (!fromStorage) flag(false); if (frame) frame.remove(); const st = document.getElementById('ctp-dock-style'); if (st) st.remove(); frame = null; }
  chrome.runtime.onMessage.addListener((m, _s, send) => {
    if (!m) return;
    if (m.type === 'CTP_DOCK_TOGGLE') { frame ? close() : open(); send({ ok: true, open: !!frame }); }
    else if (m.type === 'CTP_DOCK_OPEN') { open(); send({ ok: true }); }
    else if (m.type === 'CTP_DOCK_STATE') send({ ok: true, open: !!frame });
  });
  window.addEventListener('message', e => { if (frame && e.source === frame.contentWindow && e.data && e.data.ctpDock === 'close') close(); });
  if (PERSIST) {
    // the dock stays open from page to page and from tab to tab until it is closed
    try {
      chrome.storage.local.get('ctpDockOpen').then(r => { if (r && r.ctpDockOpen) open(true); }, () => {});
      chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.ctpDockOpen) { ch.ctpDockOpen.newValue ? open(true) : close(true); } });
    } catch (_) { /* no storage */ }
  }
})();
`;

// Firefox: an extension page inside a web page has no tabs/scripting/action API. The dock page asks the background page for them.
const DOCK_SHIM = `(() => {
  const c = self.chrome || self.browser; if (!c || c.tabs) return;
  const rpc = (ns, method, args) => new Promise((resolve, reject) => c.runtime.sendMessage({ type: 'CTP_RPC', ns, method, args }, r => {
    const e = c.runtime.lastError; if (e) return reject(new Error(e.message)); if (r && r.error) return reject(new Error(r.error)); resolve(r && r.result); }));
  const ev = () => ({ addListener() {}, removeListener() {}, hasListener() { return false; } });
  const call = (ns, method) => (...args) => { const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null; const p = rpc(ns, method, args); if (cb) { p.then(cb, () => cb()); return; } return p; };
  c.tabs = { query: call('tabs', 'query'), get: call('tabs', 'get'), sendMessage: call('tabs', 'sendMessage'), create: call('tabs', 'create'), onUpdated: ev(), onActivated: ev(), onRemoved: ev() };
  c.windows = Object.assign(c.windows || {}, { onFocusChanged: (c.windows && c.windows.onFocusChanged) || ev() });
  if (!c.scripting) c.scripting = { executeScript: call('scripting', 'executeScript') };
  if (!c.action) c.action = { setBadgeText: call('action', 'setBadgeText'), setBadgeBackgroundColor: call('action', 'setBadgeBackgroundColor') };
})();
`;
const DOCK_RPC = `
// the dock page (inside a web page) borrows the tab APIs of this page
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'CTP_RPC') return;
  if (!sender.url || !sender.url.startsWith(chrome.runtime.getURL(''))) return;
  const ok = { tabs: ['query', 'get', 'sendMessage', 'create'], scripting: ['executeScript'], action: ['setBadgeText', 'setBadgeBackgroundColor'] };
  if (!ok[msg.ns] || !ok[msg.ns].includes(msg.method)) { sendResponse({ error: 'not allowed' }); return; }
  if (msg.ns === 'tabs' && msg.method === 'query' && sender.tab) { sendResponse({ result: [sender.tab] }); return; }
  (async () => { try { sendResponse({ result: await chrome[msg.ns][msg.method](...(Array.isArray(msg.args) ? msg.args : [])) }); } catch (e) { sendResponse({ error: String((e && e.message) || e) }); } })();
  return true;
});
`;
const withDock = (dir, persist = false) => {
  writeFileSync(path.join(dir, 'dock.js'), dockJs(persist));
  writeFileSync(path.join(dir, 'dock-shim.js'), DOCK_SHIM);
  patch(dir, 'popup-v2.html', [['<script src="lib/model-store.js"></script>', '<script src="dock-shim.js"></script><script src="lib/model-store.js"></script>']]);
  manifestEdit(dir, m => {
    m.content_scripts.push({ matches: ['<all_urls>'], js: ['dock.js'], run_at: 'document_idle', all_frames: false });
    m.web_accessible_resources = (m.web_accessible_resources || []).concat([{ resources: ['popup-v2.html'], matches: ['<all_urls>'] }]);
  });
  patch(dir, 'popup-v2.js', [
    ["if(PANEL)document.documentElement.classList.add('panel');", "if(PANEL)document.documentElement.classList.add('panel');\n  const DOCK=/(?:^|[?&])dock=1(?:&|$)/.test(location.search);\n  if(DOCK)document.documentElement.classList.add('dock');"],
    ["$('close').onclick=()=>window.close();", "$('close').onclick=()=>{if(DOCK)parent.postMessage({ctpDock:'close'},'*');else window.close();};"],
  ]);
  writeFileSync(path.join(dir, 'popup-v2.css'), readFileSync(path.join(dir, 'popup-v2.css'), 'utf8') + '\nhtml.dock #close{display:inline-flex !important}\n');
};
// the person's click on a page the dock cannot reach (search pages in Opera, browser pages): the toolbar popup instead
const dockClick = `
// toolbar button: open or close the dock in this tab; where the page cannot hold it, the popup
try {
  (self.browser || chrome).action.onClicked.addListener(async tab => {
    try { const r = await chrome.tabs.sendMessage(tab.id, { type: 'CTP_DOCK_TOGGLE' }); if (r && r.ok) return; } catch (_) { /* no content script here */ }
    // a page that was open before the extension was installed or updated: put the dock script in now, then try again
    try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['dock.js'] }); const r = await chrome.tabs.sendMessage(tab.id, { type: 'CTP_DOCK_TOGGLE' }); if (r && r.ok) return; } catch (_) { /* a page the browser keeps extensions out of */ }
    try { await chrome.action.setPopup({ tabId: tab.id, popup: 'popup-v2.html' }); await chrome.action.openPopup({ windowId: tab.windowId }); } catch (_) { /* nothing more to try */ }
  });
} catch (_) { /* no action */ }
`;


// Opera's upload check refuses file types it does not know ("Invalid type on file: docs/pdfjs/cmaps/78-EUC-V.bcmap"): the binary PDF character maps
// are stored as base64 text (.bcmap.txt) and read by a small reader factory that is handed to PDF.js.
const cmapsAsText = dir => {
  const cm = path.join(dir, 'docs/pdfjs/cmaps');
  if (!existsSync(cm)) return;
  for (const f of readdirSync(cm)) {
    const p = path.join(cm, f);
    if (f.endsWith('.bcmap')) { writeFileSync(p + '.txt', readFileSync(p).toString('base64')); rmSync(p); }
    else if (f === 'LICENSE') { writeFileSync(path.join(cm, 'LICENSE.txt'), readFileSync(p)); rmSync(p); }
  }
  const factory = "CMapReaderFactory: class { constructor(o) { this.baseUrl = o.baseUrl; } async fetch({ name }) { const t = (await (await fetch(this.baseUrl + name + '.bcmap.txt')).text()).trim(); const b = atob(t); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return { cMapData: u, isCompressed: true }; } },";
  for (const f of ['reader.js', 'docs/documents.js']) patch(dir, f, [['cMapPacked: true,', 'cMapPacked: true, ' + factory]]);
};
const variants = {
  chrome: dir => { asBrowser(dir, 'Chrome'); },
  edge: dir => {
    patch(dir, 'background.js', [["UNINSTALL_URL + '?amp_device_id=' + deviceId)", "UNINSTALL_URL + '?amp_device_id=' + deviceId + '&browser=edge')"]]);
    asBrowser(dir, 'Edge'); reviews(dir);
  },
  opera: dir => {
    patch(dir, 'background.js', [["UNINSTALL_URL + '?amp_device_id=' + deviceId)", "UNINSTALL_URL + '?amp_device_id=' + deviceId + '&browser=opera')"]]);
    popupInstead(dir); asBrowser(dir, 'Opera'); reviews(dir);
    manifestEdit(dir, m => { delete m.action.default_popup; });
    withDock(dir, true);
    cmapsAsText(dir);
    patch(dir, 'background.js', [["  // Browsers without a side panel (Firefox): the toolbar popup, or the same document in a compact window.\n  try {", "  // Opera: the dock in the page (needs no click)\n  try { if (Number.isInteger(tabId)) { try { const r = await chrome.tabs.sendMessage(tabId, { type: 'CTP_DOCK_OPEN' }); if (r && r.ok) return true; } catch (_) { await chrome.scripting.executeScript({ target: { tabId }, files: ['dock.js'] }); const r = await chrome.tabs.sendMessage(tabId, { type: 'CTP_DOCK_OPEN' }); if (r && r.ok) return true; } } } catch (_) { /* the page cannot hold the dock */ }\n  // Browsers without a side panel: the toolbar popup, or the same document in a compact window.\n  try {"]]);
    writeFileSync(path.join(dir, 'background.js'), readFileSync(path.join(dir, 'background.js'), 'utf8') + dockClick);
    // Opera keeps extensions off search-result pages until the person allows it: say so, with the exact switch
    // a page Opera keeps extensions off (its search result pages): the exact switch, not "Reload"
    patch(dir, 'popup-v2.js', [["    showPageNote(reason||'unknown',S('This page is not connected yet.'),", "    if(/(^|\\.)(google|bing|yandex|duckduckgo|baidu|yahoo|ecosia|startpage|search\\.brave)\\./.test(domain)){showPageNote('opera_search','Opera blocks extensions on search pages: open opera://extensions, find Pinyin Converter and turn on \\u201cAllow access to search page results\\u201d.');focusSource();return;}\n    showPageNote(reason||'unknown',S('This page is not connected yet.'),"]]);
    // Opera has no sidePanel API, but its own sidebar_action: the same page as Chrome's side panel, opened from Opera's sidebar
    manifestEdit(dir, m => { m.sidebar_action = { default_title: '__MSG_actionTitle__', default_icon: m.icons, default_panel: 'popup-v2.html?panel=1' }; });
  },
  firefox: dir => {
    patch(dir, 'background.js', [["importScripts('lib/amplitude.js');\nimportScripts('lib/error-metrics.js');\nimportScripts('lib/smart-fallback.js');\nimportScripts('lib/cloud.js');\nimportScripts('lib/ga4.js');\nimportScripts('i18n/catalog.js');\nimportScripts('lib/i18n.js');", "if (typeof importScripts === 'function') {\n  importScripts('lib/amplitude.js');\n  importScripts('lib/error-metrics.js');\n  importScripts('lib/smart-fallback.js');\n  importScripts('lib/cloud.js');\n  importScripts('lib/ga4.js');\n  importScripts('i18n/catalog.js');\n  importScripts('lib/i18n.js');\n}"]]);
    patch(dir, 'background.js', [["UNINSTALL_URL + '?amp_device_id=' + deviceId)", "UNINSTALL_URL + '?amp_device_id=' + deviceId + '&browser=firefox')"]]);
    // in a Firefox content script a top-level `var` is not a property of window, and lib/readings.js looks for window.PinyinPro
    { const f = path.join(dir, 'lib/pinyin-pro.js'); writeFileSync(f, readFileSync(f, 'utf8') + '\n;try { self.PinyinPro = PinyinPro; } catch (_) {}\n'); }
    sidebarInstead(dir);
    withDock(dir);
    writeFileSync(path.join(dir, 'background.js'), readFileSync(path.join(dir, 'background.js'), 'utf8') + DOCK_RPC);
    // Firefox opens a sidebar only inside a click: when it cannot (the welcome page button), the dock in the page takes its place
    patch(dir, 'background.js', [["    catch (_) { /* no click behind it: the text waits in the panel and the icon is flagged, no second window */ }\n", "    catch (_) { /* no click behind it */ }\n    try { if (Number.isInteger(tabId)) { const r = await chrome.tabs.sendMessage(tabId, { type: 'CTP_DOCK_OPEN' }); if (r && r.ok) return true; } } catch (_) { /* the page cannot hold the dock */ }\n"]]);
    patch(dir, 'background.js', [["  if (!chrome.offscreen) return;\n  try {", `  if (!chrome.offscreen) {
    // no offscreen API (Firefox): the background page itself holds the frame that reads pictures
    if (typeof document === 'undefined' || document.getElementById('ocr-host-frame')) return;
    await new Promise(resolve => {
      const f = document.createElement('iframe'); f.id = 'ocr-host-frame'; f.style.display = 'none';
      f.onload = resolve; f.src = chrome.runtime.getURL('ocr/host.html');
      (document.body || document.documentElement).appendChild(f); setTimeout(resolve, 4000);
    });
    return;
  }
  try {`]]);
    manifestEdit(dir, m => {
      delete m.minimum_chrome_version;
      m.permissions = m.permissions.filter(p => p !== 'offscreen');
      m.background = { scripts: ['lib/amplitude.js', 'lib/error-metrics.js', 'lib/smart-fallback.js', 'lib/cloud.js', 'lib/ga4.js', 'i18n/catalog.js', 'lib/i18n.js', 'background.js'] };
      m.browser_specific_settings = { gecko: { id: 'pinyin-converter@pinyinconvert.com', strict_min_version: '140.0', data_collection_permissions: { required: ['websiteContent'], optional: ['technicalAndInteraction'] } } };
    });
    asBrowser(dir, 'Firefox'); reviews(dir);
    // anonymous usage events leave the browser only when the person allowed them in Firefox's own data consent
    patch(dir, 'lib/amplitude.js', [['    return fetch(input, init);', "    return (async () => {\n      try { const p = (self.browser || self.chrome).permissions; if (p && p.contains && !(await p.contains({ data_collection: ['technicalAndInteraction'] }))) return new Response(null, { status: 204 }); } catch (_) {}\n      return fetch(input, init);\n    })();"]]);
  },
};

mkdirSync(out, { recursive: true });
const only = process.env.STORES ? process.env.STORES.split(',') : null;   // STORES=firefox builds one store only
for (const [store, apply] of Object.entries(variants)) {
  if (only && !only.includes(store)) continue;
  const sv = STORE_VERSION[store] || version;
  const dir = path.join(out, `PinyinConverter_${store}_${sv}`);
  rmSync(dir, { recursive: true, force: true });
  cpSync(source, dir, { recursive: true, filter: p => !/\.DS_Store$/.test(p) });
  rmSync(path.join(dir, '_locales'), { recursive: true, force: true });
  // one locale folder per language: brands/stores-v2/<store>/<lang>.txt (line 1 name, line 2 short description, then ---, then the full description)
  const listingDir = path.join(root, 'brands/stores-v2', store);
  const langs = readdirSync(listingDir).filter(f => f.endsWith('.txt')).map(f => f.slice(0, -4)).sort();
  if (!langs.includes('en')) fail(`${store}: no English listing`);
  let messages;
  for (const lang of langs) {
    const [name0, short, ...rest] = readFileSync(path.join(listingDir, lang + '.txt'), 'utf8').split('\n');
    const full = rest.join('\n').replace(/^-+\n/, '').trim();
    // Firefox Add-ons limits the name to 50 characters: the long ones lose the " - Pinyin Converter" tail
    const name = store === 'firefox' && [...name0].length > 50 ? name0.replace(/ - Pinyin Converter$/, '') : name0;
    if ([...name].length > 50 && store === 'firefox') fail(`${store}/${lang}: name longer than 50`);
    if ([...name].length > 75) fail(`${store}/${lang}: name longer than 75`);
    if ([...short].length > 132) fail(`${store}/${lang}: short description longer than 132`);
    if (!/pinyinconvert\.com/.test(full)) fail(`${store}/${lang}: no official website line`);
    const m = { name: { message: name }, description: { message: short }, actionTitle: { message: name }, appName: { message: name }, shortDesc: { message: short }, storeDesc: { message: full } };
    mkdirSync(path.join(dir, '_locales', lang), { recursive: true });
    writeFileSync(path.join(dir, '_locales', lang, 'messages.json'), JSON.stringify(m, null, 2) + '\n');
    if (lang === 'en') messages = m;
  }
  for (const file of brand.files) {
    const t = path.join(dir, file);
    let s = readFileSync(t, 'utf8');
    for (const [from, into] of brand.replace) s = s.split(from).join(into);
    writeFileSync(t, s);
  }
  apply(dir);
  if (sv !== version) {
    manifestEdit(dir, m => { m.version = sv; });
    patch(dir, 'popup-v2.js', [[`version:'${version}'`, `version:'${sv}'`]]);
    patch(dir, 'content.js', [[`'${version}-r1'`, `'${sv}-r1'`]]);
  }
  // checks
  const m = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const refs = [(m.action.default_popup || (m.side_panel && m.side_panel.default_path) || m.sidebar_action.default_panel).split('?')[0], m.background.service_worker, ...(m.background.scripts || []), ...m.content_scripts.flatMap(c => c.js), ...Object.values(m.icons)].filter(Boolean);
  for (const r of refs) if (!existsSync(path.join(dir, r))) fail(`${store}: missing ${r}`);
  for (const heavy of ['translate/models', 'ocr/models', 'speech/models']) if (existsSync(path.join(dir, heavy))) fail(`${store}: ${heavy} in package`);
  const zip = dir + '.zip';
  rmSync(zip, { force: true });
  execFileSync('zip', ['-qr', zip, '.', '-x', '*.DS_Store'], { cwd: dir });
  console.log(`✓ ${store}: ${path.relative(root, zip)}  ${(statSync(zip).size / 1048576).toFixed(1)} MB`);
}
