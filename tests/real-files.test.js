/**
 * Unlike the other suites (which replicate logic inline), these exercise the REAL extension
 * files: the sentence regex is read out of popup-v2.js / content.js, and content.js itself is
 * loaded into jsdom and driven through its message handler.
 */
const fs = require('fs');
const path = require('path');

const read = file => fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8');
const regexLiteral = src => src.match(/const SENTENCE_RE\s*=\s*(\/.+\/g);/)[1];
const compile = literal => new Function(`return ${literal}`)();

describe('SENTENCE_RE (popup-v2.js and content.js)', () => {
  const popupLiteral = regexLiteral(read('popup-v2.js'));
  const contentLiteral = regexLiteral(read('content.js'));
  const split = text => text.match(compile(popupLiteral)) || [];

  test('both files use the identical regex', () => {
    expect(contentLiteral).toBe(popupLiteral);
  });

  // The popup rebuilds its editor from its own text on every render, so any character the
  // splitter drops or trims is deleted from what the user typed.
  test.each([
    '！你好。\n再见',
    '你好。 世界',
    '你好。\n\n再见。\n',
    '？？？',
    '。',
    '  前导空格。',
    'a\n\n\nb 你好',
    '增长了3.5%。明天更好',
    '他说：“你好。”我笑了。',
    'Visit www.example.com。然后离开',
    '',
  ])('segments concatenate back to the exact input: %j', text => {
    expect(split(text).join('')).toBe(text);
  });

  test('a period glued to a digit or letter does not end the sentence', () => {
    expect(split('增长了3.5%。明天更好')).toEqual(['增长了3.5%。', '明天更好']);
    expect(split('访问www.example.com。好')).toEqual(['访问www.example.com。', '好']);
  });

  test('closing quotes stay with their sentence', () => {
    expect(split('他说：“你好。”我笑了。')).toEqual(['他说：“你好。”', '我笑了。']);
  });

  test('terminator-only input is kept, not swallowed', () => {
    expect(split('？？？')).toEqual(['？？？']);
  });
});

