/* CTPZhuyin — pinyin syllable → Zhuyin (Bopomofo).
   CTPZhuyin.fromPinyin('nǐ') → 'ㄋㄧˇ'    ('ma5' → '˙ㄇㄚ', 'zhi1' → 'ㄓ', 'yue4' → 'ㄩㄝˋ')
   Accepts tone marks, tone numbers or no tone (no tone = first tone, written without a mark). */
(function (root) {
  'use strict';
  const MARKS = { 'ā': ['a', 1], 'á': ['a', 2], 'ǎ': ['a', 3], 'à': ['a', 4], 'ē': ['e', 1], 'é': ['e', 2], 'ě': ['e', 3], 'è': ['e', 4], 'ī': ['i', 1], 'í': ['i', 2], 'ǐ': ['i', 3], 'ì': ['i', 4], 'ō': ['o', 1], 'ó': ['o', 2], 'ǒ': ['o', 3], 'ò': ['o', 4], 'ū': ['u', 1], 'ú': ['u', 2], 'ǔ': ['u', 3], 'ù': ['u', 4], 'ǖ': ['v', 1], 'ǘ': ['v', 2], 'ǚ': ['v', 3], 'ǜ': ['v', 4], 'ü': ['v', 0] };
  const INITIALS = { b: 'ㄅ', p: 'ㄆ', m: 'ㄇ', f: 'ㄈ', d: 'ㄉ', t: 'ㄊ', n: 'ㄋ', l: 'ㄌ', g: 'ㄍ', k: 'ㄎ', h: 'ㄏ', j: 'ㄐ', q: 'ㄑ', x: 'ㄒ', zh: 'ㄓ', ch: 'ㄔ', sh: 'ㄕ', r: 'ㄖ', z: 'ㄗ', c: 'ㄘ', s: 'ㄙ' };
  const FINALS = { a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ', an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', er: 'ㄦ', i: 'ㄧ', ia: 'ㄧㄚ', io: 'ㄧㄛ', ie: 'ㄧㄝ', iao: 'ㄧㄠ', iou: 'ㄧㄡ', ian: 'ㄧㄢ', in: 'ㄧㄣ', iang: 'ㄧㄤ', ing: 'ㄧㄥ', iong: 'ㄩㄥ', u: 'ㄨ', ua: 'ㄨㄚ', uo: 'ㄨㄛ', uai: 'ㄨㄞ', uei: 'ㄨㄟ', uan: 'ㄨㄢ', uen: 'ㄨㄣ', uang: 'ㄨㄤ', ueng: 'ㄨㄥ', ong: 'ㄨㄥ', v: 'ㄩ', ve: 'ㄩㄝ', van: 'ㄩㄢ', vn: 'ㄩㄣ', ê: 'ㄝ' };
  // spelled with y / w when there is no initial
  const ZERO = { yi: 'i', ya: 'ia', yo: 'io', ye: 'ie', yao: 'iao', you: 'iou', yan: 'ian', yin: 'in', yang: 'iang', ying: 'ing', yong: 'iong', wu: 'u', wa: 'ua', wo: 'uo', wai: 'uai', wei: 'uei', wan: 'uan', wen: 'uen', wang: 'uang', weng: 'ueng', yu: 'v', yue: 've', yuan: 'van', yun: 'vn' };
  const TONE_MARK = { 1: '', 2: 'ˊ', 3: 'ˇ', 4: 'ˋ', 5: '' };
  const SPECIAL_I = new Set(['zh', 'ch', 'sh', 'r', 'z', 'c', 's']);   // zhi chi shi ri zi ci si: the "i" is not written

  function split(syllable) {
    let letters = '', tone = 0;
    for (const ch of String(syllable).toLowerCase()) {
      const m = MARKS[ch];
      if (m) { letters += m[0]; if (m[1]) tone = m[1]; }
      else if (/[1-5]/.test(ch)) tone = Number(ch);
      else if (ch === 'ü') letters += 'v'; else if (/[a-zê]/.test(ch)) letters += ch;
    }
    return { letters, tone };
  }

  function fromPinyin(syllable) {
    const { letters, tone } = split(syllable);
    if (!letters) return syllable;
    let initial = '', final = '';
    if (ZERO[letters]) final = ZERO[letters];
    else {
      const two = letters.slice(0, 2);
      initial = INITIALS[two] ? two : INITIALS[letters[0]] ? letters[0] : '';
      final = letters.slice(initial.length);
      if ('jqx'.includes(initial) && initial && final[0] === 'u') final = 'v' + final.slice(1);   // ju qu xu are written with ü
      if (initial && /^(iu)$/.test(final)) final = 'iou'; else if (initial && final === 'ui') final = 'uei'; else if (initial && final === 'un') final = 'uen';
      if (initial === 'y' || initial === 'w') return syllable;
      if (final === 'iu') final = 'iou'; else if (final === 'ui') final = 'uei'; else if (final === 'un') final = 'uen';
      if (initial && final === 'vn') final = 'vn';
    }
    if (!final && letters === 'er') final = 'er';
    if (!initial && !final) return syllable;
    let out = (initial ? INITIALS[initial] : '');
    if (initial && final === 'i' && SPECIAL_I.has(initial)) { /* zhi chi shi ri zi ci si: the vowel is not written */ }
    else if (FINALS[final]) out += FINALS[final];
    else return syllable;                      // not a Mandarin syllable (an unknown spelling is returned as it came)
    return tone === 5 ? '˙' + out : out + (TONE_MARK[tone] || '');
  }

  const api = { fromPinyin };
  root.CTPZhuyin = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
