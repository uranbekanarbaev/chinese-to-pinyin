/**
 * The side panel (popup-v2.html?panel=1): it stays open while the user moves between tabs, so it follows the tab in front and takes text
 * that is sent from the page while it is open. REAL popup in jsdom, plus the manifests of the three browsers.
 */
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'extension', 'popup-v2.html'), 'utf8');
const manifest = dir => JSON.parse(fs.readFileSync(path.join(root, dir, 'manifest.json'), 'utf8'));

describe('manifests', () => {
  test.each(['extension', 'extension-edge'])('%s: the icon opens a side panel (no toolbar popup), Chrome 116 or newer', dir => {
    const m = manifest(dir);
    expect(m.action.default_popup).toBeUndefined();
    expect(m.side_panel.default_path).toBe('popup-v2.html?panel=1');
    expect(m.permissions).toContain('sidePanel');
    expect(m.minimum_chrome_version).toBe('116');
  });
  test('Firefox has no side panel API and keeps the toolbar popup', () => {
    const m = manifest('extension-firefox');
    expect(m.action.default_popup).toBe('popup-v2.html');
    expect(m.side_panel).toBeUndefined();
    expect(m.permissions).not.toContain('sidePanel');
  });
});

async function openPanel(search) {
  history.replaceState({}, '', '/popup-v2.html' + search);
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  document.documentElement.className = '';
  global.PinyinPro = require('pinyin-pro');
  global.CTPTranslator = { translate: jest.fn(async () => ({ text: 'Hello', method: 'stub' })) };
  global.track = jest.fn();
  global.__ctpPopupReady = jest.fn();
  if (!window.crypto.randomUUID) window.crypto.randomUUID = () => '00000000-0000-0000-0000-000000000000';
  const store = {};
  const events = { activated: [], updated: [], changed: [] };
  chrome.action = { setBadgeText: jest.fn(async () => {}) };
  chrome.tabs.onActivated = { addListener: fn => events.activated.push(fn) };
  chrome.tabs.onUpdated = { addListener: fn => events.updated.push(fn) };
  chrome.storage.onChanged = { addListener: fn => events.changed.push(fn) };
  chrome.storage.local.get = jest.fn((keys, cb) => { const list = [].concat(keys), value = {}; for (const k of list) if (k in store) value[k] = store[k]; if (cb) cb(value); return Promise.resolve(value); });
  chrome.storage.local.set = jest.fn(values => { Object.assign(store, values); return Promise.resolve(); });
  chrome.storage.local.remove = jest.fn(keys => { for (const k of [].concat(keys)) delete store[k]; return Promise.resolve(); });
  chrome.tabs.query.mockClear();
  jest.isolateModules(() => require('../extension/popup-v2.js'));
  await sleep(80);
  $('source').contentEditable = 'true';
  return { store, events };
}
const text = () => { const copy = $('source').cloneNode(true); copy.querySelectorAll('rt,.py-only,.gloss-en').forEach(n => n.remove()); return copy.textContent; };

test('opened as the panel it fills the panel and follows the tab in front', async () => {
  const { events } = await openPanel('?panel=1');
  expect(document.documentElement.classList.contains('panel')).toBe(true);
  expect(events.activated).toHaveLength(1);
  const before = chrome.tabs.query.mock.calls.length;
  events.activated[0]({ tabId: 7 });
  events.activated[0]({ tabId: 8 });                    // two quick switches are one look at the new tab
  await sleep(400);
  expect(chrome.tabs.query.mock.calls.length).toBe(before + 1);
  events.updated[0](8, { status: 'complete' }, { id: 8, active: true });
  events.updated[0](9, { status: 'complete' }, { id: 9, active: false });   // a tab in the background changes nothing
  await sleep(400);
  expect(chrome.tabs.query.mock.calls.length).toBe(before + 2);
});

test('text sent from the page while the panel is open goes into it, and is taken out of the storage', async () => {
  const { store, events } = await openPanel('?panel=1');
  store.pendingText = '选中的字'; store.pendingTabId = 5;
  events.changed.forEach(fn => fn({ pendingText: { newValue: '选中的字' } }, 'local'));   // every listener hears it (the panel's, and the one of the model progress line)
  await sleep(100);
  expect(text()).toBe('选中的字');
  expect(store.pendingText).toBeUndefined();
  expect(store.pendingTabId).toBeUndefined();
});

test('the toolbar popup (no panel flag) does not watch tabs', async () => {
  const { events } = await openPanel('');
  expect(document.documentElement.classList.contains('panel')).toBe(false);
  expect(events.activated).toHaveLength(0);
  expect(events.changed).toHaveLength(1);   // only the progress line of the models listens; nothing about pending text
});