describe('content.js page annotation (real file in jsdom)', () => {
  const ORIGINAL = '<p id="a">你好。你好中文！</p><p id="b">plain English</p><div id="clip">你好</div>';
  const SENTENCE = '[data-pinyin-ext="sentence"]';
  const GLOSS = '[data-pinyin-ext="gloss-en"]';
  let listener;
  const send = msg => new Promise(resolve => listener(msg, {}, resolve));
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const stripAnnotations = () => {
    const copy = document.body.cloneNode(true);
    copy.querySelectorAll(`rt,${GLOSS}`).forEach(node => node.remove());
    return copy.textContent;
  };

  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = ORIGINAL;
    global.CTPTranslator = { translate: jest.fn(async text => ({ text: `EN(${text})`, method: 'stub' })) };
    delete window.__ctpContentLoaded;
    chrome.runtime.onMessage.addListener.mockClear();
    jest.isolateModules(() => require('../extension/content.js'));
    listener = chrome.runtime.onMessage.addListener.mock.calls[0][0];
  });
  afterEach(async () => {
    await send({ type: 'REMOVE_ANNOTATIONS' });
    jest.restoreAllMocks();
  });

  test('default (translation off): flat ruby only, fully reversible', async () => {
    await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
    expect(document.querySelectorAll('ruby[data-pinyin-ext]')).toHaveLength(8);
    expect(document.querySelectorAll(SENTENCE)).toHaveLength(0);
    expect(document.querySelectorAll(GLOSS)).toHaveLength(0);
    expect(CTPTranslator.translate).not.toHaveBeenCalled();
    await send({ type: 'REMOVE_ANNOTATIONS' });
    expect(document.body.innerHTML).toBe(ORIGINAL);
  });

  test('page-wide translation cannot be enabled', async () => {
    await send({ type: 'SET_TRANSLATE_ENABLED', enabled: true });
    await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
    await settle();
    expect(document.querySelectorAll(SENTENCE)).toHaveLength(0);
    expect(document.querySelectorAll(GLOSS)).toHaveLength(0);
    expect(CTPTranslator.translate).not.toHaveBeenCalled();
    expect(document.querySelectorAll('ruby[data-pinyin-ext]')).toHaveLength(8);
    await send({ type: 'REMOVE_ANNOTATIONS' });
    expect(document.body.innerHTML).toBe(ORIGINAL);
  });

  test('turning off video auto-annotation restores only video subtitles', async () => {
    document.body.innerHTML = '<div class="ytp-caption-window-container">你好</div><p>页面文字</p>';
    await send({ type: 'ANNOTATE_VIDEO_SUBTITLES', format: 'symbol' });
    const subtitle = document.querySelector('.ytp-caption-window-container');
    expect(subtitle.querySelector('[data-pinyin-ext="wrapper"]').dataset.ctpAnnotationSource).toBe('video');
    await send({ type: 'REMOVE_VIDEO_ANNOTATIONS' });
    expect(subtitle.textContent).toBe('你好');
    expect(subtitle.querySelector('[data-pinyin-ext="wrapper"]')).toBeNull();
    expect(document.querySelector('p').textContent).toBe('页面文字');
  });

  test('page and video pinyin have larger independent defaults and can be resized separately', async () => {
    document.body.innerHTML = '<div class="ytp-caption-window-container">你好</div><p id="page-copy">页面文字</p>';
    await send({ type: 'ANNOTATE_VIDEO_SUBTITLES', format: 'symbol' });
    await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
    const subtitleRt = document.querySelector('.ytp-caption-window-container rt');
    const pageRt = document.querySelector('#page-copy rt');
    expect(subtitleRt.style.fontSize).toBe('18px');
    expect(pageRt.style.fontSize).toBe('14px');

    await send({ type: 'SET_PAGE_PINYIN_SIZE', size: 20 });
    expect(pageRt.style.fontSize).toBe('20px');
    expect(subtitleRt.style.fontSize).toBe('18px');

    await send({ type: 'SET_VIDEO_PINYIN_SIZE', size: 26 });
    expect(subtitleRt.style.fontSize).toBe('26px');
    expect(pageRt.style.fontSize).toBe('20px');
  });

  describe('what the popup is told about the page (GET_STATE) and how it is put back (REMOVE_ANNOTATIONS)', () => {
    const state = async () => (await send({ type: 'GET_STATE' })).annotated;
    // A second copy of the script in the same page — a leftover from before an extension reload, an
    // older version, another install: it has not annotated anything itself.
    const anotherCopy = () => {
      delete window.__ctpContentLoaded;
      chrome.runtime.onMessage.addListener.mockClear();
      jest.isolateModules(() => require('../extension/content.js'));
      const other = chrome.runtime.onMessage.addListener.mock.calls[0][0];
      return msg => new Promise(resolve => other(msg, {}, resolve));
    };

    test('pinyin on the page or not', async () => {
      expect(await state()).toBe(false);
      await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
      expect(await state()).toBe(true);
      await send({ type: 'REMOVE_ANNOTATIONS' });
      expect(await state()).toBe(false);
    });

    test('a page with no Chinese text is not "annotated" even though annotating it was asked for', async () => {
      document.body.innerHTML = '<p>plain English</p>';
      const response = await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
      expect(response.count).toBe(0);
      expect(await state()).toBe(false);
    });

    test('pinyin that another copy of the script put there counts, and can be taken off', async () => {
      await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
      const other = anotherCopy();
      expect((await other({ type: 'GET_STATE' })).annotated).toBe(true);
      await other({ type: 'REMOVE_ANNOTATIONS' });
      expect(document.body.innerHTML).toBe(ORIGINAL);
      expect((await other({ type: 'GET_STATE' })).annotated).toBe(false);
    });

    test('pinyin inside a shadow root is found, counted and taken off as well', async () => {
      document.body.innerHTML = '';
      const host = document.createElement('div');
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<p>影子里的中文</p>';
      document.body.append(host);
      const response = await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
      expect(shadow.querySelectorAll('ruby[data-pinyin-ext]')).toHaveLength(6);
      expect(response.count).toBe(6);
      expect(await state()).toBe(true);
      await send({ type: 'REMOVE_ANNOTATIONS' });
      expect(shadow.innerHTML).toBe('<p>影子里的中文</p>');
      expect(await state()).toBe(false);
    });

    test('video subtitles are not the page: they do not make it "annotated", and taking the page off leaves them', async () => {
      document.body.innerHTML = '<div class="ytp-caption-window-container">你好</div><p>页面文字</p>';
      await send({ type: 'ANNOTATE_VIDEO_SUBTITLES', format: 'symbol' });
      expect(await state()).toBe(false);
      await send({ type: 'ANNOTATE_PAGE', format: 'symbol' });
      expect(await state()).toBe(true);
      await send({ type: 'REMOVE_ANNOTATIONS' });
      expect(document.querySelector('p').textContent).toBe('页面文字');
      expect(document.querySelector('p [data-pinyin-ext]')).toBeNull();
      expect(document.querySelector('.ytp-caption-window-container [data-pinyin-ext="wrapper"]')).not.toBeNull();
      expect(await state()).toBe(false);
      await send({ type: 'REMOVE_VIDEO_ANNOTATIONS' });
      expect(document.querySelector('.ytp-caption-window-container [data-pinyin-ext]')).toBeNull();
    });
  });
});

