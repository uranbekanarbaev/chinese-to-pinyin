const fs = require('fs');
const path = require('path');

describe('v2 local translator', () => {
  const code = fs.readFileSync(path.join(__dirname, '../extension/lib/translator-v2.js'), 'utf8');
  beforeEach(() => {
    delete self.CTPTranslator;
    global.Translator.availability.mockReset().mockResolvedValue('available');
    global.Translator.create.mockReset().mockResolvedValue({ translate: jest.fn().mockResolvedValue('Hello world') });
    eval(code); // eslint-disable-line no-eval
  });
  test('exposes a translation service', () => expect(typeof self.CTPTranslator.translate).toBe('function'));
  test('uses the browser sentence translator', async () => expect(await self.CTPTranslator.translate('你好世界')).toEqual({ text:'Hello world', method:'browser_model' }));
  test('reuses one translator session', async () => { await self.CTPTranslator.translate('你好'); await self.CTPTranslator.translate('世界'); expect(global.Translator.create).toHaveBeenCalledTimes(1); });
  test('uses an exact dictionary meaning when API is missing', async () => { delete global.Translator; delete self.CTPTranslator; eval(code); expect(await self.CTPTranslator.translate('你好')).toEqual({ text:'hello; hi', method:'dictionary' }); });
  test('loads the local dictionary only when the browser translator is unavailable', async () => {
    const savedDictionary=global.CDICT;
    const append=document.head.appendChild.bind(document.head);
    const requested=[];
    document.head.appendChild=node=>{
      if(node.tagName==='SCRIPT'&&/lib\/dict\.js$/.test(node.src)){
        requested.push(node.src);global.CDICT={'你好':'loaded lazily'};setTimeout(()=>node.onload(),0);return node;
      }
      return append(node);
    };
    delete global.Translator;delete global.CDICT;delete self.CTPTranslator;eval(code);
    try{
      expect(requested).toHaveLength(0);
      await expect(self.CTPTranslator.translate('你好')).resolves.toEqual({text:'loaded lazily',method:'dictionary'});
      expect(requested).toHaveLength(1);
    }finally{document.head.appendChild=append;global.CDICT=savedDictionary;}
  });
  test('does not present word-by-word gloss as sentence translation', async () => { delete global.Translator; delete self.CTPTranslator; eval(code); expect(await self.CTPTranslator.translate('你好世界')).toEqual({ text:null, method:'unavailable' }); });
  afterEach(() => { global.Translator = { availability:jest.fn(), create:jest.fn() }; });
});

