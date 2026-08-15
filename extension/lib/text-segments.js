/**
 * Pure text-segmentation logic, extracted out of content.js so it can be
 * unit-tested without a DOM. Loaded as a plain script in the extension
 * (manifest.json content_scripts), CHINESE_TEXT_SEGMENTS becomes a global,
 * same pattern as PinyinPro. Also exports via module.exports when running
 * under Node (Jest), so the exact same code path is what gets tested.
 */
(function (root) {
  const CHINESE_RE = /[一-鿿㐀-䶿豈-﫿]/;

  /**
   * Split text into runs of {text, isChinese}. Adjacent characters of the
   * same kind are merged into one run, this is exactly what content.js's
   * buildFragment needs to decide where to insert <ruby> wrappers vs plain
   * text nodes, without re-deriving the logic inline.
   */
  function segmentText(text) {
    const segments = [];
    let buf = '';
    let bufIsChinese = null;

    for (const char of text) {
      const isChinese = CHINESE_RE.test(char);
      if (bufIsChinese === null || isChinese === bufIsChinese) {
        buf += char;
        bufIsChinese = isChinese;
      } else {
        segments.push({ text: buf, isChinese: bufIsChinese });
        buf = char;
        bufIsChinese = isChinese;
      }
    }
    if (buf) segments.push({ text: buf, isChinese: bufIsChinese });
    return segments;
  }

  function containsChinese(text) {
    return CHINESE_RE.test(text);
  }

  const api = { CHINESE_RE, segmentText, containsChinese };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CHINESE_TEXT_SEGMENTS = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
