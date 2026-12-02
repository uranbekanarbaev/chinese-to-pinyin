/**
 * A page the extension cannot work on: the REAL popup (popup-v2.html + popup-v2.js) says why in calm words, offers what helps, never
 * "Refresh the page" when a refresh cannot help, and sends reason + page_kind (never the URL). Background: the reload action and the
 * events that are sent less often.
 */
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const click = element => element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const html = fs.readFileSync(path.join(__dirname, '..', 'extension', 'popup-v2.html'), 'utf8');
const note = () => $('page-note');
const buttons = () => [...note().querySelectorAll('button')].map(b => b.textContent);
const event = name => global.track.mock.calls.filter(c => c[0] === name).map(c => c[1]);

let injected, scriptErrors, sent;
async function openPopup(url, { errors = [], alive = false, fileAccess = false } = {}) {
  injected = 0; scriptErrors = [...errors]; sent = [];
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  $('source').contentEditable = 'true'; $('source').tabIndex = 0;   // jsdom has neither for a div
  global.PinyinPro = require('pinyin-pro');
  global.CTPTranslator = { translate: jest.fn(async () => ({ text: 'Hello', method: 'stub' })) };
  global.track = jest.fn(); global.__ctpPopupReady = jest.fn();
  global.speechSynthesis = { getVoices: () => [], addEventListener() {}, removeEventListener() {}, cancel() {}, speak() {} };
  chrome.action = { setBadgeText: jest.fn(async () => {}) };
  chrome.extension = { isAllowedFileSchemeAccess: jest.fn(async () => fileAccess) };
  const tab = { id: 7, url };
  chrome.tabs.query = jest.fn(async () => [tab]);
  chrome.tabs.get = jest.fn(async () => tab);
  chrome.tabs.create = jest.fn();
  chrome.tabs.reload = jest.fn(async () => {});
  chrome.tabs.sendMessage = jest.fn((id, msg, options, callback) => {
    const reply = typeof options === 'function' ? options : callback;
    setTimeout(() => reply(msg.type === 'PING' && (alive || injected >= 2) ? { alive: true } : msg.type === 'GET_STATE' ? { annotated: false } : undefined), 0);
  });
  chrome.scripting.executeScript = jest.fn(async () => { const error = scriptErrors.shift(); if (error) throw new Error(error); injected++; return []; });
  chrome.runtime.sendMessage = jest.fn((msg, callback) => { sent.push(msg); if (callback) callback({}); return Promise.resolve({}); });
  window.close = jest.fn();
  jest.isolateModules(() => require('../extension/popup-v2.js'));
  // the popup is done when it clears the toolbar badge, its last step on opening (up to 15 s on a busy machine)
  for (let waited = 0; !chrome.action.setBadgeText.mock.calls.length && waited < 15000; waited += 20) await sleep(20);
  await sleep(50);
}
afterEach(() => { expect(note().textContent).not.toMatch(/refresh/i); });

test('new tab: no red error, a calm hint, the cursor in the field, and a page to try it on', async () => {
  await openPopup('chrome://newtab/');
  expect(note().classList.contains('hidden')).toBe(false);
  expect(note().textContent).toMatch(/Type or paste Chinese above/);
  expect($('status').textContent).toBe('');
  expect(document.activeElement).toBe($('source'));
  expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  expect(event('popup_page_unavailable')).toEqual([{ reason: 'restricted_page', page_kind: 'newtab', version: '2.1.0', surface: 'popup', ui: 'popup' }]);
  click(note().querySelector('button'));
  expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://pinyinconvert.com/welcome/#usage' });
});

test.each([
  ['chrome://settings/', 'browser_internal'], ['edge://newtab/', 'newtab'], ['chrome-extension://abcdefghijklmnopabcdefghijklmnop/x.html', 'extension'], [undefined, 'other'],
])('%s is a converter page (%s)', async (url, kind) => {
  await openPopup(url);
  expect(note().dataset.reason).toBe('restricted');
  expect(event('popup_page_unavailable')[0]).toMatchObject({ reason: 'restricted_page', page_kind: kind });
});

