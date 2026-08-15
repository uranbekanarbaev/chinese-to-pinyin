importScripts('lib/amplitude.js');
importScripts('lib/ga4.js');

const WELCOME_URL   = 'https://hsk-tutor.com/welcome-page/chinese-to-pinyin';
const UNINSTALL_URL = 'https://hsk-tutor.com/uninstall-page/chinese-to-pinyin';

// Uninstall URL includes device_id so funnel tracks the same user
_ampGetDeviceId().then(deviceId => {
  chrome.runtime.setUninstallURL(UNINSTALL_URL + '?amp_device_id=' + deviceId);
});

chrome.runtime.onInstalled.addListener(details => {
  chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate'], data => {
    const defaults = {};
    if (!data.pinyinFormat) defaults.pinyinFormat = 'symbol';
    if (data.autoAnnotate === undefined) defaults.autoAnnotate = false;
    if (Object.keys(defaults).length) chrome.storage.sync.set(defaults);
  });

  if (details.reason === 'install') {
    _ampGetDeviceId().then(deviceId => {
      chrome.tabs.create({ url: WELCOME_URL + '?amp_device_id=' + deviceId });
    });
    track('Расш_расширение_установлено', {
      версия: chrome.runtime.getManifest().version,
      язык:   chrome.i18n.getUILanguage(),
    });
  }

  if (details.reason === 'update') {
    track('Расш_расширение_обновлено', {
      предыдущая_версия: details.previousVersion,
      новая_версия:      chrome.runtime.getManifest().version,
    });
  }

  chrome.contextMenus.create({
    id: 'pinyin-selection',
    title: 'Show Pinyin',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'pinyin-selection' && info.selectionText) {
    track('Расш_контекстное_меню_нажато', {
      длина_текста: info.selectionText.length,
      есть_контент: info.selectionText.length > 0,
    });
    chrome.storage.local.set({ pendingText: info.selectionText }, () => {
      chrome.action.openPopup().catch(() => {});
    });
  }
});

// Relay ampTrack / ampIdentify calls from content.js
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'AMP_TRACK')    track(msg.event, msg.props || {});
  if (msg.type === 'AMP_IDENTIFY') ampIdentify(msg.props || {});
});