describe('popup layout (popup-v2.css)', () => {
  const css = read('popup-v2.css');
  // Every declaration block of a selector, joined (a later rule may refine an earlier one).
  const rule = selector => [...css.matchAll(new RegExp(`(?:^|[}\\s])${selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')}\\{([^}]*)\\}`, 'gm'))].map(m => m[1]).join(';');

  test("the popup is no taller than Chrome's own 600px maximum, or its bottom controls are cut off", () => {
    const declared = css.match(/html,body\{[^}]*height:(\d+)px/)[1];
    expect(Number(declared)).toBeLessThanOrEqual(600);
    expect(Number(declared)).toBeGreaterThanOrEqual(600); // ...and uses all of it
  });

  test('only the text field stretches: it takes the height that is left, everything else keeps its size', () => {
    expect(rule('main')).toMatch(/display:flex/);
    expect(rule('main')).toMatch(/flex-direction:column/);
    expect(rule('main>*')).toMatch(/flex:none/);
    expect(rule('main>.source-wrap')).toMatch(/flex:1 1 auto/);
    expect(rule('.source-wrap>.interlinear')).toMatch(/flex:1 1 auto/);
    expect(rule('.source-wrap>.interlinear')).toMatch(/max-height:none/);
  });

  test('the five converter tools sit on one row, which is what leaves the text field room', () => {
    expect(rule('.tools')).toMatch(/repeat\(5,1fr\)/);
  });

  test('pinyin over neighbouring characters does not touch', () => {
    expect(rule('.gloss-zh rt')).toMatch(/padding:0 2px/);
  });
});

describe('every script the extension injects exists (a stale name would silently break injection)', () => {
  const exists = file => fs.existsSync(path.join(__dirname, '..', 'extension', file));
  const listed = src => [...src.matchAll(/files:\s*\[([^\]]*)\]/g)].flatMap(m => m[1].match(/'[^']+'/g).map(name => name.slice(1, -1)));
  const namedList = (src, name) => {
    const match = src.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`));
    return match ? (match[1].match(/'[^']+'/g) || []).map(value => value.slice(1, -1)) : [];
  };
  const manifest = JSON.parse(read('manifest.json'));

  test('manifest content scripts', () => {
    const files = manifest.content_scripts.flatMap(script => script.js);
    expect(files.length).toBeGreaterThanOrEqual(3);
    expect(files.filter(file => !exists(file))).toEqual([]);
  });

  test('injection on install/update (background.js) and recovery (popup-v2.js)', () => {
    const background = namedList(read('background.js'), 'CONTENT_FILES');
    const popup = listed(read('popup-v2.js'));
    expect(background).toEqual(manifest.content_scripts[0].js);
    expect(popup.length).toBeGreaterThanOrEqual(3);
    expect([...background, ...popup].filter(file => !exists(file))).toEqual([]);
  });

  test('recovery injects exactly what the manifest injects, in the same order', () => {
    expect(listed(read('popup-v2.js'))).toEqual(manifest.content_scripts[0].js);
  });

  test('there is no in-page panel any more: no script, no message, no reference', () => {
    expect(exists('panel-v2.js')).toBe(false);
    for (const file of ['manifest.json', 'background.js', 'popup-v2.js', 'selection-icon.js']) {
      expect(read(file)).not.toMatch(/panel-v2|OPEN_PANEL|ctp2-panel/);
    }
  });
});
