if (typeof importScripts === 'function') {
  importScripts('lib/amplitude.js');
  importScripts('lib/error-metrics.js');
  importScripts('lib/smart-fallback.js');
  importScripts('lib/cloud.js');
  importScripts('lib/ga4.js');
  importScripts('i18n/catalog.js');
  importScripts('lib/i18n.js');
}

// ── Global error handlers ──────────────────────────────────────────────────

self.addEventListener('error', e => {
  console.error('CTP background error:', e.message);
});
self.addEventListener('unhandledrejection', e => {
  console.error('CTP background rejection:', e.reason);
});

const WELCOME_URL   = 'https://pinyinconvert.com/welcome/';   // one page for every browser: the pin guide, or "how to use" at #usage (see site welcome/)
const UNINSTALL_URL = 'https://pinyinconvert.com/uninstall-page/chinese-to-pinyin';
const CONTENT_FILES = ['lib/pinyin-pro.js', 'lib/zhuyin.js', 'lib/readings.js', 'lib/readings-hsk.js', 'lib/lexicon.js', 'lib/line-overlay.js', 'ocr-overlay.js', 'content.js', 'selection-icon.js', 'mini-tool.js'];

// The welcome page has two views, and which one comes first depends on whether the icon is on the toolbar. Chrome may pin it a moment after
// the install event fires, so we wait before asking; the page asks again by itself and switches the moment the person pins the icon.
const PIN_CHECK_DELAY_MS = 1000;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
// true / false when the browser says, null when it cannot (no such API, or an error)
async function pinnedState() {
  try {
    if (!chrome.action || typeof chrome.action.getUserSettings !== 'function') return null;
    const settings = await chrome.action.getUserSettings();
    return Boolean(settings && settings.isOnToolbar);
  } catch (_) { return null; }
}
// the language of the extension (the saved choice, else the browser's), so the page opens in the same one
async function uiLanguage() {
  try { if (self.CTPI18n) return await self.CTPI18n.load(); } catch (_) { /* the browser's language below */ }
  return null;
}
function welcomeUrl(deviceId, pinned, lang) {
  const url = new URL(WELCOME_URL);
  url.searchParams.set('amp_device_id', deviceId);
  if (pinned !== null) url.searchParams.set('pinned', pinned ? '1' : '0');
  if (lang) url.searchParams.set('lang', lang);
  return url.toString();
}
async function openWelcomePage() {
  try {
    const deviceId = await _ampGetDeviceId();
    await delay(PIN_CHECK_DELAY_MS);
    await chrome.tabs.create({ url: welcomeUrl(deviceId, await pinnedState(), await uiLanguage()) });
  } catch (_) { /* the welcome page is a courtesy: never an error */ }
}

// Uninstall URL includes device_id so funnel tracks the same user
_ampGetDeviceId().then(deviceId => {
  chrome.runtime.setUninstallURL(UNINSTALL_URL + '?amp_device_id=' + deviceId);
});

// The toolbar icon opens the side panel, which stays open while the user moves between tabs (a popup closes as soon as the
// browser takes the focus). Browsers without a side panel (Firefox) keep the toolbar popup.
function enableSidePanel() {
  try { if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {}); } catch (_) { /* no side panel here */ }
}
enableSidePanel();
chrome.runtime.onStartup && chrome.runtime.onStartup.addListener(enableSidePanel);

