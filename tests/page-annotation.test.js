/**
 * The page switch of the popup — "Annotate page": on = pinyin on this page and on every page you open, off = pages as they were —
 * against the REAL content script. The popup runs in jest's jsdom; each frame of the page is a
 * second jsdom with the real content.js in it; a bridge stands in for chrome.tabs.sendMessage.
 */
const fs = require('fs');
const path = require('path');
// jest's jsdom environment hides these Node globals, and requiring jsdom itself needs them.
Object.assign(global, { TextEncoder: require('util').TextEncoder, TextDecoder: require('util').TextDecoder });
const { JSDOM } = require('jsdom');

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const click = element => element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const read = file => fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8');
const popupHtml = read('popup-v2.html');
const contentScript = read('content.js');

const ORIGINAL = '<p>你好，世界。</p><div><span>中文 text</span></div>';
const IFRAME_ORIGINAL = '<p>嵌入的中文</p>';
const on = () => $('annotate').getAttribute('aria-pressed') === 'true';
const message = () => $('status').textContent;
const rubies = frame => frame.document.querySelectorAll('ruby[data-pinyin-ext]').length;
// The popup looks again this long after taking the pinyin off (see REMOVAL_CHECK_MS in popup-v2.js).
const removalCheck = () => sleep(600);
async function until(condition, ms = 3000) {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error('timed out waiting for: ' + condition);
    await sleep(10);
  }
}

let syncStore, frames, received;

// One frame of the page: its own document with the real content.js running in it.
function startFrame(id, html) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { url: 'https://example.com/', runScripts: 'outside-only' });
  const listeners = [];
  dom.window.PinyinPro = require('pinyin-pro');
  dom.window.chrome = {
    runtime: { id: 'test-extension-id', lastError: null, sendMessage: () => {}, onMessage: { addListener: fn => listeners.push(fn) } },
    storage: { sync: { get: (keys, callback) => callback({ ...syncStore }) } },
  };
  dom.window.eval(contentScript);
  return { id, window: dom.window, document: dom.window.document, listeners };
}

// chrome.tabs.sendMessage: to one frame when the popup names it, otherwise to all of them; the
// first answer wins.
function bridge(tabId, msg, second, third) {
  const options = typeof second === 'function' ? {} : second;
  const callback = typeof second === 'function' ? second : third;
  const targets = frames.filter(frame => options.frameId === undefined || frame.id === options.frameId);
  let answered = false;
  received.push({ msg, frameId: options.frameId });
  for (const frame of targets) {
    for (const listener of frame.listeners) {
      listener(msg, {}, response => { if (!answered) { answered = true; setTimeout(() => callback(response), 0); } });
    }
  }
  if (!targets.some(frame => frame.listeners.length)) setTimeout(() => callback(undefined), 0);
}
const sent = type => received.filter(entry => entry.msg.type === type);

// The page: frame 0 is the top document, the others are iframes. Waits for load, which is when a
// content script that is set to auto-annotate does its work.
async function openPage(...htmls) {
  frames = htmls.map((html, index) => startFrame(index, html));
  await until(() => frames.every(frame => frame.document.readyState === 'complete'));
}

async function openPopup() {
  document.body.innerHTML = popupHtml.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  chrome.action.setBadgeText.mockClear();
  jest.isolateModules(() => require('../extension/popup-v2.js'));
  await until(() => chrome.action.setBadgeText.mock.calls.length > 0); // the last thing the popup does on opening
}

// Another annotator in the top frame that uses the same markup and puts the pinyin back whenever
// text reappears — an older copy of the extension installed next to this one, or a copy left
// running in the tab from before a reload.
function startOtherAnnotator(frame) {
  frame.window.eval(`(() => {
    const ATTR = 'data-pinyin-ext', CHINESE = /[一-鿿]/;
    const annotate = node => {
      const wrapper = document.createElement('span');
      wrapper.setAttribute(ATTR, 'wrapper');
      wrapper.dataset.orig = node.textContent;
      for (const char of node.textContent) {
        const ruby = document.createElement('ruby');
        ruby.setAttribute(ATTR, '1');
        ruby.append(char, Object.assign(document.createElement('rt'), { textContent: 'x' }));
        wrapper.append(ruby);
      }
      node.replaceWith(wrapper);
    };
    const annotateAll = () => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.filter(n => CHINESE.test(n.textContent) && !n.parentElement.closest('[' + ATTR + ']')).forEach(annotate);
    };
    window.__otherAnnotator = new MutationObserver(() => setTimeout(annotateAll, 120));
    window.__otherAnnotator.observe(document.body, { childList: true, subtree: true });
    annotateAll();
  })()`);
}

beforeAll(() => {
  global.PinyinPro = require('pinyin-pro');
  global.CTPTranslator = { translate: jest.fn(async () => ({ text: 'Hello', method: 'stub' })) };
  if (!window.crypto.randomUUID) window.crypto.randomUUID = () => '00000000-0000-0000-0000-000000000000';
  require('../extension/lib/pinyin-ime.js');
});

