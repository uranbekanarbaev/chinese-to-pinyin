/**
 * Tests for dict.js / segment.js / lookupLocal logic.
 * Uses globals injected in tests/setup.js (CDICT, segmentChinese, lookupLocal).
 */

describe('Dictionary lookup', () => {
  test('looks up common single characters', () => {
    expect(CDICT['你']).toBeDefined();
    expect(CDICT['好']).toBeDefined();
    expect(CDICT['中']).toBeDefined();
  });

  test('looks up multi-character words', () => {
    expect(CDICT['你好']).toBeDefined();
    expect(CDICT['谢谢']).toBeTruthy();
  });

  test('returns undefined for non-Chinese', () => {
    expect(CDICT['hello']).toBeUndefined();
    expect(CDICT['A']).toBeUndefined();
  });
});

describe('segmentChinese — complex cases', () => {
  test('segments 你好世界 correctly', () => {
    const result = segmentChinese('你好世界');
    expect(result).toContain('你好');
  });

  test('handles single characters with no compound match', () => {
    const result = segmentChinese('的');
    expect(result).toEqual(['的']);
  });

  test('handles mixed Chinese and ASCII', () => {
    const result = segmentChinese('hello你好');
    expect(result).toBeDefined();
  });

  test('handles empty string', () => {
    expect(segmentChinese('')).toEqual([]);
  });

  test('handles null/undefined gracefully', () => {
    expect(() => segmentChinese(null)).not.toThrow();
    expect(() => segmentChinese(undefined)).not.toThrow();
  });

  test('handles very long input', () => {
    const long = '你好'.repeat(500);
    expect(() => segmentChinese(long)).not.toThrow();
    const result = segmentChinese(long);
    expect(result.length).toBeGreaterThan(0);
  });

  test('handles Traditional Chinese characters', () => {
    const result = segmentChinese('繁體字');
    expect(result).toBeDefined();
  });

  test('handles numbers mixed with Chinese', () => {
    const result = segmentChinese('第1名');
    expect(result).toBeDefined();
  });

  test('handles classical characters', () => {
    const result = segmentChinese('道可道非常道');
    expect(result).toBeDefined();
    expect(result.length).toBeGreaterThan(0);
  });

  test('prefers longer match over shorter', () => {
    const result = segmentChinese('北京大学');
    expect(result.join('')).toBe('北京大学');
    expect(result.some(s => s.length > 1)).toBe(true);
  });

  test('handles particles and function words', () => {
    const result = segmentChinese('我是学生吗');
    expect(result).toBeDefined();
    expect(result.join('')).toBe('我是学生吗');
  });

  test('handles punctuation', () => {
    const result = segmentChinese('你好！再见。');
    expect(result).toBeDefined();
    expect(result.join('')).toBe('你好！再见。');
  });
});

describe('lookupLocal — complex cases', () => {
  test('looks up single word', () => {
    const result = lookupLocal('你好');
    expect(result).toBeTruthy();
  });

  test('looks up sentence', () => {
    const result = lookupLocal('我爱中国');
    expect(result).toBeTruthy();
  });

  test('handles non-Chinese input gracefully', () => {
    const result = lookupLocal('hello world');
    expect(result).toBeNull();
  });

  test('handles mixed input', () => {
    const result = lookupLocal('hello 你好 world');
    expect(result).toBeTruthy();
  });

  test('handles empty string', () => {
    expect(lookupLocal('')).toBeNull();
    expect(lookupLocal(null)).toBeNull();
  });

  test('handles characters not in dictionary', () => {
    expect(() => lookupLocal('龘')).not.toThrow();
  });

  test('handles proper nouns', () => {
    expect(() => lookupLocal('北京')).not.toThrow();
  });

  test('result contains word: meaning format', () => {
    const result = lookupLocal('你好');
    expect(result).toContain('你好:');
  });

  test('multiple segments are joined with |', () => {
    const result = lookupLocal('你好世界');
    // 你好 and 世界 should both be in the dictionary (mocked)
    expect(result).toContain('|');
  });
});

// ── Dictionary completeness checks ────────────────────────────────────────

describe('Dictionary completeness checks', () => {
  const commonWords = [
    '你', '好', '是', '的', '了', '我', '他', '她', '们',
    '不', '在', '有', '这', '那', '来', '去', '说', '看',
    '中国', '北京', '你好', '谢谢', '再见',
  ];

  commonWords.forEach(word => {
    test(`CDICT contains "${word}"`, () => {
      expect(CDICT[word]).toBeDefined();
      expect(typeof CDICT[word]).toBe('string');
      expect(CDICT[word].length).toBeGreaterThan(0);
    });
  });
});

// ── segmentChinese — boundary cases ───────────────────────────────────────

describe('segmentChinese — boundary cases', () => {
  test('handles string of only punctuation', () => {
    expect(() => segmentChinese('！。？，')).not.toThrow();
    const result = segmentChinese('！。？，');
    expect(result.join('')).toBe('！。？，');
  });

  test('handles single space', () => {
    expect(() => segmentChinese(' ')).not.toThrow();
  });

  test('handles 1000+ character string without error', () => {
    const long = '中国'.repeat(500);
    expect(() => segmentChinese(long)).not.toThrow();
    const result = segmentChinese(long);
    // Every segment must be a valid sub-unit of '中国'
    expect(result.every(s => s === '中国' || s === '中' || s === '国')).toBe(true);
  });

  test('never returns empty segments', () => {
    const result = segmentChinese('你好世界！Hello');
    expect(result.every(s => s.length > 0)).toBe(true);
  });

  test('join of result always equals input', () => {
    const inputs = ['你好', '你好世界', '北京大学', '我爱中国', '道可道非常道'];
    inputs.forEach(input => {
      expect(segmentChinese(input).join('')).toBe(input);
    });
  });
});