chrome.runtime.onInstalled.addListener(details => {
  enableSidePanel();
  chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate', 'selectionIcon', 'toneColors', 'translationDefault', 'pagePinyinSize', 'videoPinyinSize', 'popupTextSizes'], data => {
    const defaults = {};
    if (!data.pinyinFormat) defaults.pinyinFormat = 'symbol';
    if (data.autoAnnotate === undefined) defaults.autoAnnotate = false;
    if (data.selectionIcon === undefined) defaults.selectionIcon = true;
    if (data.toneColors === undefined) defaults.toneColors = true;
    if (data.translationDefault === undefined) defaults.translationDefault = true;
    if (data.pagePinyinSize === undefined) defaults.pagePinyinSize = 14;
    if (data.videoPinyinSize === undefined) defaults.videoPinyinSize = 18;
    if (!data.popupTextSizes) defaults.popupTextSizes = { hanzi:22, pinyin:10, english:12 };
    if (Object.keys(defaults).length) chrome.storage.sync.set(defaults);
  });

  if (details.reason === 'install') {
    chrome.storage.local.set({ installedAt: Date.now() }).catch?.(() => {});
    openWelcomePage();
    track('Расш_расширение_установлено', {
      версия: chrome.runtime.getManifest().version,
      язык:   chrome.i18n.getUILanguage(),
    });

  }

  // Manifest content scripts do not retroactively start in tabs that were already open at install
  // or update time. Replace any stale instance and inject the complete current stack so annotation,
  // video subtitles and selection lookup all work immediately without asking for a page refresh.
  if (details.reason === 'install' || details.reason === 'update') {
    chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }, tabs => {
      for (const tab of (tabs || [])) {
        chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: () => {
            try { window.__ctpContentTeardown?.(); } catch (_) {}
            delete window.__ctpContentLoaded;
            delete window.__ctpContentVersion;
          },
        }).then(() => chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: CONTENT_FILES,
        })).catch(() => {}); // restricted/browser pages cannot be scripted and are skipped
      }
    });
    // Leftovers of the in-page panel that no longer exists.
    chrome.storage.local.remove(['pendingPanelText', 'ctpPanelPos', 'ctpPanelVisible']);
  }

  if (details.reason === 'update') {
    track('Расш_расширение_обновлено', {
      предыдущая_версия: details.previousVersion,
      новая_версия:      chrome.runtime.getManifest().version,
    });
  }

  createMenus();
});

// The menu entries are in the language of the person (the browser's, or the one chosen in the extension) and are made again when it changes.
const T = key => (self.CTPI18n ? self.CTPI18n.t(key) : key);
function createMenus() {
  const build = () => chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'pinyin-selection',
      title: T('Show pinyin'),
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: 'pinyin-image',
      title: T('Pinyin for the text in this picture'),
      contexts: ['image'],
    });
  });
  if (!self.CTPI18n) return build();
  return self.CTPI18n.load().then(build, build);
}
try { chrome.storage.onChanged.addListener((changes, area) => { if (area === 'sync' && changes.uiLang) createMenus(); }); } catch (_) { /* no storage events */ }

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'pinyin-image' && info.srcUrl) {
    track('Расш_контекстное_меню_картинка_нажато', {});
    chrome.storage.local.set({ pendingImageUrl: info.srcUrl, pendingTabId: Number.isInteger(tab?.id) ? tab.id : null }).then(() => openPopupForText('', tab?.windowId, tab?.id));
    return;
  }
  if (info.menuItemId === 'pinyin-selection' && info.selectionText) {
    track('Расш_контекстное_меню_нажато', {
      длина_текста: info.selectionText.length,
      есть_контент: info.selectionText.length > 0,
    });
    openPopupForText(info.selectionText, tab?.windowId, tab?.id);
  }
});