test('the store page after installing: it says why, never "Refresh", and opens a sample page; nothing is injected', async () => {
  await openPopup('https://chromewebstore.google.com/detail/pinyin-converter/ljjmbedihaoacgeedgbkmakoibkekimn');
  expect(note().textContent).toMatch(/store pages/);
  expect(buttons()).toEqual(['Open a sample page']);
  expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  expect(event('popup_page_unavailable')[0]).toMatchObject({ reason: 'store_page', page_kind: 'store' });
  click(note().querySelector('button'));
  expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://pinyinconvert.com/welcome/#usage' });
  expect(window.close).toHaveBeenCalled();
});

test.each(['https://microsoftedge.microsoft.com/addons/detail/x', 'https://addons.mozilla.org/firefox/addon/x/', 'https://chrome.google.com/webstore/detail/x'])('%s is a store page too', async url => {
  await openPopup(url);
  expect(note().dataset.reason).toBe('store_page');
});

test.each([['chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html'], ['https://example.com/files/lesson.pdf'], ['file:///Users/me/a.pdf']])('a PDF (%s) gets its own hint', async url => {
  await openPopup(url);
  expect(note().textContent).toMatch(/PDF files/);
  expect(event('popup_page_unavailable')[0]).toMatchObject({ page_kind: 'pdf' });
  expect(JSON.stringify(event('popup_page_unavailable'))).not.toMatch(/lesson|Users/);
});

test('a file without file access: how to allow it, with the settings of this extension', async () => {
  await openPopup('file:///Users/me/notes.html');
  expect(note().textContent).toMatch(/access to file URLs/);
  click(note().querySelector('button'));
  expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/?id=test-extension-id' });
  expect(event('popup_page_unavailable')[0]).toMatchObject({ reason: 'restricted_page', page_kind: 'file' });
});

test('a file with file access is annotated like any page', async () => {
  await openPopup('file:///Users/me/notes.html', { fileAccess: true });
  expect(note().classList.contains('hidden')).toBe(true);
  expect(injected).toBe(2);
});

test.each([
  ['This page cannot be scripted due to an ExtensionsSettings policy.', 'policy_blocked', /organization/],
  ['The extensions gallery cannot be scripted.', 'store_page', /store pages/],
  ['Frame with ID 0 is showing error page', 'error_page', /did not load/],
])('"%s" → %s', async (error, reason, words) => {
  await openPopup('https://example.com/', { errors: [error] });
  expect(note().textContent).toMatch(words);
  expect(event('popup_page_unavailable')[0]).toMatchObject({ reason, page_kind: 'web', domain: 'example.com' });
  expect(event('content_script_recovery_failed')[0]).toMatchObject({ kind: reason });
});

test('a tab that is still navigating gets one more try after 600 ms and then works', async () => {
  await openPopup('https://example.com/', { errors: ['Frame with ID 0 was removed.'] });
  expect(note().classList.contains('hidden')).toBe(true);
  expect(event('popup_page_unavailable')).toEqual([]);
  expect(event('content_script_recovered')[0]).toMatchObject({ retried: true });
});

test('a page that never connects: a big "Reload the page"; the reload leaves an annotate action and closes the popup', async () => {
  await openPopup('https://example.com/', { errors: ['Something else', 'Something else'] });
  expect(note().textContent).toMatch(/not connected yet/);
  expect(note().querySelector('.page-note-big').textContent).toBe('Reload the page');
  click(note().querySelector('.page-note-big'));
  await sleep(20);
  expect(sent).toContainEqual({ type: 'RELOAD_ACTION', tabId: 7, action: 'annotate' });
  expect(chrome.tabs.reload).toHaveBeenCalledWith(7);
  expect(window.close).toHaveBeenCalled();
  expect(event('popup_reload_clicked')[0]).toMatchObject({ domain: 'example.com' });
});

test('a working page shows no note and sends no unavailable event', async () => {
  await openPopup('https://zh.wikipedia.org/wiki/汉语', { alive: true });
  expect(note().classList.contains('hidden')).toBe(true);
  expect(event('popup_page_unavailable')).toEqual([]);
  expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
});

