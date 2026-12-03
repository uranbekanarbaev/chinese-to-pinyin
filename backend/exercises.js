const { DEFAULT_EXERCISES } = require('./data');
const MODES = new Set(['pinyin', 'characters', 'meaning', 'listen', 'speak']);
function normalizePinyin(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[1-5]/g, '').replace(/[üv]/g, 'u').replace(/[^a-z]/g, ''); }
// Tone-number support: lets an answer like "wo3 xihuan1 ni3" be graded against the real tones,
// instead of the digits being silently stripped (which would accept any wrong tone as correct).
const TONE_OF = { 'ā':1,'á':2,'ǎ':3,'à':4, 'ē':1,'é':2,'ě':3,'è':4, 'ī':1,'í':2,'ǐ':3,'ì':4, 'ō':1,'ó':2,'ǒ':3,'ò':4, 'ū':1,'ú':2,'ǔ':3,'ù':4, 'ǖ':1,'ǘ':2,'ǚ':3,'ǜ':4 };
const BASE_OF = { 'ā':'a','á':'a','ǎ':'a','à':'a', 'ē':'e','é':'e','ě':'e','è':'e', 'ī':'i','í':'i','ǐ':'i','ì':'i', 'ō':'o','ó':'o','ǒ':'o','ò':'o', 'ū':'u','ú':'u','ǔ':'u','ù':'u', 'ǖ':'v','ǘ':'v','ǚ':'v','ǜ':'v' };
function syllableToNumbered(syllable) {
  if (!/\p{L}/u.test(syllable)) return syllable; // digits or punctuation between syllables stay as they are
  let tone = 5, letters = '';
  for (const ch of syllable.toLowerCase()) { if (BASE_OF[ch]) { letters += BASE_OF[ch]; tone = TONE_OF[ch]; } else if (/[a-z]/.test(ch)) letters += ch; }
  return letters + tone;
}
// The same pinyin the three ways a learner may write it — all of which isCorrect accepts:
// with tone marks, with tone numbers (5 = neutral), and with no tones at all.
const stripTones = token => token.normalize('NFD').replace(/[\u0300\u0301\u0304\u030c]/g, '').normalize('NFC');
function pinyinVariants(pinyin) {
  const tokens = String(pinyin || '').trim().split(/\s+/).filter(Boolean);
  return {
    marks: tokens.join(' '),
    numbers: tokens.map(token => syllableToNumbered(token).replace(/v/g, '\u00fc')).join(' '),
    plain: tokens.map(stripTones).join(' '),
  };
}
function pinyinToNumbered(pinyin) { return String(pinyin || '').trim().split(/\s+/).filter(Boolean).map(syllableToNumbered).join(''); }
function normalizeNumbered(s) { return String(s || '').toLowerCase().replace(/ü/g, 'v').replace(/0/g, '5').replace(/[^a-z0-9]/g, ''); }
function isCorrect(mode, answer, exercise) {
  const a = String(answer || '').trim();
  if (!a) return false;
  if (mode === 'pinyin' || mode === 'listen' || mode === 'speak') {
    if (a === exercise.text) return true;
    // If the learner included tone digits, grade the tones for real instead of ignoring them.
    if (/\d/.test(a)) return normalizeNumbered(a) === normalizeNumbered(pinyinToNumbered(exercise.pinyin));
    return normalizePinyin(a) === normalizePinyin(exercise.pinyin);
  }
  if (mode === 'characters') return a === exercise.text;
  if (mode === 'meaning') {
    const norm = x => x.toLowerCase().replace(/[^a-z ]/g, '').trim();
    return exercise.meaning.split(/[;,]/).some(part => norm(part) === norm(a));
  }
  return false;
}
function chooseExercise(saved, attempts, mode, now = Date.now(), random = Math.random) {
  if (!MODES.has(mode)) throw new Error('Unsupported exercise mode');
  const suitable = [...DEFAULT_EXERCISES, ...saved].filter(item => {
    if (mode === 'meaning') return item.meaning && !/unavailable|could not|not supported/i.test(item.meaning);
    return item.pinyin;
  });
  // Saved entries override matching defaults, while the 30 defaults always remain available.
  const pool = [...new Map(suitable.map(item => [item.text, item])).values()];
  const weighted = pool.map(item => {
    const relevant = attempts.filter(a => a.text === item.text);
    const wrong = relevant.filter(a => !a.correct).length;
    const right = relevant.length - wrong;
    const latest = Math.max(0, ...relevant.map(a => a.created_at || 0));
    const recentPenalty = now - latest < 60_000 && pool.length > 1 ? 0 : 1;
    return { item, weight: Math.max(0.2, (1 + wrong * 3) / (1 + right)) * recentPenalty };
  });
  const total = weighted.reduce((s, row) => s + row.weight, 0);
  let value = Math.max(0, Math.min(0.999999, random())) * total;
  for (const row of weighted) { value -= row.weight; if (value < 0) return { ...row.item, mode }; }
  return { ...weighted[weighted.length - 1].item, mode };
}
module.exports = { MODES, normalizePinyin, pinyinToNumbered, pinyinVariants, isCorrect, chooseExercise };
