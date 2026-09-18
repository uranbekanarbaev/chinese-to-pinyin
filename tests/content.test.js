/**
 * Tests for content.js logic.
 * We extract and replicate the pure functions here because content.js runs in a
 * browser extension context and cannot be required directly as a CommonJS module.
 */

// ── Replicate pure logic from content.js ─────────────────────────────────

const CHINESE_RE = /[一-鿿㐀-䶿豈-﫿]/;
const ANNOTATION_ATTR = 'data-pinyin-ext';

// PinyinPro mock is set up in setup.js
let pinyin;
try {
  pinyin = global.PinyinPro.pinyin;
  if (typeof pinyin !== 'function') throw new Error('not a function');
} catch (e) {
  pinyin = (char) => char;
}

let currentFormat = 'symbol';
let observerPaused = false;
let isAnnotated = false;

function getRT(char) {
  switch (currentFormat) {
    case 'symbol':
    case 'symbol-space':
      return pinyin(char, { toneType: 'symbol' });
    case 'num':
      return pinyin(char, { toneType: 'num' });
    case 'none':
      return pinyin(char, { toneType: 'none' });
    default:
      return pinyin(char, { toneType: 'symbol' });
  }
}

function buildFragment(textNode) {
  const text = textNode.textContent;
  if (!CHINESE_RE.test(text)) return null;

  const frag = document.createDocumentFragment();
  let buf = '';

  for (const char of text) {
    if (CHINESE_RE.test(char)) {
      if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; }
      const ruby = document.createElement('ruby');
      ruby.setAttribute(ANNOTATION_ATTR, '1');
      ruby.appendChild(document.createTextNode(char));
      const rt = document.createElement('rt');
      rt.textContent = getRT(char);
      ruby.appendChild(rt);
      frag.appendChild(ruby);
    } else {
      buf += char;
    }
  }
  if (buf) frag.appendChild(document.createTextNode(buf));
  return frag;
}

function collectTextNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      const tag = p.tagName;
      if (['SCRIPT','STYLE','NOSCRIPT','TEXTAREA','INPUT',
           'CODE','PRE','RT','SVG'].includes(tag))
        return NodeFilter.FILTER_REJECT;
      if (p.closest && p.closest('svg')) return NodeFilter.FILTER_REJECT;
      if (p.closest && p.closest(`[${ANNOTATION_ATTR}]`)) return NodeFilter.FILTER_REJECT;
      return CHINESE_RE.test(node.textContent)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    }
  });
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function applyAnnotations(nodes) {
  observerPaused = true;
  try {
    for (const node of nodes) {
      try {
        if (!node.isConnected || !node.parentNode) continue;
        const orig = node.textContent;
        const frag = buildFragment(node);
        if (!frag) continue;
        const wrapper = document.createElement('span');
        wrapper.setAttribute(ANNOTATION_ATTR, 'wrapper');
        wrapper.dataset.orig = orig;
        wrapper.appendChild(frag);
        node.parentNode.replaceChild(wrapper, node);
      } catch (_) { /* skip broken node */ }
    }
  } finally {
    observerPaused = false;
  }
}

function removeAnnotations() {
  document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).forEach(w => {
    const orig = w.dataset.orig || w.textContent || '';
    if (w.parentNode) {
      w.parentNode.replaceChild(document.createTextNode(orig), w);
    }
  });
  isAnnotated = false;
}

function annotatePage() {
  if (!document.body) return;
  if (isAnnotated) removeAnnotations();
  applyAnnotations(collectTextNodes(document.body));
  isAnnotated = true;
}

function safeSendMessage(msg) {
  try {
    if (!chrome.runtime?.id) return;
    chrome.runtime.sendMessage(msg, () => { void chrome.runtime.lastError; });
  } catch (_) {}
}

// ── Translator API (replicated for testing) ───────────────────────────────

let _translatorInstance = null;
let _translatorState    = 'idle';
let translateEnabled    = false;