describe('selection icon opens the popup without adding results to the page', () => {
  const code = fs.readFileSync(path.join(__dirname, '../extension/selection-icon.js'), 'utf8');
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const run = () => eval(code); // eslint-disable-line no-eval
  const root = () => document.getElementById('ctp-v2-root');
  const icon = () => document.querySelector('.ctp2-select');
  const hint = () => document.querySelector('.ctp2-hint');
  const visible = el => !!el && !el.classList.contains('ctp2-hidden');
  // Selecting text: what getSelection() returns, then the mouse-up that follows it.
  const select = async (text, html) => {
    if (html) document.getElementById('sample').innerHTML = html;
    const range = { getBoundingClientRect: () => ({ right: 10, bottom: 10 }), cloneContents: () => { const d = document.createElement('div'); d.innerHTML = html || text; return d; } };
    jest.spyOn(window, 'getSelection').mockReturnValue({ toString: () => text, rangeCount: 1, getRangeAt: () => range });
    document.getElementById('sample').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await wait(5);
  };

  beforeEach(() => {
    jest.restoreAllMocks();
    // A real extension update dispatches this event before replacing its in-page helper.
    // Do the same between jsdom examples so a queued selection callback from the prior example
    // cannot translate with this example's mock.
    document.getElementById('ctp-v2-root')?.dispatchEvent(new Event('ctp-replaced'));
    document.documentElement.innerHTML = '<head></head><body><p id="sample">你好世界</p></body>';
    chrome.runtime.id = 'test-extension-id';
    chrome.runtime.sendMessage = jest.fn((message, callback) => callback && callback({ opened: true }));
    chrome.storage.sync.get = jest.fn((keys, callback) => { if (callback) callback({}); return Promise.resolve({}); });
    chrome.storage.onChanged = { addListener: jest.fn(), removeListener: jest.fn() };
    global.CTPTranslator = { translate: jest.fn(async text => ({ text: `English: ${text}`, method: 'test' })) };
  });

  test('parses, and adds exactly one hidden icon — no panel, no text field, no launcher', () => {
    expect(run).not.toThrow();
    run();
    expect(document.querySelectorAll('#ctp-v2-root')).toHaveLength(1);
    expect(visible(icon())).toBe(false);
    expect(document.querySelector('.ctp2-panel, textarea, [data-action]')).toBeNull();
  });

  test('the icon is 29px square', () => {
    run();
    expect(document.querySelector('#ctp-v2-root style').textContent).toContain('width:29px;height:29px');
  });

  test('the selection icon preference is read from storage', () => {
    run();
    expect(chrome.storage.sync.get).toHaveBeenCalledWith(['selectionIcon'], expect.any(Function));
  });

  test('selecting Chinese text shows the icon beside it; clicking it asks for the toolbar popup with that text', async () => {
    run();
    await select('你好');
    expect(visible(icon())).toBe(true);
    icon().click();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'OPEN_POPUP', text: '你好' }, expect.any(Function));
    expect(visible(icon())).toBe(false);
    expect(visible(hint())).toBe(false);
    expect(document.querySelector('.ctp2-panel')).toBeNull();
    await wait(5);
    expect(document.querySelector('.ctp2-translation')).toBeNull();
    expect(CTPTranslator.translate).not.toHaveBeenCalled();
  });

  test('never translates a selection immediately when the icon is off', async () => {
    chrome.storage.sync.get = jest.fn((keys, callback) => callback({ selectionIcon: false, selectionAutoTranslate: true, translationDefault: true }));
    run();
    await wait(1);
    await select('你好');
    await wait(5);
    expect(visible(icon())).toBe(false);
    expect(document.querySelector('.ctp2-translation')).toBeNull();
    expect(CTPTranslator.translate).not.toHaveBeenCalled();
    expect(chrome.runtime.sendMessage.mock.calls.some(([message]) => message.type === 'OPEN_POPUP')).toBe(false);
  });

  test('the popup English preference never creates an English bubble on the page', async () => {
    chrome.storage.sync.get = jest.fn((keys, callback) => callback({ translationDefault: false }));
    run();
    await wait(1);
    await select('你好');
    icon().click();
    await wait(5);
    expect(visible(icon())).toBe(false);
    expect(document.querySelector('.ctp2-translation')).toBeNull();
    expect(CTPTranslator.translate).not.toHaveBeenCalled();
  });

  test('a selection with no Chinese shows nothing', async () => {
    run();
    await select('hello');
    expect(visible(icon())).toBe(false);
  });

  test('pronunciation (ruby) inside an annotated selection is not part of the text sent on', async () => {
    run();
    await select('你nǐ好hǎo', '<ruby>你<rt>nǐ</rt></ruby><ruby>好<rt>hǎo</rt></ruby>');
    icon().click();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'OPEN_POPUP', text: '你好' }, expect.any(Function));
  });

  test('the icon can be turned off in Settings — from the start and while a page is open', async () => {
    chrome.storage.sync.get = jest.fn((keys, callback) => callback({ selectionIcon: false }));
    run();
    await select('你好');
    expect(visible(icon())).toBe(false);
    document.documentElement.innerHTML = '<head></head><body><p id="sample">你好</p></body>';
    chrome.storage.sync.get = jest.fn((keys, callback) => callback({}));
    run();
    await select('你好');
    expect(visible(icon())).toBe(true);
    const onSettings = chrome.storage.onChanged.addListener.mock.calls.pop()[0];
    onSettings({ selectionIcon: { newValue: false } }, 'sync');
    expect(visible(icon())).toBe(false);
    await select('你好');
    expect(visible(icon())).toBe(false);
  });

  test('when Chrome cannot open the popup, a hint says where to click — and still no panel appears', async () => {
    chrome.runtime.sendMessage = jest.fn((message, callback) => callback({ opened: false }));
    run();
    await select('你好');
    icon().click();
    expect(visible(hint())).toBe(true);
    expect(hint().textContent).toMatch(/extension icon in the toolbar/);
    expect(document.querySelector('.ctp2-panel, textarea')).toBeNull();
    await select('你好');                       // selecting again dismisses the hint
    expect(visible(hint())).toBe(false);
  });

  test('a message that cannot be delivered is treated the same way', async () => {
    chrome.runtime.sendMessage = jest.fn((message, callback) => callback(undefined));
    run();
    await select('你好');
    icon().click();
    expect(visible(hint())).toBe(true);
  });

  describe('a copy left in a tab by an older version of the extension', () => {
    test('is replaced, not kept: the old in-page panel and its icon disappear', () => {
      document.body.insertAdjacentHTML('beforeend', '<div id="ctp-v2-root"><section class="ctp2-panel">old panel<textarea></textarea></section><button class="ctp2-select">拼</button></div><div id="ctp-panel-root">v1 panel</div>');
      run();
      expect(document.querySelectorAll('#ctp-v2-root')).toHaveLength(1);
      expect(document.querySelector('.ctp2-panel')).toBeNull();
      expect(document.querySelector('textarea')).toBeNull();
      expect(document.getElementById('ctp-panel-root')).toBeNull();
      expect(document.querySelectorAll('.ctp2-select')).toHaveLength(1);
    });

    test('running the script again (a reload, an update) leaves one root, and the previous copy stops listening', async () => {
      run();
      const first = root();
      const stopped = jest.fn();
      first.addEventListener('ctp-replaced', stopped);
      run();
      expect(stopped).toHaveBeenCalledTimes(1);
      expect(root()).not.toBe(first);
      expect(document.querySelectorAll('#ctp-v2-root')).toHaveLength(1);
      await select('你好');
      expect(document.querySelectorAll('.ctp2-select:not(.ctp2-hidden)')).toHaveLength(1);
      expect(chrome.storage.onChanged.removeListener).toHaveBeenCalled();
    });
  });

  describe('a copy whose extension was reloaded (Extension context invalidated)', () => {
    test('removes itself quietly on the next mouse-up instead of throwing on the page', async () => {
      run();
      chrome.runtime.id = undefined;                 // what a cut-off content script sees
      chrome.runtime.sendMessage = jest.fn(() => { throw new Error('Extension context invalidated.'); });
      const errors = [];
      window.addEventListener('error', e => errors.push(e.message));
      await select('你好');
      expect(root()).toBeNull();
      expect(errors).toEqual([]);
    });

    test('a click that lands after the extension went away does not throw either', async () => {
      run();
      await select('你好');
      chrome.runtime.id = undefined;
      chrome.runtime.sendMessage = jest.fn(() => { throw new Error('Extension context invalidated.'); });
      expect(() => icon().click()).not.toThrow();
      expect(root()).toBeNull();
    });

    test('a script started in a cut-off tab adds nothing', () => {
      chrome.storage.sync.get = jest.fn(() => { throw new Error('Extension context invalidated.'); });
      expect(run).not.toThrow();
      expect(root()).toBeNull();
    });
  });
});