// Opens the side panel (or the toolbar popup) with the selected text (it reads `pendingText` when it opens or when it changes).
// If a browser cannot open the toolbar popup programmatically, the exact same document is opened
// in a compact extension window. Only when both APIs fail does the text wait behind a toolbar badge.
async function openPopupForText(text, windowId, tabId, extra) {
  // The side panel opens first and at once: Chrome lets it open only inside the person's click, and an `await` before it
  // (the storage write below) can lose that. The panel reads the text from storage when it opens and when the text changes.
  const canPanel = typeof chrome.sidePanel?.open === 'function' && Number.isInteger(windowId);
  let opening = null;
  if (canPanel) {
    try { opening = chrome.sidePanel.open({ windowId }); opening.catch(() => {}); } catch (_) { opening = Promise.reject(_); opening.catch(() => {}); }
  }
  try { await chrome.storage.local.set({ pendingText: text, pendingTabId: Number.isInteger(tabId) ? tabId : null, ...(extra || {}) }); }
  catch (_) { return false; }
  if (opening) {
    try { await opening; return true; }
    catch (_) { /* no click behind it: the text waits in the panel and the icon is flagged, no second window */ }
    try { await chrome.action.setBadgeBackgroundColor({ color: '#2458d6' }); await chrome.action.setBadgeText({ text: '1' }); } catch (__) { /* a missing badge is not worth an error */ }
    return false;
  }
  // Browsers without a side panel (Firefox): the toolbar popup, or the same document in a compact window.
  try {
    if (typeof chrome.action?.openPopup !== 'function') throw new Error('action.openPopup is unavailable');
    await chrome.action.openPopup(Number.isInteger(windowId) ? { windowId } : undefined);
    return true;
  } catch (_) {
    try {
      if (typeof chrome.windows?.create !== 'function') throw new Error('windows.create is unavailable');
      await chrome.windows.create({
        url: chrome.runtime.getURL('popup-v2.html'),
        type: 'popup',
        width: 520,
        height: 680,
        focused: true,
      });
      return true;
    } catch (__) { /* final fallback: preserve the text and flag the toolbar icon */ }
    try {
      await chrome.action.setBadgeBackgroundColor({ color: '#2458d6' });
      await chrome.action.setBadgeText({ text: '1' });
    } catch (__) { /* a missing badge is not worth an error */ }
    return false;
  }
}

// ---- welcome page (pinyinconvert.com/welcome/, and the older /welcome-page/… that installed copies still open): its "Show pinyin" button asks the extension to open with a sample ----
const WELCOME_SAMPLE = '你好！我喜欢学习中文。';
const WELCOME_PATHS = ['/welcome', '/welcome-page/chinese-to-pinyin', '/welcome-page/chinese-to-pinyin-edge', '/welcome-page/chinese-to-pinyin-firefox'];
function trustedWelcome(sender) {
  try {
    const u = new URL(sender?.url || '');
    return sender.frameId === 0 && Number.isInteger(sender.tab?.id) && u.origin === 'https://pinyinconvert.com' && WELCOME_PATHS.includes(u.pathname.replace(/\/$/, ''));
  } catch (_) { return false; }
}
async function welcomeJob() { try { return (await chrome.storage.local.get('welcomeJob')).welcomeJob || null; } catch (_) { return null; } }
async function welcomeRequest(action, sender, lang) {
  if (!trustedWelcome(sender)) return { ok: false, error: 'Open this page from the extension’s link.' };
  if (action === 'language') {
    // the person picked a language on the page: the extension follows (only the languages it has)
    if (typeof lang !== 'string' || !self.CTPI18n || !self.CTPI18n.langs.some(l => l.code === lang)) return { ok: false, error: 'Unsupported language' };
    try { await chrome.storage.sync.set({ uiLang: lang }); } catch (_) { return { ok: false, error: 'Could not save the language.' }; }
    return { ok: true, lang };
  }
  if (action === 'status') {
    let job = await welcomeJob();
    if (job && job.state === 'running' && Date.now() - job.startedAt > 60000) { job = { ...job, state: 'error', error: 'Could not finish. Please try again.' }; await chrome.storage.local.set({ welcomeJob: job }); }
    let pinned = null;
    try { pinned = (await chrome.action.getUserSettings()).isOnToolbar; } catch (_) { /* not available everywhere */ }
    const mine = job && job.tabId === sender.tab.id;
    return { ok: true, installed: true, state: mine ? job.state : 'idle', error: mine ? job.error : undefined, pinned, lang: await uiLanguage(), version: chrome.runtime.getManifest().version };
  }
  if (action !== 'start') return { ok: false, error: 'Unsupported action' };
  // the panel opens first (inside the click), the job record comes after
  const opened = await openPopupForText(WELCOME_SAMPLE, sender.tab.windowId, sender.tab.id, { pendingWelcome: true });
  try { track('welcome_button_clicked', { opened }); } catch (_) { /* analytics never matters */ }
  await chrome.storage.local.set({ welcomeJob: opened ? { tabId: sender.tab.id, state: 'running', startedAt: Date.now() } : { tabId: sender.tab.id, state: 'error', error: 'Click the extension icon in the toolbar to open it.', startedAt: Date.now() } });
  return opened ? { ok: true, state: 'running' } : { ok: false, error: 'Click the extension icon in the toolbar to open it.' };
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return `data:${blob.type || 'image/png'};base64,` + btoa(binary);
}
async function ensureOcrHost() {
  if (!chrome.offscreen) return;
  try {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({ url: 'ocr/host.html', reasons: ['WORKERS'], justification: 'Reads Chinese text in pictures on this device, away from the page.' });
  } catch (e) { /* created by a request that was just before this one */ }
}

