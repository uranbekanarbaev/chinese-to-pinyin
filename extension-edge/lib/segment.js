/* Greedy longest-match Chinese word segmenter using CDICT */
// eslint-disable-next-line
window.segmentChinese = function(text) {
  if (!window.CDICT || !text) return Array.from(text || '');
  const results = [];
  let i = 0;
  const MAX_WORD = 6; // max chars in a dictionary entry
  while (i < text.length) {
    let matched = null;
    // Try longest match first
    for (let len = Math.min(MAX_WORD, text.length - i); len >= 1; len--) {
      const chunk = text.slice(i, i + len);
      if (window.CDICT[chunk] !== undefined) {
        matched = chunk;
        break;
      }
    }
    if (matched) {
      results.push(matched);
      i += matched.length;
    } else {
      results.push(text[i]);
      i++;
    }
  }
  return results;
};
