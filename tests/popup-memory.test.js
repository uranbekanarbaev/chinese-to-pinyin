/**
 * The popup closes whenever the browser takes the focus, so what is in it is kept on the device and comes back: the text, the pinyin
 * that is half typed, the English that is half typed, the mode. REAL popup (popup-v2.html + popup-v2.js) in jsdom.
 */
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const html = fs.readFileSync(path.join(__dirname, '..', 'extension', 'popup-v2.html'), 'utf8');
let store;

async function openPopup(initial = {}) {
  store = { ...initial };
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  global.PinyinPro = require('pinyin-pro');
  global.CTPTranslator = { translate: jest.fn(async () => ({ text: 'Hello', method: 'stub' })) };
  global.track = jest.fn();
  global.__ctpPopupReady = jest.fn();
  if (!window.crypto.randomUUID) window.crypto.randomUUID = () => '00000000-0000-0000-0000-000000000000';
  require('../extension/lib/pinyin-ime.js');
  const append = document.head.appendChild.bind(document.head);
  document.head.appendChild = node => {
    if (node.tagName === 'SCRIPT' && /ime-data\.js$/.test(node.src)) { require('../extension/lib/ime-data.js'); setTimeout(() => node.onload && node.onload(), 0); return node; }
    return append(node);
  };
  chrome.action = { setBadgeText: jest.fn(async () => {}) };
  chrome.storage.local.get = jest.fn((keys, cb) => {
    const list = Array.isArray(keys) ? keys : [keys], value = {};
    for (const key of list) if (key in store) value[key] = store[key];
    if (cb) cb(value);
    return Promise.resolve(value);
  });
  chrome.storage.local.set = jest.fn(values => { Object.assign(store, values); return Promise.resolve(); });
  chrome.storage.local.remove = jest.fn(keys => { for (const key of [].concat(keys)) delete store[key]; return Promise.resolve(); });
  jest.isolateModules(() => require('../extension/popup-v2.js'));
  await sleep(60);
  $('source').contentEditable = 'true';
}
const type = text => { $('source').textContent = text; $('source').dispatchEvent(new Event('input', { bubbles: true })); };
const editorText = () => { const copy = $('source').cloneNode(true); copy.querySelectorAll('rt,.py-only,.gloss-en').forEach(n => n.remove()); return copy.textContent; };

test('what is typed is saved on the device a moment later', async () => {
  await openPopup();
  type('你好世界');
  await sleep(900);
  expect(store.popupState).toMatchObject({ mode: 'text', text: '你好世界' });
});

test('the text is there again when the popup is opened the next time', async () => {
  await openPopup({ popupState: { mode: 'text', text: '我们学习中文', pinyin: '', english: '', at: Date.now() - 3600e3 } });
  expect(editorText()).toBe('我们学习中文');
});

test('Pinyin → 汉字 comes back with the characters already typed and the pinyin that was half typed', async () => {
  await openPopup({ popupState: { mode: 'pinyin', text: '你好', pinyin: 'wo', english: '', at: Date.now() } });
  await sleep(100);
  expect($('pinyin-input-toggle').getAttribute('aria-pressed')).toBe('true');
  expect($('pinyin-input').value).toBe('wo');
  expect(editorText()).toBe('你好我');
});

test('English → 汉字 comes back with its half typed word', async () => {
  await openPopup({ popupState: { mode: 'english', text: '你好', pinyin: '', english: 'library', at: Date.now() } });
  await sleep(100);
  expect($('english-input-toggle').getAttribute('aria-pressed')).toBe('true');
  expect($('english-input').value).toBe('library');
  expect(editorText()).toBe('你好');
});

test('a week-old memory is not brought back', async () => {
  await openPopup({ popupState: { mode: 'text', text: '旧的文字', pinyin: '', english: '', at: Date.now() - 8 * 864e5 } });
  expect(editorText()).toBe('');
});

test('text sent from the page (the context menu) wins over the memory', async () => {
  await openPopup({ pendingText: '选中的字', popupState: { mode: 'text', text: '旧的文字', pinyin: '', english: '', at: Date.now() } });
  expect(editorText()).toBe('选中的字');
});

test('clearing leaves nothing to come back to', async () => {
  await openPopup({ popupState: { mode: 'text', text: '你好', pinyin: '', english: '', at: Date.now() } });
  $('clear').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await sleep(900);
  expect(store.popupState).toBeUndefined();
});
