/* CTPEnglish — English word or phrase → Chinese words (same lookup as the English-to-pinyin page of the site).
     CTPEnglish.build(CTP_GLOSS)                       builds the index (once)
     CTPEnglish.lookup('thank you', {phrases, level, cost, limit})  → [word…] best first
   `phrases`: CTP_PHRASES (common phrases, checked by hand: "thank you" → 谢谢). `level(word)`: HSK level or 0. `cost(word)`: how common the word is
   (lower = more common). Best first: phrases, then a meaning that is the query, frequent / HSK / plain meanings before rare or qualified ones. */
(function (root) {
  'use strict';
  const clean = text => String(text || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/^(to|a|an|the)\s+/, '').replace(/[^a-z0-9' -]/g, ' ').replace(/\s+/g, ' ').trim();
  const normalizePhrase = value => String(value || '').toLowerCase().replace(/[’']/g, '').replace(/\bim\b/g, 'i am').replace(/\byoure\b/g, 'you are').replace(/\bdont\b/g, 'do not').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  let reverse = null, source = null;
  function build(gloss) {
    source = gloss || {};
    reverse = new Map();
    for (const [word, text] of Object.entries(source)) {
      const seen = new Set();
      String(text).split(/[;,]/).forEach((sense, order) => {
        const key = clean(sense);
        if (!key || seen.has(key)) return;
        seen.add(key);
        const entry = { word, order, qualified: /\(/.test(sense) };
        const list = reverse.get(key); if (list) list.push(entry); else reverse.set(key, [entry]);
      });
    }
    return reverse.size;
  }
  const isBuilt = () => reverse !== null;
  const meaning = word => String((source && source[word]) || '').replace(/…$/, '').split(';').map(s => s.trim()).filter(Boolean).slice(0, 3).join('; ');
  function lookup(query, options = {}) {
    const limit = options.limit || 10, level = options.level || (() => 0), cost = options.cost || (() => 420), out = [];
    const said = options.phrases && options.phrases[normalizePhrase(query)];
    if (said) said.forEach(word => out.push(word));
    const q = clean(query);
    if (!q || !reverse) return out.slice(0, limit);
    const hits = new Map();
    const add = (list, rank) => {
      for (const { word, order, qualified } of list) {
        const lvl = level(word), size = Array.from(word).length;
        const score = rank * 1000 + order * 150 + cost(word) + size * 12 + (qualified ? 90 : 0) + (lvl ? -420 + lvl * 45 : 0) + (size === 1 && !lvl ? 120 : 0);
        if (!hits.has(word) || hits.get(word) > score) hits.set(word, score);
      }
    };
    if (reverse.has(q)) add(reverse.get(q), 0);
    if (q.endsWith('s') && reverse.has(q.slice(0, -1))) add(reverse.get(q.slice(0, -1)), 1);
    if (hits.size < 6) for (const [key, list] of reverse) if (key !== q && (key.startsWith(q + ' ') || key.endsWith(' ' + q))) add(list, 2);
    if (hits.size < 6 && q.length > 2) for (const [key, list] of reverse) if (key !== q && key.includes(q)) add(list, 3);
    for (const [word] of [...hits.entries()].sort((a, b) => a[1] - b[1])) if (!out.includes(word)) out.push(word);
    return out.slice(0, limit);
  }
  const api = { build, lookup, isBuilt, meaning };
  root.CTPEnglish = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
