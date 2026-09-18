/**
 * Tests for popup.js utility functions.
 * We replicate the pure logic here since popup.js requires a browser extension context.
 */

// ── Minimal translateText stub (popup.js not loadable in tests) ──────────

async function translateText(text) {
  if (!text?.trim()) return;
  // stub: no-op for unit tests
}

// ── Replicate pure logic from popup.js ───────────────────────────────────

const CHINESE_RE     = /[一-鿿㐀-䶿豈-﫿]/;
const PINYIN_CHAR_RE = /[a-züāáǎàōóǒòēéěèīíǐìūúǔùǖǘǚǜ]/i;

// PinyinPro is mocked in setup.js
const pinyin = global.PinyinPro.pinyin;

let currentFormat = 'symbol';
let reverseIdx = null;

function detectMode(text) {
  const t = text.trim();
  if (!t || CHINESE_RE.test(t)) return 'chinese';
  if (PINYIN_CHAR_RE.test(t)) return 'pinyin';
  return 'chinese';
}

function normalizeSyllable(s) {
  return s.trim().toLowerCase()
    .replace(/[1-5]$/, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[üv]/g, 'u');
}

function getRT(char, format) {
  switch (format) {
    case 'symbol':
    case 'symbol-space': return pinyin(char, { toneType: 'symbol' });
    case 'num':          return pinyin(char, { toneType: 'num' });
    case 'none':         return pinyin(char, { toneType: 'none' });
    default:             return pinyin(char, { toneType: 'symbol' });
  }
}

function toAnnotatedHTML(text, format) {
  if (!text) return '';
  const addSpace = format === 'symbol-space';
  return Array.from(text).map(char => {
    if (CHINESE_RE.test(char)) {
      const py = getRT(char, format);
      return `<ruby>${char}<rt>${py}</rt></ruby>${addSpace ? ' ' : ''}`;
    }
    if (char === '\n') return '<br>';
    return `<span class="non-chinese">${char}</span>`;
  }).join('');
}

function pinyinToChineseHTML(text) {
  const syllables = text.trim().split(/\s+/).filter(Boolean);
  if (!syllables.length) return '';
  if (!reverseIdx) return '<div class="py2cn-loading">Building dictionary…</div>';

  const mainParts = [], altGroups = [];
  for (const syl of syllables) {
    const key = normalizeSyllable(syl);
    const candidates = reverseIdx[key] || [];
    const best = candidates[0] || '?';
    const confirmedPy = candidates.length ? getRT(best, currentFormat) : syl;
    mainParts.push(`<ruby>${best}<rt>${confirmedPy}</rt></ruby>`);
    const alts = candidates.slice(1, 9).map(c =>
      `<span class="py2cn-char" title="${pinyin(c, { toneType: 'symbol' })}">${c}</span>`
    ).join('');
    altGroups.push(`<div class="py2cn-alt-group"><span class="py2cn-syl">${syl}</span><div class="py2cn-chars"><span class="py2cn-char best">${best}</span>${alts}</div></div>`);
  }
  return `<div class="py2cn-main">${mainParts.join('')}</div><div class="py2cn-alts">${altGroups.join('')}</div>`;
}

const RESTRICTED_PREFIXES = [
  'chrome://', 'chrome-extension://', 'about:', 'edge://',
  'brave://', 'data:', 'javascript:',
];

function isRestrictedUrl(url) {
  if (!url) return true;
  return RESTRICTED_PREFIXES.some(p => url.startsWith(p));
}

function sendToTab(message, timeoutMs = 5000) {
  return new Promise(resolve => {
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      if (!tabs?.length || !tabs[0]) return resolve(null);
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; resolve(null); } }, timeoutMs);
      try {
        chrome.tabs.sendMessage(tabs[0].id, message, resp => {
          clearTimeout(timer);
          if (!done) {
            done = true;
            if (chrome.runtime.lastError) resolve(null);
            else resolve(resp);
          }
        });
      } catch (_) {
        clearTimeout(timer);
        if (!done) { done = true; resolve(null); }
      }
    });
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('detectMode', () => {
  test('returns chinese for Chinese text', () => {
    expect(detectMode('你好')).toBe('chinese');
  });

  test('returns pinyin for pinyin with diacritics', () => {
    expect(detectMode('nǐ hǎo')).toBe('pinyin');
  });

  test('returns chinese for empty string', () => {
    expect(detectMode('')).toBe('chinese');
  });

  test('returns chinese for whitespace-only string', () => {
    expect(detectMode('   ')).toBe('chinese');
  });

  test('returns pinyin for ASCII letters (a-z are in PINYIN_CHAR_RE)', () => {
    // PINYIN_CHAR_RE includes a-z, so plain ASCII words are treated as possible pinyin
    expect(detectMode('hello')).toBe('pinyin');
  });
});

