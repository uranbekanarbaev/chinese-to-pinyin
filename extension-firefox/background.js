if (typeof importScripts === 'function') {
  importScripts('lib/amplitude.js');
  importScripts('lib/ga4.js');
}

// ── Global error handlers ──────────────────────────────────────────────────

self.addEventListener('error', e => {
  console.error('CTP background error:', e.message);
});
self.addEventListener('unhandledrejection', e => {
  console.error('CTP background rejection:', e.reason);
});

const WELCOME_URL   = 'https://pinyinconvert.com/welcome-page/chinese-to-pinyin';
const UNINSTALL_URL = 'https://pinyinconvert.com/uninstall-page/chinese-to-pinyin';
const CONTENT_FILES = ['lib/pinyin-pro.js', 'lib/zhuyin.js', 'lib/readings.js', 'lib/readings-hsk.js', 'lib/lexicon.js', 'lib/line-overlay.js', 'ocr-overlay.js', 'content.js', 'selection-icon.js'];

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
  chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate', 'selectionIcon', 'translationDefault', 'pagePinyinSize', 'videoPinyinSize', 'popupTextSizes'], data => {
    const defaults = {};
    if (!data.pinyinFormat) defaults.pinyinFormat = 'symbol';
    if (data.autoAnnotate === undefined) defaults.autoAnnotate = false;
    if (data.selectionIcon === undefined) defaults.selectionIcon = true;
    if (data.translationDefault === undefined) defaults.translationDefault = true;
    if (data.pagePinyinSize === undefined) defaults.pagePinyinSize = 14;
    if (data.videoPinyinSize === undefined) defaults.videoPinyinSize = 18;
    if (!data.popupTextSizes) defaults.popupTextSizes = { hanzi:22, pinyin:10, english:12 };
    if (Object.keys(defaults).length) chrome.storage.sync.set(defaults);
  });

  if (details.reason === 'install') {
    _ampGetDeviceId().then(deviceId => {
      chrome.tabs.create({ url: WELCOME_URL + '?amp_device_id=' + encodeURIComponent(deviceId) });
    });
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

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'pinyin-selection',
      title: 'Show Pinyin Converter',
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: 'pinyin-image',
      title: 'Pinyin for the text in this picture',
      contexts: ['image'],
    });
  });
});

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
async function openPopupForText(text, windowId, tabId) {
  try { await chrome.storage.local.set({ pendingText: text, pendingTabId: Number.isInteger(tabId) ? tabId : null }); }
  catch (_) { return false; }
  // The side panel (already open: it picks the text up from storage; closed: it opens and reads it).
  try {
    if (typeof chrome.sidePanel?.open === 'function' && Number.isInteger(windowId)) { await chrome.sidePanel.open({ windowId }); return true; }
  } catch (_) { /* needs a user gesture or a newer browser: try the popup */ }
  try {
    if (typeof chrome.action?.openPopup !== 'function') throw new Error('action.openPopup is unavailable');
    await chrome.action.openPopup(Number.isInteger(windowId) ? { windowId } : undefined);
    return true;
  } catch (_) {
    // openPopup is only generally available from Chrome 127. Edge/Brave builds and stricter
    // window-focus states may reject it, so use the exact same popup document in a compact extension
    // window instead of silently doing nothing.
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
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'OPEN_POPUP') {
    openPopupForText(msg.text || '', sender.tab?.windowId, sender.tab?.id)
      .then(opened => sendResponse({ opened }))
      .catch(() => sendResponse({ opened: false }));
    return true;
  }
  if (msg.type === 'LOAD_LEXICON') {
    // The word list (1.6 MB) is only needed by a page that is being annotated: inject it there, once.
    if (!sender.tab || !Number.isInteger(sender.tab.id)) { sendResponse({ ok: false }); return; }
    const target = { tabId: sender.tab.id };
    if (Number.isInteger(sender.frameId)) target.frameIds = [sender.frameId];
    chrome.scripting.executeScript({ target, files: ['lib/hsk-words.js', 'lib/lexicon-data.js'] }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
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
  if (msg.type === 'AMP_TRACK')    { track(msg.event, msg.props || {}); return; }
  if (msg.type === 'AMP_IDENTIFY') { ampIdentify(msg.props || {}); return; }
});