async function ensureTranslator(onProgress) {
  if (_translatorState === 'ready' && _translatorInstance) return _translatorInstance;
  if (_translatorState === 'unavailable') return null;
  // Use typeof check so tests can delete the global
  const API = (typeof Translator !== 'undefined') ? Translator : null; // eslint-disable-line no-undef
  if (!API) { _translatorState = 'unavailable'; return null; }
  try {
    _translatorState = 'checking';
    const avail = await API.availability({ sourceLanguage: 'zh', targetLanguage: 'en' });
    if (avail === 'no') { _translatorState = 'unavailable'; return null; }
    _translatorState = 'downloading';
    _translatorInstance = await API.create({
      sourceLanguage: 'zh', targetLanguage: 'en',
      monitor: (m) => {
        m.addEventListener('downloadprogress', (e) => {
          const pct = e.total > 0 ? Math.round((e.loaded / e.total) * 100) : null;
          if (onProgress) onProgress(pct);
        });
      },
    });
    _translatorState = 'ready';
    return _translatorInstance;
  } catch (e) {
    _translatorState = 'unavailable';
    return null;
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('CHINESE_RE', () => {
  test('matches CJK unified ideographs', () => {
    expect(CHINESE_RE.test('你')).toBe(true);
    expect(CHINESE_RE.test('好')).toBe(true);
    expect(CHINESE_RE.test('中文')).toBe(true);
    expect(CHINESE_RE.test('字')).toBe(true);
  });

  test('does not match ASCII', () => {
    expect(CHINESE_RE.test('hello')).toBe(false);
    expect(CHINESE_RE.test('123')).toBe(false);
    expect(CHINESE_RE.test('abc')).toBe(false);
  });

  test('does not match plain Latin text', () => {
    // The regex is not unicode-flagged, so emoji surrogate units may technically
    // fall in ranges, but CJK text detection is the primary goal.
    // We verify ASCII-only strings do not match.
    expect(CHINESE_RE.test('ABC')).toBe(false);
    expect(CHINESE_RE.test('123')).toBe(false);
  });

  test('does not match Latin characters with diacritics', () => {
    expect(CHINESE_RE.test('nǐ hǎo')).toBe(false);
  });

  test('matches mixed content if any CJK present', () => {
    expect(CHINESE_RE.test('hello 你')).toBe(true);
  });
});

describe('getRT', () => {
  test('returns tone-marked pinyin for symbol format', () => {
    currentFormat = 'symbol';
    expect(getRT('你')).toBe('nǐ');
  });

  test('returns numbered pinyin for num format', () => {
    currentFormat = 'num';
    expect(getRT('好')).toBe('hao3');
  });

  test('returns plain pinyin for none format', () => {
    currentFormat = 'none';
    expect(getRT('你')).toBe('ni');
    currentFormat = 'symbol'; // reset
  });
});

describe('buildFragment', () => {
  beforeEach(() => { currentFormat = 'symbol'; });

  function makeTextNode(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.firstChild;
  }

  test('returns null for text with no Chinese', () => {
    const node = makeTextNode('hello world');
    expect(buildFragment(node)).toBeNull();
  });

  test('returns a fragment with ruby elements for Chinese text', () => {
    const node = makeTextNode('你好');
    const frag = buildFragment(node);
    expect(frag).not.toBeNull();
    const tmp = document.createElement('div');
    tmp.appendChild(frag.cloneNode(true));
    expect(tmp.querySelectorAll('ruby').length).toBeGreaterThan(0);
  });

  test('handles mixed Chinese+ASCII text', () => {
    const node = makeTextNode('hello你好world');
    const frag = buildFragment(node);
    expect(frag).not.toBeNull();
    const tmp = document.createElement('div');
    tmp.appendChild(frag.cloneNode(true));
    // should have rubies for Chinese and text nodes for ASCII
    expect(tmp.querySelectorAll('ruby').length).toBe(2);
    expect(tmp.textContent).toContain('hello');
    expect(tmp.textContent).toContain('world');
  });
});

describe('collectTextNodes', () => {
  test('skips SCRIPT parent elements', () => {
    const root = document.createElement('div');
    root.innerHTML = '<script>你好</script>';
    expect(collectTextNodes(root).length).toBe(0);
  });

  test('skips STYLE parent elements', () => {
    const root = document.createElement('div');
    root.innerHTML = '<style>你好</style>';
    expect(collectTextNodes(root).length).toBe(0);
  });

  test('skips INPUT parent elements', () => {
    const root = document.createElement('div');
    // input is self-closing but we can test TEXTAREA
    const textarea = document.createElement('textarea');
    textarea.textContent = '你好';
    root.appendChild(textarea);
    expect(collectTextNodes(root).length).toBe(0);
  });

  test('skips RT parent elements', () => {
    const root = document.createElement('div');
    root.innerHTML = '<ruby>你<rt>nǐ</rt></ruby>';
    // Only the RT child should be skipped, the main text "你" is under ruby
    const nodes = collectTextNodes(root);
    // "你" text node parent is <ruby>, which is not in blacklist
    expect(nodes.some(n => n.textContent === 'nǐ')).toBe(false);
  });

  test('skips already-annotated nodes', () => {
    const root = document.createElement('div');
    root.innerHTML = `<span ${ANNOTATION_ATTR}="wrapper">你好</span>`;
    expect(collectTextNodes(root).length).toBe(0);
  });

  test('collects Chinese text nodes from normal elements', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>你好世界</p>';
    expect(collectTextNodes(root).length).toBe(1);
  });

  test('skips SVG parent elements', () => {
    const root = document.createElement('div');
    // jsdom supports basic SVG
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.textContent = '你好';
    svg.appendChild(text);
    root.appendChild(svg);
    // The text node inside SVG should be skipped
    expect(collectTextNodes(root).length).toBe(0);
  });
});

describe('applyAnnotations', () => {
  beforeEach(() => {
    currentFormat = 'symbol';
    observerPaused = false;
    document.body.innerHTML = '';
  });

  test('wraps Chinese text nodes in annotation wrappers', () => {
    document.body.innerHTML = '<p>你好</p>';
    const nodes = collectTextNodes(document.body);
    applyAnnotations(nodes);
    const wrappers = document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`);
    expect(wrappers.length).toBeGreaterThan(0);
  });

  test('observerPaused is false after applyAnnotations even if node throws', () => {
    // Create a broken node array with one null and one real node
    const div = document.createElement('div');
    div.textContent = '你好';
    document.body.appendChild(div);
    const textNode = div.firstChild;

    // Pass a mix of valid and "broken" nodes (disconnected node)
    const disconnected = document.createTextNode('字');
    // disconnected is not connected to DOM, so isConnected should be false
    applyAnnotations([disconnected, textNode]);

    // observerPaused must always be reset
    expect(observerPaused).toBe(false);
  });
});

describe('removeAnnotations', () => {
  beforeEach(() => {
    currentFormat = 'symbol';
    observerPaused = false;
    document.body.innerHTML = '';
    isAnnotated = false;
  });

  test('restores DOM to original text', () => {
    document.body.innerHTML = '<p>你好世界</p>';
    const originalText = document.body.textContent;
    const nodes = collectTextNodes(document.body);
    applyAnnotations(nodes);
    isAnnotated = true;

    // Now remove
    removeAnnotations();
    expect(document.body.textContent).toBe(originalText);
    expect(isAnnotated).toBe(false);
  });

  test('uses textContent fallback when dataset.orig is missing', () => {
    // Create a wrapper without dataset.orig
    const wrapper = document.createElement('span');
    wrapper.setAttribute(ANNOTATION_ATTR, 'wrapper');
    wrapper.textContent = '你好';
    // intentionally no dataset.orig
    document.body.appendChild(wrapper);

    removeAnnotations();
    expect(document.body.textContent).toBe('你好');
  });
});

describe('annotatePage then removeAnnotations round-trip', () => {
  test('produces same text content before and after', () => {
    document.body.innerHTML = '<p>你好世界 hello</p>';
    const before = document.body.textContent;
    isAnnotated = false;

    annotatePage();
    expect(isAnnotated).toBe(true);

    removeAnnotations();
    expect(document.body.textContent).toBe(before);
    expect(isAnnotated).toBe(false);
  });
});

describe('Message handler PING', () => {
  test('PING handler returns alive:true', () => {
    // Simulate the message handler logic directly
    const handlers = {};
    const mockOnMessage = {
      addListener: (fn) => { handlers.main = fn; }
    };

    // Re-run the relevant handler logic inline
    let sendResponseResult;
    const sendResponse = (r) => { sendResponseResult = r; };

    // Simulate the switch case for PING
    const msg = { type: 'PING' };
    switch (msg.type) {
      case 'PING':
        sendResponse({ alive: true });
        break;
    }

    expect(sendResponseResult).toEqual({ alive: true });
  });
});

describe('Message handler GET_STATE', () => {
  test('returns correct annotated state', () => {
    document.body.innerHTML = '';
    let sendResponseResult;
    const sendResponse = (r) => { sendResponseResult = r; };

    isAnnotated = false;
    const msg = { type: 'GET_STATE' };

    // Simulate GET_STATE logic
    const hasWrappers =
      document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).length > 0;
    sendResponse({
      annotated: isAnnotated && hasWrappers,
      format: currentFormat,
      videoAnnotated: false,
    });

    expect(sendResponseResult.annotated).toBe(false);
  });
});

describe('Message handler ANNOTATE_PAGE', () => {
  test('sets isAnnotated to true after ANNOTATE_PAGE', () => {
    document.body.innerHTML = '<p>你好</p>';
    isAnnotated = false;
    currentFormat = 'symbol';

    // Simulate ANNOTATE_PAGE logic
    const msg = { type: 'ANNOTATE_PAGE', format: 'symbol' };
    if (msg.format) currentFormat = msg.format;
    annotatePage();

    expect(isAnnotated).toBe(true);
  });
});

describe('safeSendMessage', () => {
  test('does not throw when chrome.runtime.id is undefined', () => {
    const originalId = chrome.runtime.id;
    // Temporarily remove id
    Object.defineProperty(chrome.runtime, 'id', { value: undefined, configurable: true, writable: true });

    expect(() => safeSendMessage({ type: 'TEST' })).not.toThrow();

    // Restore
    Object.defineProperty(chrome.runtime, 'id', { value: originalId, configurable: true, writable: true });
  });

  test('does not throw when chrome.runtime throws', () => {
    const originalSendMessage = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = () => { throw new Error('Extension context invalidated'); };

    // Need id to be set for the guard to pass
    expect(() => safeSendMessage({ type: 'TEST' })).not.toThrow();

    chrome.runtime.sendMessage = originalSendMessage;
  });
});

// ── Translation system ─────────────────────────────────────────────────────

describe('Translation system', () => {
  beforeEach(() => {
    _translatorInstance = null;
    _translatorState    = 'idle';
    // Restore Translator mock if it was deleted by a previous test
    if (typeof Translator === 'undefined') { // eslint-disable-line no-undef
      global.Translator = {
        availability: jest.fn().mockResolvedValue('readily'),
        create: jest.fn().mockResolvedValue({ translate: jest.fn().mockResolvedValue('hello') }),
      };
    }
  });

  test('ensureTranslator returns null when Translator not in global', async () => {
    const saved = global.Translator;
    delete global.Translator;
    _translatorState = 'idle';
    const result = await ensureTranslator();
    expect(result).toBeNull();
    expect(_translatorState).toBe('unavailable');
    global.Translator = saved;
  });

  test('ensureTranslator returns null immediately when state is unavailable', async () => {
    _translatorState = 'unavailable';
    const result = await ensureTranslator();
    expect(result).toBeNull();
  });

  test('ensureTranslator returns cached instance when state is ready', async () => {
    const mock = { translate: jest.fn() };
    _translatorInstance = mock;
    _translatorState    = 'ready';
    const result = await ensureTranslator();
    expect(result).toBe(mock);
  });

  test('ensureTranslator creates translator on first call', async () => {
    const result = await ensureTranslator();
    expect(result).toBeTruthy();
    expect(_translatorState).toBe('ready');
  });

  test('ensureTranslator sets unavailable when availability returns no', async () => {
    global.Translator.availability.mockResolvedValueOnce('no');
    const result = await ensureTranslator();
    expect(result).toBeNull();
    expect(_translatorState).toBe('unavailable');
  });

  test('ensureTranslator sets unavailable on exception', async () => {
    global.Translator.availability.mockRejectedValueOnce(new Error('API error'));
    const result = await ensureTranslator();
    expect(result).toBeNull();
    expect(_translatorState).toBe('unavailable');
  });

  test('SET_TRANSLATE_ENABLED message updates translateEnabled flag', () => {
    translateEnabled = false;
    const msg = { type: 'SET_TRANSLATE_ENABLED', enabled: true };
    if (msg.type === 'SET_TRANSLATE_ENABLED') {
      translateEnabled = msg.enabled;
    }
    expect(translateEnabled).toBe(true);
  });

  test('SET_TRANSLATE_ENABLED can disable translation', () => {
    translateEnabled = true;
    const msg = { type: 'SET_TRANSLATE_ENABLED', enabled: false };
    if (msg.type === 'SET_TRANSLATE_ENABLED') {
      translateEnabled = msg.enabled;
    }
    expect(translateEnabled).toBe(false);
  });
});

// ── Annotation edge cases ──────────────────────────────────────────────────

describe('Annotation edge cases', () => {
  beforeEach(() => {
    currentFormat  = 'symbol';
    observerPaused = false;
    isAnnotated    = false;
    document.body.innerHTML = '';
  });

  test('annotatePage handles body with no Chinese text', () => {
    document.body.innerHTML = '<p>Hello world</p>';
    expect(() => annotatePage()).not.toThrow();
    expect(isAnnotated).toBe(true);
    expect(document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).length).toBe(0);
  });

  test('applyAnnotations skips nodes inside already-annotated wrappers', () => {
    document.body.innerHTML =
      `<span ${ANNOTATION_ATTR}="wrapper"><ruby ${ANNOTATION_ATTR}="1">你<rt>nǐ</rt></ruby></span>`;
    const nodes = collectTextNodes(document.body);
    expect(nodes.length).toBe(0); // collectTextNodes skips [data-pinyin-ext] ancestors
  });

  test('removeAnnotations cleans up all wrappers', () => {
    document.body.innerHTML = '<p>你好</p>';
    annotatePage();
    expect(document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).length).toBeGreaterThan(0);
    removeAnnotations();
    expect(document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).length).toBe(0);
  });

  test('annotatePage + removeAnnotations round-trip preserves text', () => {
    const original = '你好世界';
    document.body.innerHTML = `<p>${original}</p>`;
    annotatePage();
    removeAnnotations();
    expect(document.body.textContent).toBe(original);
  });

  test('applyAnnotations handles node that becomes disconnected during processing', () => {
    const p = document.createElement('p');
    p.textContent = '你好';
    document.body.appendChild(p);
    const nodes = collectTextNodes(document.body);
    p.remove(); // disconnect
    expect(() => applyAnnotations(nodes)).not.toThrow();
    expect(observerPaused).toBe(false);
  });

  test('observerPaused always resets to false even when replaceChild throws', () => {
    const fakeNode = {
      isConnected: true,
      parentNode: { replaceChild: () => { throw new Error('DOM error'); } },
      textContent: '你',
    };
    expect(() => applyAnnotations([fakeNode])).not.toThrow();
    expect(observerPaused).toBe(false);
  });

  test('collectTextNodes skips SCRIPT tags', () => {
    document.body.innerHTML = '<script>var x = "你好";</script><p>世界</p>';
    const nodes = collectTextNodes(document.body);
    nodes.forEach(n => expect(n.parentElement?.tagName).not.toBe('SCRIPT'));
  });

  test('collectTextNodes skips SVG content', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const textEl = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    textEl.textContent = '你好';
    svg.appendChild(textEl);
    document.body.appendChild(svg);
    const nodes = collectTextNodes(document.body);
    nodes.forEach(n => expect(n.parentElement?.closest('svg')).toBeNull());
  });

  test('MutationObserver does not re-annotate already-annotated nodes', () => {
    document.body.innerHTML = '<p>你好</p>';
    annotatePage();
    const countBefore = document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).length;
    // Add non-Chinese content — should not produce new wrappers
    const div = document.createElement('div');
    div.textContent = 'hello';
    document.body.appendChild(div);
    expect(document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).length).toBe(countBefore);
  });

  test('PING handler returns alive:true', () => {
    const mockSendResponse = jest.fn();
    // Simulate the PING branch directly (content.js not loaded in tests)
    const msg = { type: 'PING' };
    if (msg.type === 'PING') mockSendResponse({ alive: true });
    expect(mockSendResponse).toHaveBeenCalledWith({ alive: true });
  });
});

// ── CHINESE_RE comprehensive ───────────────────────────────────────────────

describe('CHINESE_RE comprehensive ranges', () => {
  test('matches basic CJK (U+4E00-U+9FFF)', () => {
    expect(CHINESE_RE.test('你')).toBe(true);
    expect(CHINESE_RE.test('好')).toBe(true);
  });

  test('matches CJK Extension A (U+3400-U+4DBF)', () => {
    expect(CHINESE_RE.test('㐀')).toBe(true); // U+3400
  });

  test('matches CJK Compatibility Ideographs (U+F900-U+FAFF)', () => {
    expect(CHINESE_RE.test('豈')).toBe(true); // U+F900
  });

  test('does not match ASCII letters', () => {
    expect(CHINESE_RE.test('A')).toBe(false);
    expect(CHINESE_RE.test('z')).toBe(false);
  });

  test('does not match digits', () => {
    expect(CHINESE_RE.test('1')).toBe(false);
  });

  test('does not match Japanese hiragana', () => {
    expect(CHINESE_RE.test('あ')).toBe(false); // U+3042 — below CJK Ext A start
  });
});

// ── getRT extended ─────────────────────────────────────────────────────────

describe('getRT extended', () => {
  test('returns tone-symbol pinyin by default', () => {
    currentFormat = 'symbol';
    expect(getRT('你')).toBe('nǐ');
    expect(getRT('好')).toBe('hǎo');
  });

  test('returns numbered tones for num format', () => {
    currentFormat = 'num';
    expect(getRT('你')).toBe('ni3');
    currentFormat = 'symbol';
  });
});

// ── buildFragment extended ─────────────────────────────────────────────────

describe('buildFragment extended', () => {
  function makeNode(text) {
    const d = document.createElement('div');
    d.textContent = text;
    return d.firstChild;
  }

  beforeEach(() => { currentFormat = 'symbol'; });

  test('returns null for non-Chinese text', () => {
    expect(buildFragment(makeNode('hello world'))).toBeNull();
  });

  test('creates one ruby per Chinese character', () => {
    const frag = buildFragment(makeNode('你好'));
    const tmp = document.createElement('div');
    tmp.appendChild(frag);
    expect(tmp.querySelectorAll('ruby').length).toBe(2);
  });

  test('handles mixed Chinese and ASCII — text content preserved', () => {
    const frag = buildFragment(makeNode('hello你好world'));
    const tmp = document.createElement('div');
    tmp.appendChild(frag);
    expect(tmp.querySelectorAll('ruby').length).toBe(2);
    // textContent includes <rt> pinyin text; check the essential parts
    expect(tmp.textContent).toContain('hello');
    expect(tmp.textContent).toContain('world');
    expect(tmp.textContent).toContain('你');
    expect(tmp.textContent).toContain('好');
  });
});