beforeEach(() => {
  syncStore = {};
  received = [];
  frames = [];
  chrome.tabs.sendMessage = jest.fn(bridge);
  chrome.storage.sync.get = jest.fn((keys, callback) => {
    const value = Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(key => key in syncStore).map(key => [key, syncStore[key]]));
    if (callback) callback(value);
    return Promise.resolve(value);
  });
  chrome.storage.sync.set = jest.fn(async values => { Object.assign(syncStore, values); });
  chrome.action = { setBadgeText: jest.fn(async () => {}) };
});
afterEach(() => {
  // Stop every observer before the window goes away, or jsdom delivers their last records to a page that no longer has a document.
  for (const frame of frames) {
    if (frame.window.__otherAnnotator) frame.window.__otherAnnotator.disconnect();
    for (const listener of frame.listeners) {
      for (const type of ['REMOVE_ANNOTATIONS', 'REMOVE_VIDEO_ANNOTATIONS']) listener({ type }, {}, () => {});
    }
    frame.window.close();
  }
});

describe('opening the popup on a page', () => {
  test('nothing annotated: the switch is off', async () => {
    await openPage(ORIGINAL);
    await openPopup();
    expect(on()).toBe(false);
    expect($('annotate').textContent).toBe('Annotate page');
  });

  test('annotated automatically at load: the switch is on', async () => {
    syncStore.autoAnnotate = true;
    await openPage(ORIGINAL);
    expect(rubies(frames[0])).toBeGreaterThan(0);
    await openPopup();
    expect(on()).toBe(true);
  });

  test('switched on in an earlier visit to the popup: still on when the popup is opened again', async () => {
    await openPage(ORIGINAL);
    await openPopup();
    click($('annotate'));
    await until(() => on());
    await until(() => rubies(frames[0]) > 0);
    await openPopup();                       // closed and opened again: a new popup, the same page
    expect(on()).toBe(true);
  });

  test('a page the extension cannot reach is left alone', async () => {
    await openPage();                        // no frame answers
    await openPopup();
    expect(on()).toBe(false);
  });
});

describe('the "Annotate page" switch', () => {
  test('on: annotates the page, saves that every page is annotated, and says nothing more', async () => {
    await openPage(ORIGINAL);
    await openPopup();
    click($('annotate'));
    await until(() => on() && rubies(frames[0]) > 0);
    expect(syncStore.autoAnnotate).toBe(true);
    expect(message()).toBe('');
  });

  test('off: the page is exactly as it was, the iframes too, and every page is no longer annotated', async () => {
    syncStore.autoAnnotate = true;
    await openPage(ORIGINAL, IFRAME_ORIGINAL);
    expect(rubies(frames[1])).toBeGreaterThan(0);
    await openPopup();
    click($('annotate'));
    await until(() => !on());
    expect(frames[0].document.body.innerHTML).toBe(ORIGINAL);
    expect(frames[1].document.body.innerHTML).toBe(IFRAME_ORIGINAL);
    expect(syncStore.autoAnnotate).toBe(false);
    await removalCheck();
    expect(message()).toBe('');
  });

  test('off and on again: the next press annotates again', async () => {
    await openPage(ORIGINAL);
    await openPopup();
    click($('annotate'));
    await until(() => on() && rubies(frames[0]) > 0);
    click($('annotate'));
    await until(() => !on());
    await removalCheck();
    click($('annotate'));
    await until(() => on() && rubies(frames[0]) > 0);
  });

  test('an unrelated message is not wiped by turning it off', async () => {
    await openPage(ORIGINAL);
    await openPopup();
    click($('annotate'));
    await until(() => on());
    $('status').textContent = 'Copied pinyin';
    click($('annotate'));
    await until(() => !on());
    expect(message()).toBe('Copied pinyin');
    await removalCheck();
  });
});

describe('the pinyin keeps coming back', () => {
  test('another annotator puts it back: the popup says so instead of showing a page that was clean for an instant', async () => {
    syncStore.autoAnnotate = true;
    await openPage(ORIGINAL);
    startOtherAnnotator(frames[0]);                    // it annotated the page before the popup was opened
    await openPopup();
    expect(on()).toBe(true);
    click($('annotate'));
    await until(() => message().includes('another copy'));
    expect(message()).toBe('Pinyin is still on this page: another copy of the extension keeps adding it. Refresh the page or turn the other copy off.');
    expect(syncStore.autoAnnotate).toBe(false);          // this copy's own setting is off regardless
  });
});

describe('the annotation stays on a site that changes without reloading', () => {
  test('a new address and a replaced <body> are annotated again', async () => {
    syncStore.autoAnnotate = true;
    await openPage(ORIGINAL);
    expect(rubies(frames[0])).toBeGreaterThan(0);
    const { window, document } = frames[0];
    const body = document.createElement('body');
    body.innerHTML = '<main><p>新的页面，新的内容。</p></main>';
    document.documentElement.replaceChild(body, document.body);   // the site swaps the whole body, then the address changes
    window.history.pushState({}, '', '/second');
    await until(() => rubies(frames[0]) > 0, 6000);
    expect(document.body.querySelector('ruby[data-pinyin-ext]')).not.toBeNull();
  });
});

describe('a page with no Chinese text', () => {
  test('says so', async () => {
    await openPage('<p>only English</p>');
    await openPopup();
    click($('annotate'));
    await until(() => message() !== '');
    expect(message()).toMatch(/^No Chinese text on this page yet/);
  });
});