describe('background', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
  let listener, session, local;
  const area = data => ({
    get: jest.fn(async key => (key in data ? { [key]: data[key] } : {})),
    set: jest.fn(async values => { Object.assign(data, values); }),
    remove: jest.fn(async key => { delete data[key]; }),
  });
  beforeEach(() => {
    session = {}; local = {};
    global.chrome = {
      runtime: { setUninstallURL: jest.fn(), getManifest: () => ({ version: '2.3.0' }), getURL: p => p, onInstalled: { addListener() {} }, onMessage: { addListener: fn => { listener = fn; } } },
      i18n: { getUILanguage: () => 'en' },
      storage: { session: area(session), local: area(local), sync: { get: (k, cb) => cb({}), set() {} } },
      tabs: { create: jest.fn(), query: jest.fn(), sendMessage: jest.fn() },
      contextMenus: { removeAll: cb => cb(), create() {}, onClicked: { addListener() {} } },
      action: { setBadgeText: jest.fn(async () => {}), setBadgeBackgroundColor: jest.fn(async () => {}) },
      scripting: { executeScript: jest.fn(async () => []) },
    };
    global.importScripts = jest.fn(); global._ampGetDeviceId = jest.fn(async () => 'd'); global.track = jest.fn(); global.ampIdentify = jest.fn();
    new Function(source)();
  });
  const ask = (msg, sender) => new Promise(resolve => { if (listener(msg, sender, resolve) !== true) resolve(undefined); });
  const relay = async (event, props, sender) => { listener({ type: 'AMP_TRACK', event, props }, sender, () => {}); await sleep(5); };

  test('after "Reload the page" the page asks once, gets "annotate", and the recovery is counted', async () => {
    await ask({ type: 'RELOAD_ACTION', tabId: 7, action: 'annotate' }, {});
    expect(await ask({ type: 'CONTENT_READY' }, { tab: { id: 7 }, frameId: 3, url: 'https://example.com/a' })).toEqual({ action: null });
    expect(await ask({ type: 'CONTENT_READY' }, { tab: { id: 7 }, frameId: 0, url: 'https://example.com/a' })).toEqual({ action: 'annotate' });
    expect(await ask({ type: 'CONTENT_READY' }, { tab: { id: 7 }, frameId: 0, url: 'https://example.com/a' })).toEqual({ action: null });
    expect(track).toHaveBeenCalledWith('popup_recovered_after_reload', expect.objectContaining({ domain: 'example.com', action: 'annotate' }));
  });
  test('an action older than two minutes is dropped', async () => {
    session.reloadAction_7 = { action: 'annotate', at: Date.now() - 200000 };
    expect(await ask({ type: 'CONTENT_READY' }, { tab: { id: 7 }, frameId: 0, url: 'https://example.com/' })).toEqual({ action: null });
  });
  test('selection_icon_shown: once per tab and site in a session', async () => {
    const page = (id, url) => ({ tab: { id }, url });
    for (let i = 0; i < 5; i++) await relay('selection_icon_shown', { length: 2 }, page(1, 'https://a.com/x'));
    await relay('selection_icon_shown', { length: 2 }, page(1, 'https://b.com/'));
    await relay('selection_icon_shown', { length: 2 }, page(2, 'https://a.com/y'));
    expect(track.mock.calls.filter(c => c[0] === 'selection_icon_shown')).toHaveLength(3);
  });
  test('annotation_empty: automatic ones once per site a day, the button always; other events at once', async () => {
    for (let i = 0; i < 4; i++) await relay('annotation_empty', { domain: 'a.com', source: 'auto' }, {});
    await relay('annotation_empty', { domain: 'b.com', source: 'auto' }, {});
    await relay('annotation_empty', { domain: 'a.com', source: 'manual' }, {});
    expect(track.mock.calls.filter(c => c[0] === 'annotation_empty')).toHaveLength(3);
    listener({ type: 'AMP_TRACK', event: 'annotation_received', props: { count: 3 } }, {}, () => {});
    expect(track).toHaveBeenCalledWith('annotation_received', { count: 3 });
  });
});
