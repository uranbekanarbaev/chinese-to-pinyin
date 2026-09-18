importScripts('lib/amplitude.js');
importScripts('lib/ga4.js');

// ── Global error handlers ──────────────────────────────────────────────────

self.addEventListener('error', e => {
  console.error('CTP background error:', e.message);
});
self.addEventListener('unhandledrejection', e => {
  console.error('CTP background rejection:', e.reason);
});

const WELCOME_URL   = 'https://hsk-tutor.com/welcome-page/chinese-to-pinyin';
const UNINSTALL_URL = 'https://hsk-tutor.com/uninstall-page/chinese-to-pinyin';

// Uninstall URL includes device_id so funnel tracks the same user
_ampGetDeviceId().then(deviceId => {
  chrome.runtime.setUninstallURL(UNINSTALL_URL + '?amp_device_id=' + deviceId);
});

chrome.runtime.onInstalled.addListener(details => {
  chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate', 'selectionIcon', 'translateDefault'], data => {
    const defaults = {};
    if (!data.pinyinFormat) defaults.pinyinFormat = 'symbol';
    if (data.autoAnnotate === undefined) defaults.autoAnnotate = false;
    if (data.selectionIcon === undefined) defaults.selectionIcon = true;
    if (data.translateDefault === undefined) defaults.translateDefault = true;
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

    // Inject content script into all already-open tabs so users don't have to refresh
    chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }, tabs => {
      for (const tab of (tabs || [])) {
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['lib/pinyin-pro.js', 'lib/dict.js', 'lib/segment.js', 'lib/translator-v2.js', 'content.js', 'panel-v2.js'],
        }).catch(() => {}); // ignore tabs where injection fails (restricted pages etc)
      }
    });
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
      title: 'Show Chinese to Pinyin',
      contexts: ['selection'],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'pinyin-selection' && info.selectionText) {
    track('Расш_контекстное_меню_нажато', {
      длина_текста: info.selectionText.length,
      есть_контент: info.selectionText.length > 0,
    });
    chrome.storage.local.set({ pendingText: info.selectionText, pendingPanelText: info.selectionText }, () => {
      const tabId = tab?.id;
      if (tabId) chrome.tabs.sendMessage(tabId, { type: 'OPEN_PANEL', text: info.selectionText }, () => void chrome.runtime.lastError);
      chrome.action.openPopup().catch(() => {});
    });
  }
});

// Relay ampTrack / ampIdentify calls from content.js
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'AMP_TRACK')    { track(msg.event, msg.props || {}); return; }
  if (msg.type === 'AMP_IDENTIFY') { ampIdentify(msg.props || {}); return; }
});
