/* CTPKind.classify(text) → { kind: 'chinese' | 'pinyin' | 'english' | 'none', ambiguous }
   What the letters in a box look like, so the popup can offer to move them to the box that fits:
     chinese  any Chinese character
     pinyin   every word can be cut into the 411 pinyin syllables (nihao, ni hao, nǐ hǎo, ni3 hao3)
     english  Latin letters that are not pinyin (hello, thank you)
     none     empty, digits only, one letter, another script
   `ambiguous` is set for pinyin written without tones that is also an ordinary English word (he, you, can, man, banana, or any three letters):
   the popup then offers both. Needs PinyinIME (lib/pinyin-ime.js) for the syllable list. Nothing leaves the device. */
(() => {
  const HAN = /[㐀-鿿豈-﫿]/;
  const TONE_MARK = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/i;
  const TONE_DIGITS = /^(?:[a-zü]+[1-5])+$/i;
  const OTHER_SCRIPT = /[^\u0000-ɏḀ-ỿ -⁯\s]/;
  // ordinary English words that are also pinyin syllables: without tones they are as likely English as pinyin
  const ENGLISH_LIKELY = new Set(['a', 'an', 'he', 'she', 'you', 'me', 'can', 'man', 'men', 'long', 'ban', 'pan', 'pin', 'ran', 'tan', 'bin', 'ping', 'ring', 'sang', 'bang', 'hang', 'lie', 'die', 'pie', 'tie', 'china', 'banana', 'panama']);
  let syllables = null;
  const syllableSet = () => syllables || (self.PinyinIME && self.PinyinIME.SYLLABLES ? (syllables = new Set(self.PinyinIME.SYLLABLES)) : null);
  const base = word => word.toLowerCase().replace(/[ǖǘǚǜü]/g, 'v').normalize('NFD').replace(/[̀-ͯ]/g, '');
  function segmentable(letters, set) {                    // can the letters be cut into syllables, left to right
    const reach = new Array(letters.length + 1).fill(false); reach[0] = true;
    for (let i = 0; i < letters.length; i++) if (reach[i]) for (let n = 1; n <= 6 && i + n <= letters.length; n++) if (set.has(letters.slice(i, i + n))) reach[i + n] = true;
    return reach[letters.length];
  }
  function classify(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return { kind: 'none' };
    if (HAN.test(t)) return { kind: 'chinese' };
    if (OTHER_SCRIPT.test(t.replace(/[’‘“”–—…]/g, ''))) return { kind: 'none' };
    if ((t.match(/\p{L}/gu) || []).length < 2) return { kind: 'none' };
    const words = t.split(/[\s'’\-]+/).map(w => w.replace(/^[.,!?;:"()]+|[.,!?;:"()]+$/g, '')).filter(Boolean);
    const set = syllableSet();
    if (!words.length || !set) return { kind: 'none' };
    let tones = false, all = true;
    for (const word of words) {
      tones = tones || TONE_MARK.test(word) || TONE_DIGITS.test(word);
      const letters = base(word).replace(/[1-5]/g, '');
      if (!/^[a-z]+$/.test(letters) || !segmentable(letters, set)) { all = false; break; }
    }
    if (!all) return { kind: 'english' };
    const spaced = t.toLowerCase().split(/\s+/).map(w => w.replace(/^[.,!?;:"()]+|[.,!?;:"()]+$/g, ''));
    return { kind: 'pinyin', ambiguous: !tones && (spaced.every(w => ENGLISH_LIKELY.has(w)) || (spaced.length === 1 && spaced[0].length <= 3)) };
  }
  self.CTPKind = { classify };
})();