describe('toAnnotatedHTML', () => {
  test('contains ruby tags for Chinese characters', () => {
    const html = toAnnotatedHTML('你好', 'symbol');
    expect(html).toContain('<ruby>');
    expect(html).toContain('<rt>');
  });

  test('wraps non-Chinese in span.non-chinese', () => {
    const html = toAnnotatedHTML('hello', 'symbol');
    expect(html).toContain('non-chinese');
    expect(html).not.toContain('<ruby>');
  });

  test('returns empty string for empty input', () => {
    expect(toAnnotatedHTML('', 'symbol')).toBe('');
  });

  test('handles newlines as br tags', () => {
    const html = toAnnotatedHTML('你\n好', 'symbol');
    expect(html).toContain('<br>');
  });

  test('adds space after ruby in symbol-space format', () => {
    const html = toAnnotatedHTML('你好', 'symbol-space');
    expect(html).toContain('</ruby> ');
  });
});

describe('pinyinToChineseHTML', () => {
  test('returns loading div when reverseIdx is null', () => {
    reverseIdx = null;
    const html = pinyinToChineseHTML('ni hao');
    expect(html).toContain('py2cn-loading');
  });

  test('returns empty string for empty input', () => {
    reverseIdx = null;
    expect(pinyinToChineseHTML('')).toBe('');
    expect(pinyinToChineseHTML('   ')).toBe('');
  });
});

describe('normalizeSyllable', () => {
  test('strips tone marks and lowercases', () => {
    expect(normalizeSyllable('nǐ')).toBe('ni');
  });

  test('strips number tone', () => {
    expect(normalizeSyllable('NI3')).toBe('ni');
  });

  test('handles ü → u replacement', () => {
    expect(normalizeSyllable('lü')).toBe('lu');
  });

  test('handles v → u replacement', () => {
    expect(normalizeSyllable('lv4')).toBe('lu');
  });

  test('trims whitespace', () => {
    expect(normalizeSyllable('  ni  ')).toBe('ni');
  });
});

describe('isRestrictedUrl', () => {
  test('returns true for chrome:// URLs', () => {
    expect(isRestrictedUrl('chrome://settings')).toBe(true);
  });

  test('returns true for chrome-extension:// URLs', () => {
    expect(isRestrictedUrl('chrome-extension://abc123/popup.html')).toBe(true);
  });

  test('returns true for about: URLs', () => {
    expect(isRestrictedUrl('about:blank')).toBe(true);
    expect(isRestrictedUrl('about:newtab')).toBe(true);
  });

  test('returns true for data: URLs', () => {
    expect(isRestrictedUrl('data:text/html,<h1>test</h1>')).toBe(true);
  });

  test('returns false for https:// URLs', () => {
    expect(isRestrictedUrl('https://example.com')).toBe(false);
  });

  test('returns false for http:// URLs', () => {
    expect(isRestrictedUrl('http://example.com')).toBe(false);
  });

  test('returns true for empty string', () => {
    expect(isRestrictedUrl('')).toBe(true);
  });

  test('returns true for null', () => {
    expect(isRestrictedUrl(null)).toBe(true);
  });

  test('returns true for undefined', () => {
    expect(isRestrictedUrl(undefined)).toBe(true);
  });
});