// Relay ampTrack / ampIdentify calls from content.js
// ---- "Reload the page" in the panel: after the reload the page annotates itself (content.js asks with CONTENT_READY) ----
const sessionArea = () => (chrome.storage.session || chrome.storage.local);
async function setReloadAction(tabId, action) {
  if (!Number.isInteger(tabId)) return;
  await sessionArea().set({ ['reloadAction_' + tabId]: { action: action === 'annotate' ? 'annotate' : 'open', at: Date.now() } });
}
async function takeReloadAction(sender) {
  const tabId = sender.tab && sender.tab.id;
  if (!Number.isInteger(tabId) || sender.frameId !== 0) return null;
  const key = 'reloadAction_' + tabId, saved = (await sessionArea().get(key))[key];
  if (!saved) return null;
  await sessionArea().remove(key);
  if (Date.now() - saved.at > 120000) return null;
  let domain = ''; try { domain = new URL(sender.url).hostname; } catch (_) { /* none */ }
  track('popup_recovered_after_reload', { domain, action: saved.action, after_ms: Date.now() - saved.at });
  return saved.action;
}
// ---- events that would eat the analytics quota: selection_icon_shown once per tab and site a session, annotation_empty once per site a day ----
const THROTTLED = new Set(['selection_icon_shown', 'annotation_empty']);
async function throttled(event, props, sender) {
  try {
    if (event === 'selection_icon_shown') {
      let host = ''; try { host = new URL(sender.url).hostname; } catch (_) { /* none */ }
      const key = 'metricOnce', seen = (await sessionArea().get(key))[key] || {};
      const id = (sender.tab ? sender.tab.id : 'x') + '|' + host;
      if (seen[id]) return false;
      seen[id] = 1; const ids = Object.keys(seen); if (ids.length > 300) for (const old of ids.slice(0, ids.length - 300)) delete seen[old];
      await sessionArea().set({ [key]: seen });
      return true;
    }
    if (event === 'annotation_empty' && props.source !== 'manual') {
      const day = Math.floor(Date.now() / 864e5), key = 'metricDaily', seen = (await chrome.storage.local.get(key))[key] || {};
      const id = String(props.domain || '');
      if (seen[id] === day) return false;
      for (const old of Object.keys(seen)) if (seen[old] !== day) delete seen[old];
      seen[id] = day; await chrome.storage.local.set({ [key]: seen });
      return true;
    }
  } catch (_) { /* when in doubt, send */ }
  return true;
}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'OPEN_POPUP') {
    openPopupForText(msg.text || '', sender.tab?.windowId, sender.tab?.id)
      .then(opened => sendResponse({ opened }))
      .catch(() => sendResponse({ opened: false }));
    return true;
  }
  if (msg.type === 'CTP_TRANSLATE') {   // a sentence of a web page: the server of the site (smart-fallback: retries, rest after errors)
    const cloud = self.CTPCloud, text = String(msg.text || '').slice(0, 2000);
    if (!cloud || !text.trim()) { sendResponse({ text: null }); return; }
    cloud.run({ feature: 'translate', remote: stop => cloud.api.translate(text, msg.from === 'en' ? 'en' : 'zh', stop) })
      .then(r => sendResponse({ text: r.value }), () => sendResponse({ text: null }));
    return true;
  }
  if (msg.type === 'I18N') {
    // the pages of the person (the OCR frame, the hint of the selection icon) ask for their words in the language they use
    const answer = () => { const strings = {}; for (const key of (Array.isArray(msg.keys) ? msg.keys : []).slice(0, 60)) strings[String(key)] = T(String(key)); sendResponse({ strings }); };
    if (self.CTPI18n) self.CTPI18n.load().then(answer, answer); else answer();
    return true;
  }
  if (msg.type === 'WELCOME_REQUEST') {
    welcomeRequest(msg.action, sender, msg.lang).then(sendResponse, () => sendResponse({ ok: false, error: 'Could not open the extension.' }));
    return true;
  }
  if (msg.type === 'WELCOME_DONE') {
    // sent by the panel once it has shown the sample
    if (sender.url && sender.url.startsWith(chrome.runtime.getURL(''))) welcomeJob().then(job => { if (job && job.state === 'running') { chrome.storage.local.set({ welcomeJob: { ...job, state: 'complete' } }); try { track('welcome_demo_shown', { ms: Date.now() - job.startedAt }); } catch (_) { /* analytics never matters */ } } });
    return;
  }
  if (msg.type === 'LOAD_LEXICON') {
    // The word list (1.6 MB) is only needed by a page that is being annotated: inject it there, once.
    if (!sender.tab || !Number.isInteger(sender.tab.id)) { sendResponse({ ok: false }); return; }
    const target = { tabId: sender.tab.id };
    if (Number.isInteger(sender.frameId)) target.frameIds = [sender.frameId];
    chrome.scripting.executeScript({ target, files: ['lib/hsk-words.js', 'lib/lexicon-data.js'] }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === 'OCR_PREPARE') {
    // before the first reading: the model of text recognition is downloaded (once) by the offscreen page, and the page shows how far it is
    (async () => {
      try { await ensureOcrHost(); sendResponse(await chrome.runtime.sendMessage({ target: 'ocr-host', action: 'prepare' })); }
      catch (e) { sendResponse({ ok: false }); }
    })();
    return true;
  }
  if (msg.type === 'OCR_REGION') {
    // The part of the page the person framed: screenshot of the tab → that part → the offscreen page (ocr/host.js) reads it → lines go back.
    (async () => {
      try {
        const shot = await createImageBitmap(await (await fetch(await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' }))).blob());
        const scale = shot.width / (msg.viewport?.w || shot.width);
        const sx = Math.max(0, Math.round(msg.rect.x * scale)), sy = Math.max(0, Math.round(msg.rect.y * scale));
        const w = Math.max(1, Math.min(shot.width - sx, Math.round(msg.rect.w * scale))), h = Math.max(1, Math.min(shot.height - sy, Math.round(msg.rect.h * scale)));
        const canvas = new OffscreenCanvas(w, h);
        canvas.getContext('2d').drawImage(shot, sx, sy, w, h, 0, 0, w, h);
        const dataUrl = await blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
        await ensureOcrHost();
        sendResponse(await chrome.runtime.sendMessage({ target: 'ocr-host', dataUrl }));
      } catch (e) { sendResponse({ ok: false }); }
    })();
    return true;
  }
  if (msg.type === 'AMP_TRACK')    { if (!THROTTLED.has(msg.event)) track(msg.event, msg.props || {}); else throttled(msg.event, msg.props || {}, sender).then(send => { if (send) track(msg.event, msg.props || {}); }); return; }
  if (msg.type === 'RELOAD_ACTION') { setReloadAction(msg.tabId, msg.action).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false })); return true; }
  if (msg.type === 'CONTENT_READY') { takeReloadAction(sender).then(action => sendResponse({ action }), () => sendResponse({ action: null })); return true; }
  if (msg.type === 'AMP_IDENTIFY') { ampIdentify(msg.props || {}); return; }
});
