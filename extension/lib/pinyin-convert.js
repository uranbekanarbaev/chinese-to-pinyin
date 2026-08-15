/**
 * Pure conversion/detection logic extracted from popup.js so it's
 * unit-testable with the real `pinyin-pro` package (no mocking needed,
 * it's already a project dependency) instead of only being exercisable by
 * clicking through the popup. Same load pattern as text-segments.js:
 * global in the extension, CommonJS export under Node/Jest.
 */
(function (root) {
  const CHINESE_RE     = /[一-鿿㐀-䶿豈-﫿]/;
  const PINYIN_CHAR_RE = /[a-züāáǎàōóǒòēéěèīíǐìūúǔùǖǘǚǜ]/i;

  /** 'chinese' or 'pinyin'; empty/ambiguous input defaults to 'chinese'. */
  function detectMode(text) {
    const t = text.trim();
    if (!t || CHINESE_RE.test(t)) return 'chinese';
    if (PINYIN_CHAR_RE.test(t)) return 'pinyin';
    return 'chinese';
  }

  /** "xiě3" / "XIĚ" / "xiě" all normalize to "xie" so lookups in the
   * reverse index aren't sensitive to tone marks, tone numbers, or case. */
  function normalizeSyllable(s) {
    return s.trim().toLowerCase()
      .replace(/[1-5]$/, '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[üv]/g, 'u');
  }

  function getRT(char, format, pinyinFn) {
    switch (format) {
      case 'symbol':
      case 'symbol-space': return pinyinFn(char, { toneType: 'symbol' });
      case 'num':           return pinyinFn(char, { toneType: 'num' });
      case 'none':           return pinyinFn(char, { toneType: 'none' });
      default:                return pinyinFn(char, { toneType: 'symbol' });
    }
  }

  /** Chinese text -> ruby-annotated HTML, one <ruby> per Han character. */
  function toAnnotatedHTML(text, format, pinyinFn) {
    if (!text) return '';
    const addSpace = format === 'symbol-space';
    return Array.from(text).map(char => {
      if (CHINESE_RE.test(char)) {
        const py = getRT(char, format, pinyinFn);
        return `<ruby>${char}<rt>${py}</rt></ruby>${addSpace ? ' ' : ''}`;
      }
      if (char === '\n') return '<br>';
      return `<span class="non-chinese">${char}</span>`;
    }).join('');
  }

  /** Builds syllable -> [candidate characters] over the whole CJK Unified
   * Ideographs block. Expensive-ish (~20k pinyin calls), callers should
   * run it once and cache the result, not per-keystroke. */
  function buildReverseIndex(pinyinFn) {
    const index = {};
    for (let cp = 0x4e00; cp <= 0x9fff; cp++) {
      const char = String.fromCodePoint(cp);
      const py = pinyinFn(char, { toneType: 'none' });
      if (!py || py === char) continue;
      const key = py.replace(/v/g, 'u');
      if (!/^[a-z]+$/.test(key)) continue;
      if (!index[key]) index[key] = [];
      index[key].push(char);
    }
    return index;
  }

  const api = { CHINESE_RE, PINYIN_CHAR_RE, detectMode, normalizeSyllable, getRT, toAnnotatedHTML, buildReverseIndex };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.PINYIN_CONVERT = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