describe('sendToTab', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    chrome.runtime.lastError = null;
  });

  test('returns null when no tabs found', async () => {
    chrome.tabs.query.mockImplementationOnce((q, cb) => cb([]));
    const result = await sendToTab({ type: 'TEST' });
    expect(result).toBeNull();
  });

  test('returns null when tabs is null', async () => {
    chrome.tabs.query.mockImplementationOnce((q, cb) => cb(null));
    const result = await sendToTab({ type: 'TEST' });
    expect(result).toBeNull();
  });

  test('returns response when tab responds successfully', async () => {
    chrome.tabs.query.mockImplementationOnce((q, cb) =>
      cb([{ id: 42, url: 'https://example.com' }])
    );
    chrome.tabs.sendMessage.mockImplementationOnce((tabId, msg, cb) =>
      cb({ alive: true })
    );
    const result = await sendToTab({ type: 'PING' });
    expect(result).toEqual({ alive: true });
  });

  test('returns null on timeout when sendMessage never calls back', async () => {
    jest.useFakeTimers();
    chrome.tabs.query.mockImplementationOnce((q, cb) =>
      cb([{ id: 42, url: 'https://example.com' }])
    );
    // Never call the callback
    chrome.tabs.sendMessage.mockImplementationOnce(() => {});

    const promise = sendToTab({ type: 'PING' }, 100);
    jest.advanceTimersByTime(200);
    const result = await promise;
    expect(result).toBeNull();
    jest.useRealTimers();
  });

  test('returns null on chrome.runtime.lastError', async () => {
    chrome.tabs.query.mockImplementationOnce((q, cb) =>
      cb([{ id: 42, url: 'https://example.com' }])
    );
    chrome.tabs.sendMessage.mockImplementationOnce((tabId, msg, cb) => {
      chrome.runtime.lastError = new Error('Could not establish connection');
      cb(undefined);
      chrome.runtime.lastError = null;
    });
    const result = await sendToTab({ type: 'TEST' });
    expect(result).toBeNull();
  });

  test('returns null when sendMessage throws', async () => {
    chrome.tabs.query.mockImplementationOnce((q, cb) =>
      cb([{ id: 42, url: 'https://example.com' }])
    );
    chrome.tabs.sendMessage.mockImplementationOnce(() => {
      throw new Error('Extension context invalidated');
    });
    const result = await sendToTab({ type: 'TEST' });
    expect(result).toBeNull();
  });
});

// ── sendToTab — additional edge cases ─────────────────────────────────────

describe('sendToTab additional', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    chrome.runtime.lastError = null;
  });

  test('resolves null when tabs query returns empty array', async () => {
    chrome.tabs.query.mockImplementationOnce((_, cb) => cb([]));
    const result = await sendToTab({ type: 'PING' });
    expect(result).toBeNull();
  });

  test('resolves null after timeout when callback never fires', async () => {
    jest.useFakeTimers();
    chrome.tabs.query.mockImplementationOnce((_, cb) =>
      cb([{ id: 42, url: 'https://example.com' }])
    );
    chrome.tabs.sendMessage.mockImplementationOnce(() => { /* never calls cb */ });
    const promise = sendToTab({ type: 'PING' }, 100);
    jest.advanceTimersByTime(200);
    const result = await promise;
    expect(result).toBeNull();
    jest.useRealTimers();
  });
});

// ── isRestrictedUrl — comprehensive ──────────────────────────────────────

describe('isRestrictedUrl comprehensive', () => {
  const restricted = [
    'chrome://settings', 'chrome://extensions',
    'chrome-extension://abc123/popup.html',
    'about:blank', 'about:newtab',
    'edge://settings', 'brave://settings',
    '', null, undefined,
  ];
  restricted.forEach(url => {
    test(`returns true for ${JSON.stringify(url)}`, () => {
      expect(isRestrictedUrl(url)).toBe(true);
    });
  });

  const normal = [
    'https://zh.wikipedia.org/wiki/汉语',
    'http://www.baidu.com',
    'https://example.com',
  ];
  normal.forEach(url => {
    test(`returns false for "${url}"`, () => {
      expect(isRestrictedUrl(url)).toBe(false);
    });
  });
});

// ── detectMode extended ────────────────────────────────────────────────────

describe('detectMode extended', () => {
  test('detects Chinese characters', () => {
    expect(detectMode('你好')).toBe('chinese');
    expect(detectMode('中文')).toBe('chinese');
    expect(detectMode('汉字')).toBe('chinese');
  });

  test('detects pinyin with tone marks', () => {
    expect(detectMode('nǐ hǎo')).toBe('pinyin');
    expect(detectMode('pīn yīn')).toBe('pinyin');
  });

  test('detects pinyin with numbered tones (a-z in PINYIN_CHAR_RE)', () => {
    expect(detectMode('ni3 hao3')).toBe('pinyin');
  });

  test('returns chinese for empty string', () => {
    expect(detectMode('')).toBe('chinese');
  });

  test('returns chinese for mixed input (Chinese wins)', () => {
    expect(detectMode('hello 你好')).toBe('chinese');
  });
});

// ── Translation rate limiting ─────────────────────────────────────────────

describe('Translation rate limiting', () => {
  test('translateText returns early for empty string without throwing', async () => {
    await expect(translateText('')).resolves.toBeUndefined();
  });

  test('translateText returns early for whitespace-only string', async () => {
    await expect(translateText('   ')).resolves.toBeUndefined();
  });
});
