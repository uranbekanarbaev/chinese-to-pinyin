const { pinyin } = require('pinyin-pro');
const {
  detectMode,
  normalizeSyllable,
  getRT,
  toAnnotatedHTML,
  buildReverseIndex,
} = require('../extension/lib/pinyin-convert');

describe('detectMode', () => {
  test('Chinese text is detected as chinese', () => {
    expect(detectMode('你好世界')).toBe('chinese');
  });

  test('romanized pinyin is detected as pinyin', () => {
    expect(detectMode('ni hao')).toBe('pinyin');
  });

  test('empty/whitespace-only input defaults to chinese', () => {
    expect(detectMode('   ')).toBe('chinese');
    expect(detectMode('')).toBe('chinese');
  });

  test('non-pinyin-looking Latin text still defaults to chinese', () => {
    // No vowel/tone-mark characters at all, doesn't match either regex's
    // positive case, falls through to the 'chinese' default.
    expect(detectMode('123!!!')).toBe('chinese');
  });
});

describe('normalizeSyllable', () => {
  test('strips tone numbers', () => {
    expect(normalizeSyllable('xie3')).toBe('xie');
  });

  test('strips tone diacritics', () => {
    expect(normalizeSyllable('xiě')).toBe('xie');
  });

  test('lowercases and trims', () => {
    expect(normalizeSyllable('  XIE  ')).toBe('xie');
  });

  test('normalizes ü/v to u', () => {
    expect(normalizeSyllable('nv3')).toBe('nu');
    expect(normalizeSyllable('nǚ')).toBe('nu');
  });
});

describe('getRT', () => {
  test('symbol format returns toned pinyin', () => {
    expect(getRT('你', 'symbol', pinyin)).toBe(pinyin('你', { toneType: 'symbol' }));
  });

  test('num format returns numbered pinyin', () => {
    expect(getRT('你', 'num', pinyin)).toBe(pinyin('你', { toneType: 'num' }));
  });

  test('none format returns toneless pinyin', () => {
    expect(getRT('你', 'none', pinyin)).toBe(pinyin('你', { toneType: 'none' }));
  });

  test('unknown format falls back to symbol', () => {
    expect(getRT('你', 'bogus-format', pinyin)).toBe(pinyin('你', { toneType: 'symbol' }));
  });
});

describe('toAnnotatedHTML', () => {
  test('wraps each Chinese character in its own <ruby>', () => {
    const html = toAnnotatedHTML('你好', 'symbol', pinyin);
    expect(html).toContain('<ruby>你<rt>');
    expect(html).toContain('<ruby>好<rt>');
  });

  test('non-Chinese characters are wrapped in a plain span', () => {
    const html = toAnnotatedHTML('hi', 'symbol', pinyin);
    expect(html).toBe('<span class="non-chinese">h</span><span class="non-chinese">i</span>');
  });

  test('newlines become <br>', () => {
    expect(toAnnotatedHTML('a\nb', 'symbol', pinyin)).toContain('<br>');
  });

  test('symbol-space format adds a trailing space after each ruby', () => {
    const html = toAnnotatedHTML('你好', 'symbol-space', pinyin);
    expect(html.indexOf('</ruby> ')).toBeGreaterThan(-1);
  });

  test('empty input returns empty string', () => {
    expect(toAnnotatedHTML('', 'symbol', pinyin)).toBe('');
  });
});

describe('buildReverseIndex', () => {
  // Real pinyin-pro over the full CJK block, slower, run once for the suite.
  const index = buildReverseIndex(pinyin);

  test('maps a common syllable to at least one real character', () => {
    expect(index.ni).toBeDefined();
    expect(index.ni.length).toBeGreaterThan(0);
    expect(index.ni).toContain('你');
  });

  test('every key is lowercase ASCII letters only', () => {
    const badKeys = Object.keys(index).filter(k => !/^[a-z]+$/.test(k));
    expect(badKeys).toEqual([]);
  });

  test('a normalized syllable from user input resolves via the index', () => {
    const key = normalizeSyllable('hǎo3');
    expect(index[key]).toBeDefined();
    expect(index[key]).toContain('好');
  });
});
