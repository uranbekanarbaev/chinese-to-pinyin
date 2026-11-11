// English text → phonemes for the packaged English voice (a Piper VITS model, which was trained on espeak-ng phonemes).
// The runtime has no espeak-ng, so the words are looked up in the CMU Pronouncing Dictionary (BSD licence, speech/models/tts-en/cmudict.txt)
// and their ARPAbet sounds are written as the IPA symbols the model knows. Numbers are spelled out first; a word that is not in
// the dictionary is cut at a common ending (s, ed, ing, ly …) or, failing that, spelled letter by letter.
// importScripts('en-g2p.js') → self.CTPEnglish = { load(dictionaryText), phonemes(text, tokenIds) → number[] (codepoints) }
(function () {
  const dict = new Map();
  const IPA = {
    AA: 'ɑː', AE: 'æ', AH: 'ʌ', AO: 'ɔː', AW: 'aʊ', AY: 'aɪ', EH: 'ɛ', ER: 'ɜː', EY: 'eɪ', IH: 'ɪ', IY: 'iː', OW: 'oʊ', OY: 'ɔɪ', UH: 'ʊ', UW: 'uː',
    B: 'b', CH: 'tʃ', D: 'd', DH: 'ð', F: 'f', G: 'ɡ', HH: 'h', JH: 'dʒ', K: 'k', L: 'l', M: 'm', N: 'n', NG: 'ŋ', P: 'p', R: 'ɹ', S: 's', SH: 'ʃ', T: 't', TH: 'θ', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ',
  };
  const VOWELS = new Set(['AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW']);
  function ipaOf(arpabet) {
    let out = '';
    for (const symbol of arpabet.split(' ')) {
      const m = /^([A-Z]+)([012])?$/.exec(symbol);
      if (!m) continue;
      const base = m[1], stress = m[2];
      if (!VOWELS.has(base)) { out += IPA[base] || ''; continue; }
      if (stress === '1') out += 'ˈ'; else if (stress === '2') out += 'ˌ';
      if (base === 'AH') out += stress === '0' ? 'ə' : 'ʌ';
      else if (base === 'ER') out += stress === '0' ? 'ɚ' : 'ɜː';
      else out += IPA[base];
    }
    return out;
  }
  const LETTERS = { a: 'eɪ', b: 'biː', c: 'siː', d: 'diː', e: 'iː', f: 'ɛf', g: 'dʒiː', h: 'eɪtʃ', i: 'aɪ', j: 'dʒeɪ', k: 'keɪ', l: 'ɛl', m: 'ɛm', n: 'ɛn', o: 'oʊ', p: 'piː', q: 'kjuː', r: 'ɑːɹ', s: 'ɛs', t: 'tiː', u: 'juː', v: 'viː', w: 'dʌbəljuː', x: 'ɛks', y: 'waɪ', z: 'ziː' };
  const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  function below1000(n) {
    const words = [];
    if (n >= 100) { words.push(ONES[Math.floor(n / 100)], 'hundred'); n %= 100; }
    if (n >= 20) { words.push(TENS[Math.floor(n / 10)]); n %= 10; if (n) words.push(ONES[n]); } else if (n || !words.length) words.push(ONES[n]);
    return words;
  }
  function spell(n) {
    if (n === 0) return ['zero'];
    const words = [], scales = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
    for (const [size, name] of scales) { if (n >= size) { words.push(...below1000(Math.floor(n / size)), name); n %= size; } }
    if (n) words.push(...below1000(n));
    return words;
  }
  function numbersToWords(text) {
    return text.replace(/(\d[\d,]*)(?:\.(\d+))?\s*(%)?/g, (all, whole, fraction, percent) => {
      const n = Number(whole.replace(/,/g, ''));
      if (!isFinite(n) || n >= 1e12) return ' ' + whole.replace(/[^\d]/g, '').split('').map(d => ONES[+d]).join(' ') + ' ';
      let words = spell(n);
      if (fraction) words = words.concat(['point'], fraction.split('').map(d => ONES[+d]));
      if (percent) words.push('percent');
      return ' ' + words.join(' ') + ' ';
    });
  }
  function load(text) {
    dict.clear();
    for (const line of text.split('\n')) {
      if (!line || line.charCodeAt(0) === 59) continue;      // ';' comment
      const space = line.indexOf(' ');
      if (space < 0) continue;
      let word = line.slice(0, space);
      if (word.endsWith(')')) continue;                         // second and later pronunciations of a word
      if (!dict.has(word)) dict.set(word, line.slice(space + 1).trim());
    }
    return dict.size;
  }
  function ipaForWord(word) {
    const hit = dict.get(word);
    if (hit) return ipaOf(hit);
    for (const [suffix, add] of [["'s", 'z'], ['s', 'z'], ['es', 'ɪz'], ['ed', 'd'], ['d', 'd'], ['ing', 'ɪŋ'], ['ly', 'li'], ['er', 'ɚ']]) {
      if (word.length > suffix.length + 2 && word.endsWith(suffix)) {
        const stem = word.slice(0, -suffix.length), found = dict.get(stem) || dict.get(stem + 'e') || (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2] ? dict.get(stem.slice(0, -1)) : null);
        if (found) return ipaOf(found) + add;
      }
    }
    return word.split('').map(c => LETTERS[c] || '').filter(Boolean).join(' ');
  }
  // Small everyday words are said weakly in running speech: the dictionary's stress mark would make every "is" and "of" stand out.
  const WEAK = new Set("a an the to and or but of in on at for with from by as is am are was were be been has have had do does did will would can could should shall i you he she it we they me him her us them my your his our their that this there".split(' '));
  const PUNCT = /[,.!?;:\-]/;
  function phonemeString(text) {
    const words = numbersToWords(String(text)).toLowerCase().replace(/[‘’]/g, "'").match(/[a-z]+(?:'[a-z]+)*|[,.!?;:\-]/g) || [];
    let out = '';
    for (const w of words) {
      if (PUNCT.test(w)) { out += w; continue; }
      let ipa = ipaForWord(w);
      if (WEAK.has(w)) ipa = ipa.replace(/ˈ/g, '');
      if (ipa) out += (out && !PUNCT.test(out[out.length - 1]) ? ' ' : (out ? ' ' : '')) + ipa;
    }
    return out.trim();
  }
  // Every symbol the model does not know is dropped; the model's own symbol table comes from tokens.txt.
  function phonemes(text, known) {
    const result = [];
    for (const ch of phonemeString(text)) { const code = ch.codePointAt(0); if (!known || known.has(code)) result.push(code); }
    return result;
  }
  self.CTPEnglish = { load, phonemes, phonemeString, size: () => dict.size };
})();
