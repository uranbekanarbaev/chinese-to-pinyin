const { segmentText, containsChinese, CHINESE_RE } = require('../extension/lib/text-segments');

describe('containsChinese', () => {
  test('detects Chinese characters', () => {
    expect(containsChinese('你好')).toBe(true);
    expect(containsChinese('hello 你好')).toBe(true);
  });

  test('returns false for non-Chinese text', () => {
    expect(containsChinese('hello world')).toBe(false);
    expect(containsChinese('')).toBe(false);
  });
});

describe('segmentText', () => {
  test('single run when all Chinese', () => {
    expect(segmentText('你好')).toEqual([{ text: '你好', isChinese: true }]);
  });

  test('single run when all non-Chinese', () => {
    expect(segmentText('hello')).toEqual([{ text: 'hello', isChinese: false }]);
  });

  test('splits mixed text into alternating runs', () => {
    expect(segmentText('I love 中国 very much')).toEqual([
      { text: 'I love ', isChinese: false },
      { text: '中国', isChinese: true },
      { text: ' very much', isChinese: false },
    ]);
  });

  test('handles Chinese sandwiched with no surrounding text', () => {
    expect(segmentText('你好world再见')).toEqual([
      { text: '你好', isChinese: true },
      { text: 'world', isChinese: false },
      { text: '再见', isChinese: true },
    ]);
  });

  test('empty string returns no segments', () => {
    expect(segmentText('')).toEqual([]);
  });

  test('every character across all segments reconstructs the original text', () => {
    const input = 'The 拼音 (pīnyīn) system 是 useful, 对吧?';
    const segments = segmentText(input);
    expect(segments.map(s => s.text).join('')).toBe(input);
  });

  test('CHINESE_RE matches an Extension-A block character (used by the CJK Unified range)', () => {
    expect(CHINESE_RE.test('㐀')).toBe(true);
  });
});
