/* CTPLexicon — parses vendor/lexicon.js (self.CTP_LEXICON) once for everyone who needs the word list.

   CTPLexicon.entries()  → [{ word, syllables:['nǐ','hǎo'], cost }]   (lower cost = more common word; multi-character words carry a margin, see parse())
   Sandhi is taken out (一 is yī, 不 is bù here): tones of 一/不 depend on the next syllable, and a person
   typing "yi1 xia4" means the dictionary tone. */
(function (root) {
  'use strict';
  let cache = null;
  const BASE = { 'yí': 'yī', 'yì': 'yī', 'bú': 'bù' };

  function parse(text) {
    const rows = String(text || '').split('\n').map(line => line.split('|')).filter(row => row[0]);
    // main reading of each character: the cheapest single-character entry
    const main = new Map(), mainCost = new Map();
    for (const [word, pinyin, cost] of rows) {
      if (Array.from(word).length !== 1 || !pinyin) continue;
      const c = Number(cost) || 300;
      if (!mainCost.has(word) || c < mainCost.get(word)) { mainCost.set(word, c); main.set(word, pinyin); }
    }
    const out = [];
    for (const [word, pinyin, cost] of rows) {
      const chars = Array.from(word);
      let syllables;
      if (pinyin) syllables = pinyin.split(' ');
      else { syllables = chars.map(ch => main.get(ch)); if (syllables.some(s => !s)) continue; }
      if (syllables.length !== chars.length && !/er$/.test(word)) { /* erhua words may differ; keep what the data says */ }
      syllables = syllables.map((s, k) => ((chars[k] === '一' || chars[k] === '不') && BASE[s]) || s);
      // A longer word must beat its parts by a margin, or accidental compounds (我市 = "our city") win over 我 + 是.
      // Words of the HSK lists (self.CTP_HSK, when loaded) are the ones a learner means: they get a head start (再见, not 在建).
      const size = chars.length, level = (root.CTP_HSK && root.CTP_HSK[word]) || 0;
      out.push({ word, syllables, cost: (Number(cost) || 300) + (size > 1 ? 70 + 10 * (size - 2) : 0) - (level && size > 1 ? 100 : 0) });
    }
    return out;
  }

  function entries() {
    if (!cache) cache = parse(root.CTP_LEXICON);
    return cache;
  }
  const api = { parse, entries, reset() { cache = null; } };
  root.CTPLexicon = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
