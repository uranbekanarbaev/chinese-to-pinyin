/**
 * extension/background.js: selecting text opens the toolbar popup. Browsers that cannot open it
 * programmatically use the same popup document in a compact extension window.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'extension', 'background.js'), 'utf8');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

let listeners, chromeMock;

function load() {
  listeners = {};
  chromeMock = {
    runtime: {
      setUninstallURL: jest.fn(),
      getManifest: () => ({ version: '2.1.0' }),
      getURL: path => `chrome-extension://test/${path}`,
      onInstalled: { addListener: fn => { listeners.installed = fn; } },
      onMessage: { addListener: fn => { listeners.message = fn; } },
    },
    i18n: { getUILanguage: () => 'en' },
    storage: {
      sync: { get: jest.fn((keys, callback) => callback({})), set: jest.fn() },
      local: { set: jest.fn(async () => {}), remove: jest.fn() },
    },
    tabs: { create: jest.fn(), query: jest.fn((query, callback) => callback([{ id: 11, windowId: 21 }, { id: 12, windowId: 22 }])), sendMessage: jest.fn() },
    windows: { create: jest.fn(async () => ({ id: 31 })) },
    scripting: { executeScript: jest.fn(async () => []) },
    contextMenus: { removeAll: jest.fn(callback => callback()), create: jest.fn(), onClicked: { addListener: fn => { listeners.menu = fn; } } },
    action: {
      openPopup: jest.fn(async () => {}),
      setBadgeText: jest.fn(async () => {}),
      setBadgeBackgroundColor: jest.fn(async () => {}),
    },
  };
  global.chrome = chromeMock;
  global.importScripts = jest.fn();
  global._ampGetDeviceId = jest.fn(async () => 'device-1');
  global.track = jest.fn();
  global.ampIdentify = jest.fn();
  // eslint-disable-next-line no-new-func
  new Function(source)();
}

// The message listener answers asynchronously: it returns true and calls sendResponse later.
const message = (msg, sender = { tab: { id: 11, windowId: 21 } }) => new Promise(resolve => {
  const keepOpen = listeners.message(msg, sender, resolve);
  if (keepOpen !== true) resolve(undefined);
});

beforeEach(load);

describe('the side panel', () => {
  test('the toolbar icon opens it (it stays open when the user moves between tabs)', () => {
    chromeMock.sidePanel = { setPanelBehavior: jest.fn(async () => {}), open: jest.fn(async () => {}) };
    new Function(source)();
    expect(chromeMock.sidePanel.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
  });

  test('selected text is kept for it and it is opened in that window, instead of the toolbar popup', async () => {
    chromeMock.sidePanel = { setPanelBehavior: jest.fn(async () => {}), open: jest.fn(async () => {}) };
    const response = await message({ type: 'OPEN_POPUP', text: '你好世界' });
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ pendingText: '你好世界', pendingTabId: 11 });
    expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ windowId: 21 });
    expect(chromeMock.action.openPopup).not.toHaveBeenCalled();
    expect(response).toEqual({ opened: true });
  });

  test('the panel is asked to open before anything is awaited (Chrome only opens it inside the click)', async () => {
    const order = [];
    chromeMock.sidePanel = { setPanelBehavior: jest.fn(async () => {}), open: jest.fn(async () => { order.push('open'); }) };
    chromeMock.storage.local.set = jest.fn(async () => { order.push('store'); });
    await message({ type: 'OPEN_POPUP', text: '你好世界' });
    expect(order).toEqual(['open', 'store']);
  });

  test('if the side panel cannot be opened (no user gesture) there is no second window: the text waits and the icon is flagged', async () => {
    chromeMock.sidePanel = { setPanelBehavior: jest.fn(async () => {}), open: jest.fn(async () => { throw new Error('needs a user gesture'); }) };
    const response = await message({ type: 'OPEN_POPUP', text: '你好世界' });
    expect(chromeMock.action.openPopup).not.toHaveBeenCalled();
    expect(chromeMock.windows.create).not.toHaveBeenCalled();
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({ text: '1' });
    expect(response).toEqual({ opened: false });
  });
});

describe('the welcome page button', () => {
  const page = { url: 'https://pinyinconvert.com/welcome-page/chinese-to-pinyin?amp_device_id=x', frameId: 0, tab: { id: 41, windowId: 51 } };
  let store;
  beforeEach(() => {
    store = {};
    chromeMock.sidePanel = { setPanelBehavior: jest.fn(async () => {}), open: jest.fn(async () => {}) };
    chromeMock.storage.local.set = jest.fn(async o => { Object.assign(store, o); });
    chromeMock.storage.local.get = jest.fn(async k => ({ [k]: store[k] }));
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: true }));
  });

  test('"start" opens the panel with the sample text, in the window of the welcome tab', async () => {
    const response = await message({ type: 'WELCOME_REQUEST', action: 'start' }, page);
    expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ windowId: 51 });
    expect(store.pendingText).toBe('你好！我喜欢学习中文。');
    expect(store.pendingWelcome).toBe(true);
    expect(response).toEqual({ ok: true, state: 'running' });
  });

  test('"status" says the extension is there, whether it is pinned, and finishes when the panel reports the sample', async () => {
    await message({ type: 'WELCOME_REQUEST', action: 'start' }, page);
    expect((await message({ type: 'WELCOME_REQUEST', action: 'status' }, page))).toMatchObject({ ok: true, installed: true, state: 'running', pinned: true, version: '2.1.0' });
    await message({ type: 'WELCOME_DONE' }, { url: 'chrome-extension://test/popup-v2.html' });
    await flush();
    expect((await message({ type: 'WELCOME_REQUEST', action: 'status' }, page)).state).toBe('complete');
  });

  test('a panel that cannot open gives the page an error to show, not silence', async () => {
    chromeMock.sidePanel.open = jest.fn(async () => { throw new Error('needs a user gesture'); });
    const response = await message({ type: 'WELCOME_REQUEST', action: 'start' }, page);
    expect(response.ok).toBe(false);
    expect(response.error).toMatch(/toolbar/);
  });

  test('only the real welcome pages are answered (other sites, other paths, iframes)', async () => {
    for (const bad of [
      { ...page, url: 'https://evil.example/welcome-page/chinese-to-pinyin' },
      { ...page, url: 'https://pinyinconvert.com/other' },
      { ...page, frameId: 3 },
    ]) {
      expect((await message({ type: 'WELCOME_REQUEST', action: 'start' }, bad)).ok).toBe(false);
    }
    expect(chromeMock.sidePanel.open).not.toHaveBeenCalled();
  });
});

describe('the icon on the selection (OPEN_POPUP)', () => {
  test('keeps the text for the popup and opens the popup', async () => {
    const response = await message({ type: 'OPEN_POPUP', text: '你好世界' });
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ pendingText: '你好世界', pendingTabId: 11 });
    expect(chromeMock.action.openPopup).toHaveBeenCalledWith({ windowId: 21 });
    expect(response).toEqual({ opened: true });
    expect(chromeMock.action.setBadgeText).not.toHaveBeenCalled();
  });

  test('when Chrome refuses its toolbar popup, the same UI opens in a compact extension window', async () => {
    chromeMock.action.openPopup.mockRejectedValue(new Error('Failed to open popup: no focused window'));
    const response = await message({ type: 'OPEN_POPUP', text: '你好世界' });
    expect(response).toEqual({ opened: true });
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ pendingText: '你好世界', pendingTabId: 11 });
    expect(chromeMock.windows.create).toHaveBeenCalledWith(expect.objectContaining({
      url: 'chrome-extension://test/popup-v2.html', type: 'popup', focused: true,
    }));
    expect(chromeMock.action.setBadgeText).not.toHaveBeenCalled();
  });

  test('if both popup APIs fail, the text waits and the toolbar badge is used', async () => {
    chromeMock.action.openPopup.mockRejectedValue(new Error('refused'));
    chromeMock.windows.create.mockRejectedValue(new Error('refused'));
    expect(await message({ type: 'OPEN_POPUP', text: '你' })).toEqual({ opened: false });
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({ text: '1' });
  });

  test('a browser without action.openPopup uses the compact extension window', async () => {
    delete chromeMock.action.openPopup;
    expect(await message({ type: 'OPEN_POPUP', text: '你' })).toEqual({ opened: true });
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
  });

  test('storage failing does not leave the icon waiting for an answer', async () => {
    chromeMock.storage.local.set.mockRejectedValue(new Error('quota'));
    expect(await message({ type: 'OPEN_POPUP', text: '你' })).toEqual({ opened: false });
  });

  test('an empty selection is passed on as an empty text, not undefined', async () => {
    await message({ type: 'OPEN_POPUP' });
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ pendingText: '', pendingTabId: 11 });
  });
});

describe('the context menu', () => {
  test('"Show pinyin" opens the popup with the selected text and nothing in the page', async () => {
    listeners.menu({ menuItemId: 'pinyin-selection', selectionText: '你好' }, { id: 11, windowId: 21 });
    await flush(); await flush();
    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({ pendingText: '你好', pendingTabId: 11 });
    expect(chromeMock.action.openPopup).toHaveBeenCalledWith({ windowId: 21 });
    expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
  });

  test('refused native popup: same as the icon — opens the compact fallback', async () => {
    chromeMock.action.openPopup.mockRejectedValue(new Error('refused'));
    listeners.menu({ menuItemId: 'pinyin-selection', selectionText: '你好' }, { id: 11, windowId: 21 });
    await flush(); await flush(); await flush();
    expect(chromeMock.windows.create).toHaveBeenCalledTimes(1);
    expect(chromeMock.action.setBadgeText).not.toHaveBeenCalled();
    expect(chromeMock.tabs.sendMessage).not.toHaveBeenCalled();
  });

  test('other menu items and empty selections do nothing', async () => {
    listeners.menu({ menuItemId: 'something-else', selectionText: '你好' }, { id: 11 });
    listeners.menu({ menuItemId: 'pinyin-selection', selectionText: '' }, { id: 11 });
    await flush();
    expect(chromeMock.action.openPopup).not.toHaveBeenCalled();
  });
});

describe('the new welcome page (pinyinconvert.com/welcome/)', () => {
  let store;
  beforeEach(() => {
    store = {};
    chromeMock.sidePanel = { setPanelBehavior: jest.fn(async () => {}), open: jest.fn(async () => {}) };
    chromeMock.storage.local.set = jest.fn(async o => { Object.assign(store, o); });
    chromeMock.storage.local.get = jest.fn(async k => ({ [k]: store[k] }));
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: false }));
  });
  const view = path => ({ url: 'https://pinyinconvert.com' + path, frameId: 0, tab: { id: 41, windowId: 51 } });

  test.each(['/welcome/', '/welcome', '/welcome/?amp_device_id=x&pinned=1', '/welcome/?pinned=0#usage'])('its button works from %s', async path => {
    const response = await message({ type: 'WELCOME_REQUEST', action: 'start' }, view(path));
    expect(response).toEqual({ ok: true, state: 'running' });
    expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ windowId: 51 });
  });
  test('the older welcome pages that installed copies still open are answered too', async () => {
    expect((await message({ type: 'WELCOME_REQUEST', action: 'start' }, view('/welcome-page/chinese-to-pinyin'))).ok).toBe(true);
  });
  test('other paths and other sites are not', async () => {
    for (const bad of [view('/welcome-extra'), view('/welcomes/'), { ...view('/welcome/'), url: 'https://evil.example/welcome/' }]) expect((await message({ type: 'WELCOME_REQUEST', action: 'start' }, bad)).ok).toBe(false);
  });
  test('its status tells whether the icon is pinned, which decides the view the page shows', async () => {
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: true }));
    expect(await message({ type: 'WELCOME_REQUEST', action: 'status' }, view('/welcome/'))).toMatchObject({ ok: true, installed: true, pinned: true });
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: false }));
    expect((await message({ type: 'WELCOME_REQUEST', action: 'status' }, view('/welcome/'))).pinned).toBe(false);
  });
  test('the content script that talks to the page is declared for /welcome/ and the older pages', () => {
    const manifest = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'extension', 'manifest.json'), 'utf8'));
    const bridge = manifest.content_scripts.find(c => c.js.includes('welcome-bridge.js'));
    expect(bridge.matches).toEqual(expect.arrayContaining(['https://pinyinconvert.com/welcome', 'https://pinyinconvert.com/welcome/*', 'https://pinyinconvert.com/welcome-page/*']));
  });
});

describe('the language of the welcome page and of the extension are one', () => {
  let stored;
  beforeEach(() => {
    stored = 'de';
    self.CTPI18n = { t: key => key, langs: [{ code: 'en' }, { code: 'de' }, { code: 'ko' }], load: jest.fn(async () => stored) };
    chromeMock.storage.sync.set = jest.fn(async o => { if (o.uiLang) stored = o.uiLang; });
    chromeMock.storage.local.get = jest.fn(async k => ({ [k]: undefined }));
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: true }));
  });
  afterEach(() => { delete self.CTPI18n; });
  const view = path => ({ url: 'https://pinyinconvert.com' + path, frameId: 0, tab: { id: 41, windowId: 51 } });

  test('the status tells the language of the extension', async () => {
    expect(await message({ type: 'WELCOME_REQUEST', action: 'status' }, view('/welcome/'))).toMatchObject({ ok: true, lang: 'de' });
  });
  test('the language chosen on the page is saved as the language of the extension', async () => {
    expect(await message({ type: 'WELCOME_REQUEST', action: 'language', lang: 'ko' }, view('/welcome/'))).toEqual({ ok: true, lang: 'ko' });
    expect(chromeMock.storage.sync.set).toHaveBeenCalledWith({ uiLang: 'ko' });
    expect((await message({ type: 'WELCOME_REQUEST', action: 'status' }, view('/welcome/'))).lang).toBe('ko');
  });
  test.each(['xx', '', 5, null, undefined, { code: 'ko' }, 'ko\'; drop'])('a language it does not have (%p) is refused and nothing is saved', async lang => {
    expect((await message({ type: 'WELCOME_REQUEST', action: 'language', lang }, view('/welcome/'))).ok).toBe(false);
    expect(chromeMock.storage.sync.set).not.toHaveBeenCalled();
  });
  test('other sites and other pages cannot change it', async () => {
    for (const bad of [view('/other/'), { ...view('/welcome/'), url: 'https://evil.example/welcome/' }, { ...view('/welcome/'), frameId: 3 }]) {
      expect((await message({ type: 'WELCOME_REQUEST', action: 'language', lang: 'ko' }, bad)).ok).toBe(false);
    }
    expect(chromeMock.storage.sync.set).not.toHaveBeenCalled();
  });
  describe('after an install', () => {
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => { jest.useRealTimers(); });
    test('the page opens in the language of the extension (?lang=)', async () => {
      listeners.installed({ reason: 'install' });
      for (let i = 0; i < 6; i++) await Promise.resolve();
      jest.advanceTimersByTime(1000);
      for (let i = 0; i < 20; i++) await Promise.resolve();
      const url = new URL(chromeMock.tabs.create.mock.calls.find(c => /pinyinconvert/.test(c[0].url))[0].url);
      expect(url.searchParams.get('lang')).toBe('de');
    });
  });
});

describe('after an install the welcome page opens with the pin state', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); jest.advanceTimersByTime(1000); for (let i = 0; i < 12; i++) await Promise.resolve(); };
  const opened = () => new URL(chromeMock.tabs.create.mock.calls.find(c => /pinyinconvert/.test(c[0].url))[0].url);

  test('pinned: /welcome/?amp_device_id=…&pinned=1', async () => {
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: true }));
    listeners.installed({ reason: 'install' }); await settle();
    const url = opened();
    expect(url.origin + url.pathname).toBe('https://pinyinconvert.com/welcome/');
    expect(url.searchParams.get('pinned')).toBe('1');
    expect(url.searchParams.get('amp_device_id')).toBe('device-1');
  });
  test('not pinned: pinned=0', async () => {
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: false }));
    listeners.installed({ reason: 'install' }); await settle();
    expect(opened().searchParams.get('pinned')).toBe('0');
  });
  test('a browser that cannot say: no pinned in the address, the page shows the pin guide', async () => {
    delete chromeMock.action.getUserSettings;
    listeners.installed({ reason: 'install' }); await settle();
    expect(opened().searchParams.has('pinned')).toBe(false);
  });
  test('a failing question is no reason for no welcome page', async () => {
    chromeMock.action.getUserSettings = jest.fn(async () => { throw new Error('nope'); });
    listeners.installed({ reason: 'install' }); await settle();
    expect(opened().searchParams.has('pinned')).toBe(false);
  });
  test('it waits a second first: Chrome may pin the icon just after the install', async () => {
    chromeMock.action.getUserSettings = jest.fn(async () => ({ isOnToolbar: true }));
    listeners.installed({ reason: 'install' });
    for (let i = 0; i < 6; i++) await Promise.resolve();
    jest.advanceTimersByTime(900);
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(chromeMock.action.getUserSettings).not.toHaveBeenCalled();
    jest.advanceTimersByTime(100);
    for (let i = 0; i < 12; i++) await Promise.resolve();
    expect(chromeMock.action.getUserSettings).toHaveBeenCalledTimes(1);
  });
  test('an update does not open it', async () => {
    listeners.installed({ reason: 'update', previousVersion: '2.0.0' }); await settle();
    expect(chromeMock.tabs.create.mock.calls.some(c => /pinyinconvert/.test(c[0].url))).toBe(false);
  });
});

describe('after the extension is installed, reloaded or updated', () => {
  test('new installs receive readable page and video subtitle pinyin defaults', () => {
    listeners.installed({ reason: 'install' });
    expect(chromeMock.storage.sync.set).toHaveBeenCalledWith(expect.objectContaining({
      pagePinyinSize: 14,
      videoPinyinSize: 18,
    }));
  });

  test('the complete content stack replaces stale copies in every open page', async () => {
    listeners.installed({ reason: 'update', previousVersion: '2.0.0' });
    expect(chromeMock.tabs.query).toHaveBeenCalledWith({ url: ['http://*/*', 'https://*/*'] }, expect.any(Function));
    await flush(); await flush();
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledTimes(4);
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledWith(expect.objectContaining({ target: { tabId: 11, allFrames: true }, func: expect.any(Function) }));
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledWith({ target: { tabId: 11, allFrames: true }, files: expect.arrayContaining(['content.js', 'selection-icon.js']) });
  });

  test('...also on a fresh install, so already-open tabs need no refresh', async () => {
    listeners.installed({ reason: 'install' });
    await flush(); await flush();
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledTimes(4);
    expect(chromeMock.storage.local.remove).toHaveBeenCalledWith(['pendingPanelText', 'ctpPanelPos', 'ctpPanelVisible']);
  });

  test('a page that cannot be scripted is skipped without an error', async () => {
    chromeMock.scripting.executeScript.mockRejectedValue(new Error('Cannot access a chrome:// URL'));
    expect(() => listeners.installed({ reason: 'update' })).not.toThrow();
    await flush();
  });

  test('a browser update (neither install nor extension update) injects nothing', () => {
    listeners.installed({ reason: 'chrome_update' });
    expect(chromeMock.scripting.executeScript).not.toHaveBeenCalled();
  });

  test('no message of any kind is ever sent to open an in-page panel', () => {
    expect(source).not.toMatch(/OPEN_PANEL/);
    expect(source).not.toMatch(/panel-v2/);
  });
});

describe('analytics relay keeps working', () => {
  test('AMP_TRACK and AMP_IDENTIFY are forwarded', async () => {
    listeners.message({ type: 'AMP_TRACK', event: 'selection_icon_shown', props: { length: 2 } }, {}, () => {});
    await flush();
    expect(global.track).toHaveBeenCalledWith('selection_icon_shown', { length: 2 });
    listeners.message({ type: 'AMP_IDENTIFY', props: { a: 1 } }, {}, () => {});
    expect(global.ampIdentify).toHaveBeenCalledWith({ a: 1 });
  });
});
