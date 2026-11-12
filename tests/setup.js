// Mock Chrome 138+ Translator API (self.Translator / window.Translator)
// In jest+jsdom, global === window, so global.Translator === self.Translator
global.Translator = {
  availability: jest.fn().mockResolvedValue('readily'),
  create: jest.fn().mockResolvedValue({
    translate: jest.fn().mockResolvedValue('hello'),
  }),
};

// Mock chrome APIs
global.chrome = {
  runtime: {
    id: 'test-extension-id',
    lastError: null,
    sendMessage: jest.fn((msg, cb) => cb && cb({})),
    onMessage: { addListener: jest.fn() },
    getManifest: () => ({ version: '2.1.0' }),
  },
  storage: {
    onChanged: { addListener: jest.fn() },
    sync: {
      get: jest.fn((keys, cb) => { const value = {}; if (cb) cb(value); return Promise.resolve(value); }),
      set: jest.fn(() => Promise.resolve()),
    },
    local: {
      get: jest.fn((keys, cb) => { const value = {}; if (cb) cb(value); return Promise.resolve(value); }),
      set: jest.fn(() => Promise.resolve()),
      remove: jest.fn(() => Promise.resolve()),
    },
  },
  tabs: {
    query: jest.fn((query, cb) => { const value = [{ id: 1, url: 'https://example.com' }]; if (cb) cb(value); return Promise.resolve(value); }),
    sendMessage: jest.fn((tabId, msg, cb) => cb && cb({ ok: true })),
    reload: jest.fn(),
    create: jest.fn(),
  },
  scripting: { executeScript: jest.fn(() => Promise.resolve([])) },
};

// Mock PinyinPro with simplified implementation
global.PinyinPro = {
  pinyin: (char, opts) => {
    const map = { '你': 'nǐ', '好': 'hǎo', '中': 'zhōng', '文': 'wén', '字': 'zì' };
    if (opts && opts.toneType === 'num') {
      const numMap = { '你': 'ni3', '好': 'hao3', '中': 'zhong1', '文': 'wen2', '字': 'zi4' };
      return numMap[char] || char;
    }
    if (opts && opts.toneType === 'none') {
      const noneMap = { '你': 'ni', '好': 'hao', '中': 'zhong', '文': 'wen', '字': 'zi' };
      return noneMap[char] || char;
    }
    return map[char] || char;
  }
};

// Shared helpers (pinyin lines, speech portions) that the popup, panel and website load as CTPText.
// They read PinyinPro at call time, so tests may swap in the real library.
global.CTPText = require('../extension/lib/text-tools.js');

// jsdom sets up document automatically with jest-environment-jsdom

// Mock CDICT for tests
global.CDICT = {
  '你': 'you',
  '好': 'good; well',
  '你好': 'hello; hi',
  '谢谢': 'thank you',
  '再见': 'goodbye',
  '中': 'middle; center; China',
  '文': 'text; culture; language',
  '字': 'character; word',
  '是': 'to be; is; are',
  '的': 'possessive particle; (adjective suffix)',
  '了': 'aspect particle; to finish',
  '我': 'I; me',
  '他': 'he; him',
  '她': 'she; her',
  '们': 'plural suffix for pronouns',
  '不': 'not; no',
  '在': 'in; at; to exist',
  '有': 'to have; there is',
  '这': 'this',
  '那': 'that',
  '来': 'to come',
  '去': 'to go',
  '说': 'to speak; to say',
  '看': 'to look; to watch',
  '大学': 'university; college',
  '北京': 'Beijing',
  '爱': 'to love; love; affection',
  '中国': 'China',
  '学生': 'student; pupil',
  '吗': 'question particle',
  '道': 'road; way; the Tao',
  '世界': 'world; the world',
};

global.segmentChinese = function(text) {
  if (!text) return [];
  const results = [];
  let i = 0;
  const MAX_WORD = 6;
  while (i < text.length) {
    let matched = null;
    for (let len = Math.min(MAX_WORD, text.length - i); len >= 1; len--) {
      const chunk = text.slice(i, i + len);
      if (global.CDICT[chunk] !== undefined) {
        matched = chunk;
        break;
      }
    }
    results.push(matched || text[i]);
    i += matched ? matched.length : 1;
  }
  return results;
};

global.lookupLocal = function(text) {
  if (!text?.trim()) return null;
  const CHINESE_RE = /[一-鿿㐀-䶿豈-﫿]/;
  const chinese = Array.from(text).filter(c => CHINESE_RE.test(c)).join('');
  if (!chinese) return null;
  const segments = global.segmentChinese(chinese);
  const parts = segments.map(seg => {
    const meaning = global.CDICT[seg];
    return meaning ? `${seg}: ${meaning}` : null;
  }).filter(Boolean);
  return parts.length ? parts.join(' | ') : null;
};
