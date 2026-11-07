/* CTPReadings — how Chinese text is read and cut into words.

   segment(text)      Cuts the text into words with a frequency word list (vendor/lexicon.js, loaded
                      with load()). Until the list is loaded every hanzi is its own "word".
   syllables(text,o)  One reading per character, read by pinyin-pro over the WHOLE text (so 一/不 sandhi
                      and most polyphones are right) and then corrected by the rules below: the
                      polyphones pinyin-pro gets wrong in context (行长, 长得, 还钱, 跑得快, 数一数 …).
   analyze(text,o)    Words with their pinyin, English gloss slot, and which characters have more than
                      one reading (so the page can let a person pick).
   alternatives(ch)   Every reading of one character.

   Each correction is a plain table entry or a short rule, and each has a test in tests/readings.test.js. */
(function (root) {
  'use strict';

  const HANZI = /[㐀-鿿豈-﫿]/u;
  const MAX_WORD = 9;

  // ── tone-mark helpers (the tables hold tone marks; the page may want numbers or plain letters) ──
  const MARKS = { 'ā': ['a', 1], 'á': ['a', 2], 'ǎ': ['a', 3], 'à': ['a', 4], 'ē': ['e', 1], 'é': ['e', 2], 'ě': ['e', 3], 'è': ['e', 4], 'ī': ['i', 1], 'í': ['i', 2], 'ǐ': ['i', 3], 'ì': ['i', 4], 'ō': ['o', 1], 'ó': ['o', 2], 'ǒ': ['o', 3], 'ò': ['o', 4], 'ū': ['u', 1], 'ú': ['u', 2], 'ǔ': ['u', 3], 'ù': ['u', 4], 'ǖ': ['ü', 1], 'ǘ': ['ü', 2], 'ǚ': ['ü', 3], 'ǜ': ['ü', 4] };
  function convertSyllable(syllable, toneType) {
    if (toneType === 'symbol' || !syllable) return syllable;
    if (toneType === 'zhuyin') return root.CTPZhuyin ? root.CTPZhuyin.fromPinyin(syllable) : syllable;
    let tone = 5, letters = '';
    for (const ch of syllable) { const m = MARKS[ch]; if (m) { letters += m[0]; tone = m[1]; } else letters += ch; }
    return toneType === 'none' ? letters : letters + tone;
  }
  const toneOf = syllable => { for (const ch of syllable) if (MARKS[ch]) return MARKS[ch][1]; return 5; };
  const stripTones = syllable => convertSyllable(syllable, 'none');

  // ── word list ───────────────────────────────────────────────────────────────────────────────────
  let lexicon = null;                       // Map word → { readings: [pinyin…], cost }
  function load(entries) {
    const map = new Map();
    for (const { word, syllables, cost } of entries) {
      const entry = map.get(word);
      if (entry) entry.readings.push(syllables.join(' ')); else map.set(word, { readings: [syllables.join(' ')], cost });
    }
    lexicon = map;
    addWords(OVERRIDE_WORDS.concat(TITLE_WORDS), 250);
    return map.size;
  }
  // Extra words that only help cutting the text (no reading needed: pinyin-pro reads the whole text).
  function addWords(words, cost) {
    if (!lexicon) lexicon = new Map();
    for (const word of words) if (Array.from(word).length > 1 && !lexicon.has(word)) lexicon.set(word, { readings: [], cost });
  }
  const isLoaded = () => lexicon !== null;
  const lexiconEntries = () => lexicon;

  const PP = () => root.PinyinPro;

  // ── 1. WORD OVERRIDES: compounds pinyin-pro reads wrongly. Tone marks, one syllable per character. ──
  const WORD_READINGS = Object.create(null);
  const define = (pinyin, words) => {
    for (const word of words.split(' ')) {
      if (pinyin.split(' ').length !== Array.from(word).length) throw new Error('override has the wrong number of syllables: ' + word);
      WORD_READINGS[word] = pinyin;
    }
  };
  define('ma', '嗎'); define('me', '麼'); define('me', '么');          // traditional 嗎 / 麼 are the particles ma / me
  define('zhǎng de', '长得');                                   // 长得很高 / 长得很漂亮: grows / looks
  define('zhǎng dà', '长大');
  define('zhǎng chū', '长出');
  define('zhǎng chéng', '长成');
  define('zhǎng gāo', '长高');
  define('zhǎng dà chéng rén', '长大成人');
  define('huán qián', '还钱'); define('huán kuǎn', '还款'); define('huán zhài', '还债'); define('huán shū', '还书');
  define('huán gěi', '还给'); define('huán qīng', '还清'); define('huán dài', '还贷'); define('huán yuán', '还原');
  define('huán lǐ', '还礼'); define('huán jià', '还价'); define('huán shǒu', '还手'); define('huán zuǐ', '还嘴');
  define('huán běn', '还本'); define('huán zhàng', '还账'); define('huán huí', '还回');
  define('guī huán', '归还'); define('cháng huán', '偿还'); define('tuì huán', '退还'); define('jiāo huán', '交还');
  define('sòng huán', '送还'); define('fǎn huán', '返还'); define('fù huán', '付还'); define('fèng huán', '奉还');
  define('shǔ yi shǔ', '数一数'); define('shǔ bu qīng', '数不清'); define('shǔ de qīng', '数得清'); define('shǔ shu', '数数');
  define('zhòng huā', '种花'); define('zhòng shù', '种树'); define('zhòng dì', '种地'); define('zhòng cài', '种菜');
  define('zhòng zhí', '种植'); define('zhòng liáng shi', '种粮食');
  define('děi qù', '得去'); define('děi zǒu', '得走'); define('děi mǎi', '得买'); define('děi zuò', '得做');
  define('děi zhù yì', '得注意');
  // 行 háng: line, trade, rank (排行榜, 行情, 行家 …); 倒 dào: pour, reverse; 空 kòng: free time; 切 qiē: cut; 系 jì: tie;
  // 冲 chòng: towards; 缝 féng: sew; 舍 shě: give up; 撒 sǎ: scatter; 炸 zhá: deep-fry; 盛 chéng: fill a bowl; 鲜 xiǎn in 朝鲜.
  define('pái háng', '排行'); define('pái háng bǎng', '排行榜'); define('háng qíng', '行情'); define('háng jiā', '行家'); define('háng huà', '行话');
  define('dào chē', '倒车'); define('dào shuǐ', '倒水'); define('dào chá', '倒茶'); define('dào jiǔ', '倒酒'); define('dào shì', '倒是');
  define('dào tuì', '倒退'); define('dào lì', '倒立'); define('dào yǐng', '倒影'); define('dào rù', '倒入'); define('dào lā jī', '倒垃圾');
  define('yǒu kòng', '有空'); define('méi kòng', '没空'); define('kòng xián', '空闲'); define('kòng quē', '空缺'); define('chōu kòng', '抽空'); define('kòng bái', '空白');
  define('qiē cài', '切菜'); define('qiē kāi', '切开'); define('qiē duàn', '切断'); define('qiē chéng', '切成'); define('qiē piàn', '切片'); define('qiē ròu', '切肉');
  define('qiē sī', '切丝'); define('qiē suì', '切碎'); define('qiē chú', '切除');
  define('jì xié dài', '系鞋带'); define('jì ān quán dài', '系安全带'); define('jì wéi jīn', '系围巾'); define('jì kòu zi', '系扣子'); define('jì yāo dài', '系腰带');
  define('chòng zhe', '冲着'); define('féng yī fu', '缝衣服'); define('féng bǔ', '缝补'); define('féng rèn', '缝纫'); define('féng hé', '缝合'); define('féng zhēn', '缝针');
  define('shě qì', '舍弃'); define('qǔ shě', '取舍'); define('shě bu de', '舍不得');
  define('sǎ zhǒng', '撒种'); define('sǎ yán', '撒盐'); define('sǎ bō', '撒播'); define('sǎ luò', '撒落'); define('sǎ shuǐ', '撒水');
  define('zhá jī', '炸鸡'); define('zhá yú', '炸鱼'); define('zhá shǔ tiáo', '炸薯条'); define('zhá wán zi', '炸丸子'); define('zhá chūn juǎn', '炸春卷');
  define('chéng fàn', '盛饭'); define('chéng tāng', '盛汤'); define('chéng cài', '盛菜');
  define('cháo xiǎn', '朝鲜'); define('jīn zhāo', '今朝');
  define('dí shì', '的士'); define('dí què', '的确'); define('yǒu dì fàng shǐ', '有的放矢');
  define('lǐ fà', '理发'); define('lǐ fà diàn', '理发店'); define('lǐ fà shī', '理发师');
  define('zēng guó fān', '曾国藩'); define('zēng guó quán', '曾国荃'); define('zēng zǐ', '曾子'); define('chóng shī dào', '种师道'); define('jǐ xiǎo lán', '纪晓岚');
  define('huà luó gēng', '华罗庚'); define('rén zhì qiáng', '任志强'); define('rén xián qí', '任贤齐'); define('shàn xióng xìn', '单雄信'); define('bó yī bō', '薄一波');
  define('shǔ yī shǔ èr', '数一数二'); define('yí fà qiān jūn', '一发千钧');
  define('bēi zhe shū bāo', '背着书包'); define('bēi zhe hái zi', '背着孩子'); define('bēi bāo', '背包');
  define('zài tǐ', '载体'); define('chéng zài', '承载'); define('zhuāng zài', '装载'); define('mǎn zài', '满载'); define('zài zhòng', '载重'); define('zài kè', '载客');
  define('yùn zài', '运载'); define('dā zài', '搭载'); define('zài gē zài wǔ', '载歌载舞'); define('fù diào', '复调');
  define('wéi shǒu', '为首'); define('wéi lì', '为例'); define('wéi zhǐ', '为止'); define('wéi qī', '为期'); define('wéi nán', '为难'); define('wéi rén', '为人');
  define('wéi zhǔ', '为主'); define('wéi zhǔn', '为准'); define('wéi běn', '为本'); define('wéi shí', '为时'); define('wéi xiàn', '为限'); define('wéi wǔ', '为伍');
  // Words with a neutral tone that pinyin-pro reads in full tones (the HSK table in readings-hsk.js covers the rest).
  define('hé qi', '和气'); define('dī fang', '提防');
  define('xiū xi', '休息'); define('yī fu', '衣服'); define('zhàng fu', '丈夫'); define('gǔ tou', '骨头'); define('mù tou', '木头'); define('mán tou', '馒头');
  define('wén zi', '蚊子'); define('jià qian', '价钱'); define('dài fu', '大夫'); define('zuǐ ba', '嘴巴'); define('ěr duo', '耳朵');
  define('bó zi', '脖子'); define('gē bo', '胳膊'); define('yī shang', '衣裳'); define('liū da', '溜达'); define('liáng kuai', '凉快'); define('shū tan', '舒坦');
  define('lì suo', '利索'); define('zhāo hu', '招呼'); define('zhāo pai', '招牌'); define('chāi shi', '差事'); define('tou fa', '头发'); define('tóu fa', '头发');
  const OVERRIDE_WORDS = Object.keys(WORD_READINGS).sort((a, b) => Array.from(b).length - Array.from(a).length);

  // Standard readings of whole words (readings-hsk.js: neutral tones such as bāo zi, dōng xi, and corrections such as
  // 理发 lǐ fà). Used only where the word list cuts the text at exactly that word, so 东西 inside 东西方 is untouched.
  const UNIT_READINGS = Object.create(null);
  // the words to look for in the text, longest first (sorted once, not for every text)
  const unitCache = {};
  const unitWords = longOnly => unitCache[longOnly] || (unitCache[longOnly] = Object.keys(UNIT_READINGS).filter(w => !longOnly || Array.from(w).length >= 3).sort((a, b) => b.length - a.length));
  function addUnitReadings(table) {
    unitCache.true = unitCache.false = null;
    for (const word of Object.keys(table)) {
      if (table[word].split(' ').length !== Array.from(word).length) continue;
      UNIT_READINGS[word] = table[word];
    }
  }

  // 长 is zhǎng after the name of a post: 行长 háng zhǎng, 校长, 市长 …
  const TITLE_HEADS = Array.from('行校市部局班院队组村厂会社馆站所科处厅省县团营连排师军首家船机店乡区室园台总副');
  const TITLE_WORDS = TITLE_HEADS.map(head => head + '长');

  // 得 is "de" between a verb or adjective and its complement (跑得快, 唱得好听, 吃得下). It is "dé" only inside
  // words such as 得到, 获得, 值得, which are in the word list. So a 得 after a character that is not inside such a
  // word becomes "de" — except in 得到 / 得出 / 得知 …, which stay "dé" (děi, "must", is in the table above).
  const DE_STAYS = /^[到出知以意分奖罪益体当失救胜逞空便名力手]/;
  // Who is "must" (děi) rather than the complement marker (de): the subject or an adverb stands right before 得.
  const DE_SUBJECTS = new Set(Array.from('我你他她它们咱您都也就才又只先必须'));
  // 地 is the adverb marker "de" after an adjective (慢慢地, 认真地); before these characters it is the noun 地 (dì): 把地扫, 这块地, 种地.
  const NOT_PARTICLE_BEFORE = new Set(Array.from('把这那块片在从向到的个种耕开翻占买卖建征大小上下每某各整全一二三四五六七八九十'));
  // "verb + 不 + complement" (看不见, 受不了, 禁不住): 不 is neutral "bu".
  const POTENTIAL_VERBS = new Set(Array.from('看听吃拿买卖找做写说想受忍禁舍来去走跑进出回过起站坐躺睡醒爬跳打开关放拉推抬搬背扛住够对比赶撑挡忘记懂明吞咽等挤忙耐信靠值爬飞游'));
  const POTENTIAL_COMPLEMENTS = new Set(Array.from('了起住见懂清下上完开到过动出得及去来'));
  // 重 is chóng ("again") before these: 重新 重组 重塑 重建 重写 重播 …; zhòng ("heavy", "important") before everything else.
  const CHONG_BEFORE = new Set(Array.from('新复来建组塑写做现演播启返整申温生修印选考造议算映游聚逢振构编排置叠阳孙影奏围'));
  // 为 is wéi ("be, become, as") after these verbs and before these words: 称为 视为 成为 以…为主; wèi ("for, because of") elsewhere.
  const WEI_AFTER = new Set(Array.from('称视定列改变分译选评任升降设成作认以当归立尊奉划贬封推看'));
  const WEI_ADVERB = new Set(Array.from('大极更较颇甚尤实均皆仅最略稍即并'));
  const WEI_BEFORE = /^[主中心基准目标特荣耻乐重先例止限期首伍难人本数时]/;
  // Surnames read differently from the same character in a word. Applied to a short run of hanzi (a name typed on its own).
  const SURNAME_READINGS = { 单: 'shàn', 仇: 'qiú', 查: 'zhā', 曾: 'zēng', 任: 'rén', 解: 'xiè', 纪: 'jǐ', 种: 'chóng', 乐: 'yuè', 华: 'huà', 区: 'ōu', 朴: 'piáo', 薄: 'bó', 盖: 'gě', 缪: 'miào', 覃: 'qín', 员: 'yùn', 牟: 'móu', 翟: 'zhái' };

  // ── segmentation ────────────────────────────────────────────────────────────────────────────────
  // returns [{ text, start, end, hanzi }] over Array.from(text) indexes. Outside hanzi a piece is a run of
  // spaces, one Latin word or number (13800138000, test@example.com stay whole), or one symbol.
  const alnum = ch => ch !== undefined && /[A-Za-z0-9]/.test(ch);
  const JOINERS = ".,:'’-@_/+";
  function plainEnd(chars, i) {
    if (/\s/.test(chars[i])) { let j = i + 1; while (j < chars.length && /\s/.test(chars[j]) && chars[j] !== '\n') j++; return j; }
    if (!alnum(chars[i])) return i + 1;
    let j = i + 1;
    while (j < chars.length) {
      if (alnum(chars[j])) j++;
      else if (JOINERS.includes(chars[j]) && alnum(chars[j + 1])) j += 2;
      else break;
    }
    return j;
  }
  function segment(text) {
    const chars = Array.from(String(text || ''));
    const pieces = [];
    let i = 0;
    while (i < chars.length) {
      if (!HANZI.test(chars[i])) {
        const j = plainEnd(chars, i);
        pieces.push({ text: chars.slice(i, j).join(''), start: i, end: j, hanzi: false });
        i = j; continue;
      }
      let j = i;
      while (j < chars.length && HANZI.test(chars[j])) j++;
      for (const part of cutRun(chars.slice(i, j))) pieces.push({ text: part.text, start: i + part.start, end: i + part.end, hanzi: true, known: part.known });
      i = j;
    }
    return pieces;
  }

  // Minimum-cost cut of a run of hanzi (unigram model on the word list).
  function cutRun(chars) {
    const n = chars.length;
    if (!lexicon) return chars.map((ch, k) => ({ text: ch, start: k, end: k + 1, known: false }));
    const UNKNOWN = 330;
    const best = new Array(n + 1).fill(Infinity), from = new Array(n + 1).fill(0), known = new Array(n + 1).fill(false);
    best[0] = 0;
    for (let end = 1; end <= n; end++) {
      for (let len = 1; len <= Math.min(MAX_WORD, end); len++) {
        const start = end - len;
        if (best[start] === Infinity) continue;
        const entry = lexicon.get(chars.slice(start, end).join(''));
        const cost = entry ? entry.cost : len === 1 ? UNKNOWN : null;
        if (cost === null) continue;
        if (best[start] + cost < best[end]) { best[end] = best[start] + cost; from[end] = start; known[end] = !!entry; }
      }
    }
    const out = [];
    for (let end = n; end > 0; end = from[end]) out.push({ text: chars.slice(from[end], end).join(''), start: from[end], end, known: known[end] });
    return out.reverse();
  }

  // ── readings ────────────────────────────────────────────────────────────────────────────────────
  function baseReadings(chars) {
    const P = PP();
    const joined = chars.join('');
    try {
      const result = P.pinyin(joined, { type: 'array' });
      if (Array.isArray(result) && result.length === chars.length) return result.slice();
    } catch (e) { /* fall through */ }
    return chars.map(ch => (HANZI.test(ch) ? P.pinyin(ch) : ch));
  }

  function correct(chars, readings, pieces) {
    const text = chars.join('');
    const taken = new Array(chars.length).fill(false);
    const charIndex = at => Array.from(text.slice(0, at)).length;
    const put = (index, value) => { readings[index] = value; taken[index] = true; };
    for (const word of OVERRIDE_WORDS) {                       // longest first, never twice on the same characters
      const parts = WORD_READINGS[word].split(' '), size = parts.length;
      for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
        const index = charIndex(at);
        if (!taken.slice(index, index + size).some(Boolean)) parts.forEach((part, k) => put(index + k, part));
      }
    }
    {                                                          // longer words always (the cut may split them); every word while the list is not loaded
      for (const word of unitWords(!!lexicon)) {
        const parts = UNIT_READINGS[word].split(' ');
        for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
          const index = charIndex(at);
          if (!taken.slice(index, index + parts.length).some(Boolean)) parts.forEach((part, k) => put(index + k, part));
        }
      }
    }
    for (const piece of pieces) {                              // whole words cut by the word list: neutral tones, corrections
      if (!piece.hanzi || !piece.known || piece.end - piece.start < 2) continue;
      const unit = UNIT_READINGS[piece.text];
      if (unit && !taken.slice(piece.start, piece.end).some(Boolean)) unit.split(' ').forEach((part, k) => put(piece.start + k, part));
    }
    for (const head of TITLE_HEADS) {                          // 校长 市长 行长 …
      for (let at = text.indexOf(head + '长'); at >= 0; at = text.indexOf(head + '长', at + 2)) {
        const index = charIndex(at);
        if (!taken[index + 1]) put(index + 1, 'zhǎng');
        if (head === '行' && !taken[index]) put(index, 'háng');
      }
    }
    const inWord = new Array(chars.length).fill(false), pieceAt = new Array(chars.length);
    for (const piece of pieces) for (let k = piece.start; k < piece.end; k++) { pieceAt[k] = piece; if (piece.known && piece.end - piece.start > 1) inWord[k] = true; }
    const hanziAt = k => k >= 0 && k < chars.length && HANZI.test(chars[k]);
    // A short run of hanzi that starts with a surname written differently in names: 单田芳 shàn, 曾国藩 zēng, 仇英 qiú.
    for (let i = 0, from = -1; i <= chars.length; i++) {
      if (hanziAt(i)) { if (from < 0) from = i; continue; }
      if (from >= 0) {
        const size = i - from, head = chars[from];
        const whole = pieceAt[from] && pieceAt[from].known && pieceAt[from].end - pieceAt[from].start === size;
        if (lexicon && size >= 2 && size <= 4 && SURNAME_READINGS[head] && !taken[from] && !inWord[from] && !whole) put(from, SURNAME_READINGS[head]);
        from = -1;
      }
    }
    for (let k = 0; k < chars.length; k++) {
      if (taken[k]) continue;
      const ch = chars[k], before = chars[k - 1], after = chars[k + 1];
      // 看得见, 来得及, 禁不住 …: verb + 得/不 + complement. The word list may hold them as one word with a wrong tone.
      if ((ch === '得' || ch === '不') && hanziAt(k - 1) && POTENTIAL_VERBS.has(before) && (ch === '得' ? '见出到清懂惯起住了下上完开过及去来'.includes(after || '-') : POTENTIAL_COMPLEMENTS.has(after))) {
        const prev = pieceAt[k - 1];
        if (prev === pieceAt[k] || prev.end - prev.start === 1) { put(k, ch === '得' ? 'de' : 'bu'); continue; }
      }
      if (ch === '重' && CHONG_BEFORE.has(after || '') && readings[k] !== 'chóng') { put(k, 'chóng'); continue; }
      if (ch === '为' && lexicon && readings[k] === 'wèi') {
        const head = chars.slice(Math.max(0, k - 12), k).join('');
        const yi = /以[^，。！？；：,.!?;:\s]{1,10}$/.test(head) && !/以(前|后|来|外|内|上|下|往)$/.test(head);
        if (WEI_AFTER.has(before) || WEI_ADVERB.has(before) || (yi && WEI_BEFORE.test(chars.slice(k + 1, k + 3).join('')))) { put(k, 'wéi'); continue; }
      }
      if (ch === '为' && lexicon && !inWord[k] && readings[k] === 'wéi' && /^[^，。！？；：,.!?;:\s]{0,14}?(服务|着想|效劳|效力|奋斗|辩护|而)/.test(chars.slice(k + 1, k + 18).join(''))) { put(k, 'wèi'); continue; }
      if (ch === '的' && lexicon && !inWord[k] && pieceAt[k] && pieceAt[k].end - pieceAt[k].start === 1 && /^d[iíīǐì]/.test(readings[k] || '')) { put(k, 'de'); continue; }
      if (inWord[k]) continue;
      if (!lexicon) {                                              // word list not loaded yet: only the safe part of the rules
        if (ch === '得' && readings[k] === 'dé' && hanziAt(k - 1) && !DE_STAYS.test(after || '') && !'觉值取获记懂显认懒舍难免使博心巴恨怪不'.includes(before)) put(k, 'de');
        continue;
      }
      if (ch === '得' && hanziAt(k + 1) && (readings[k] === 'dé' || readings[k] === 'děi' || readings[k] === 'de')) {
        // 得: děi when the subject / an adverb (or nothing) comes before, de after a verb or adjective, dé only in 得到 / 得出 / 得知 …
        if (!hanziAt(k - 1) || DE_SUBJECTS.has(before)) put(k, 'děi');
        else if (!DE_STAYS.test(after)) put(k, 'de');
      } else if (ch === '地' && readings[k] === 'dì' && hanziAt(k - 1) && !NOT_PARTICLE_BEFORE.has(before)) {
        put(k, 'de');
      } else if (ch === '还' && readings[k] === 'hái' && '你我他她它您'.includes(after || '-') && '的一书钱东本个这那点些'.includes(chars[k + 2] || '-')) {
        put(k, 'huán');                                             // 还你的书, 还我钱
      }
    }
    if (lexicon) alignWithCut(chars, readings, pieces, taken);
    return readings;
  }

  // Make the readings agree with the way the text was cut into words. pinyin-pro reads with its own idea of the words
  // (一点中文 as 一 + 点中 + 文 → zhòng); the cut knows that 中文 is the word (zhōng wén). A common multi-character word with
  // one reading in the list gets that reading — except the characters whose reading depends on the neighbours (了 着 的 …) —
  // and 好 before a word of its own is hǎo (好学生), not the hào of 好学.
  const CONTEXTUAL = new Set(Array.from('了着过得地的不一么'));
  const stripTonesOnly = syllable => convertSyllable(syllable, 'none').replace(/5$/, '');
  const SANDHI_VARIANTS = new Set(['yī', 'yí', 'yì', 'bù', 'bú']);
  function alignWithCut(chars, readings, pieces, taken) {
    for (let p = 0; p < pieces.length; p++) {
      const piece = pieces[p];
      if (!piece.hanzi) continue;
      const size = piece.end - piece.start;
      if (size === 1) {
        const next = pieces[p + 1];
        if (chars[piece.start] === '好' && readings[piece.start] === 'hào' && !taken[piece.start] && next && next.hanzi && next.known && next.end - next.start > 1) readings[piece.start] = 'hǎo';
      } else if (piece.known) {
        const entry = lexicon.get(piece.text);
        if (!entry || entry.readings.length !== 1 || entry.cost > 230) continue;
        const parts = entry.readings[0].split(' ');
        if (parts.length !== size) continue;
        for (let i = 0; i < size; i++) {
          const k = piece.start + i, have = readings[k], want = parts[i];
          if (taken[k] || have === want || SANDHI_VARIANTS.has(have) || CONTEXTUAL.has(chars[k])) continue;
          if (have === stripTonesOnly(have) && stripTonesOnly(want) === have) continue;    // keep a neutral tone
          readings[k] = want;
        }
      }
    }
  }

  let sandhiOn = true;
  const setSandhi = on => { sandhiOn = !!on; };

  // One reading per character in the requested tone style. Non-hanzi characters stay as they are.
  // read() gives the readings together with the cut into words (one pass over the text); syllables() is its readings only.
  function read(text, options = {}) {
    const toneType = options.toneType || 'symbol';
    const chars = Array.from(String(text || ''));
    if (!chars.length) return { syllables: [], pieces: [] };
    const pieces = segment(text);
    const readings = baseReadings(chars);
    correct(chars, readings, pieces);
    if (options.choices) for (let k = 0; k < chars.length; k++) { const choice = options.choices(k, chars); if (choice) readings[k] = choice; }
    // "As in the dictionary": 一 and 不 keep their own tone instead of changing before the next syllable (yí gè → yī gè)
    if (!(options.sandhi === undefined ? sandhiOn : options.sandhi)) for (let k = 0; k < chars.length; k++) { if (chars[k] === '一' && /^y[íì]$/.test(readings[k])) readings[k] = 'yī'; else if (chars[k] === '不' && readings[k] === 'bú') readings[k] = 'bù'; }
    return { pieces, syllables: chars.map((ch, k) => {
      if (!HANZI.test(ch)) return ch;
      const base = readings[k] || ch;
      return convertSyllable(base, toneType);
    }) };
  }
  const syllables = (text, options = {}) => read(text, options).syllables;

  // Characters whose reading depends on the word and that learners trip over. Only these are marked as
  // "pick another reading" (a mark on every 的 / 了 would be noise).
  const POLYPHONE_HINTS = new Set(Array.from('行长还得重乐数为中发都好看传觉假少调降种处差着地和便假便宁血薄曾单会兴供将量露难盛了朝倒背省宿咽'));
  function alternatives(ch) {
    const P = PP();
    try {
      const all = P.pinyin(ch, { multiple: true, type: 'array' });
      return Array.isArray(all) ? all.filter(Boolean) : [];
    } catch (e) { return []; }
  }
  const isAmbiguous = ch => POLYPHONE_HINTS.has(ch) && alternatives(ch).length > 1;

  // Words (and the characters between them) with their pinyin: the shape the page draws.
  function analyze(text, options = {}) {
    const pieces = segment(text);
    const per = syllables(text, options);
    return pieces.map(piece => {
      if (!piece.hanzi) return { text: piece.text, start: piece.start, end: piece.end, hanzi: false };
      const letters = per.slice(piece.start, piece.end);
      return {
        text: piece.text, start: piece.start, end: piece.end, hanzi: true, known: !!piece.known,
        syllables: letters,
        ambiguous: Array.from(piece.text).map((ch, k) => isAmbiguous(ch) ? piece.start + k : -1).filter(k => k >= 0),
      };
    });
  }

  const api = { HANZI, setSandhi, load, addWords, addUnitReadings, isLoaded, lexiconEntries, segment, read, syllables, analyze, alternatives, isAmbiguous, convertSyllable, toneOf, stripTones, WORD_READINGS };
  root.CTPReadings = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
