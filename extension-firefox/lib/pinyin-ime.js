/* Pinyin → 汉字 input engine for the popup. No dependencies: the dictionary (lib/ime-data.js,
   made by scripts/build-ime.js) is handed over with load().

   It reads pinyin in any of the usual notations, mixed freely:
     tone marks    nǐ hǎo · lǜ · nǚ            tone numbers   ni3 hao3 · lv4 · nu:3 · ma5 (0 = 5)
     no tones      ni hao · nihao · xi'an       ü as v / u:    nv · lv · lve · lu:e · jv = ju
   Spaces, apostrophes and hyphens mark syllable boundaries, but a word may still span them
   ("wo men" → 我们). Case is ignored. Text that is not pinyin (English words, digits, hanzi)
   is kept as typed; , . ? ! : ; ( ) " become their Chinese forms.

   How: the text becomes a lattice of possible syllables; a dynamic program then picks the
   segmentation into dictionary words with the highest total log-frequency (the same unigram
   model jieba uses). A tone the user wrote is a strong preference, not a filter — "ni1" still
   gives 你, just ranked below exact matches. */
(function (root) {
  'use strict';

  // The 411 standard toneless syllables ("v" is ü). Exported for scripts/build-ime.js.
  const SYLLABLES = (
    'a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can ' +
    'cang cao ce cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai ' +
    'chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo da dai dan dang dao de dei den ' +
    'deng di dia dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang ' +
    'fei fen feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang ' +
    'gui gun guo ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ' +
    'ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke kei ken ' +
    'keng kong kou ku kua kuai kuan kuang kui kun kuo la lai lan lang lao le lei leng li lia lian ' +
    'liang liao lie lin ling liu lo long lou lu luan lun luo lv lve ma mai man mang mao me mei ' +
    'men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen neng ni nian ' +
    'niang niao nie nin ning niu nong nou nu nuan nuo nv nve o ou pa pai pan pang pao pei pen ' +
    'peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu ' +
    'quan que qun ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo sa sai san sang ' +
    'sao se sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan ' +
    'shuang shui shun shuo si song sou su suan sui sun suo ta tai tan tang tao te tei teng ti ' +
    'tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wu xi xia ' +
    'xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo ' +
    'yong you yu yuan yue yun za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe ' +
    'zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu ' +
    'zuan zui zun zuo'
  ).split(' ');
  const SYLLABLE_SET = new Set(SYLLABLES);
  const SYLLABLE_PREFIXES = new Set();          // "s", "sh", "shu", "shua" ... — what a half-typed syllable looks like
  for (const s of SYLLABLES) for (let n = 1; n <= s.length; n++) SYLLABLE_PREFIXES.add(s.slice(0, n));
  const MAX_SYLLABLE = 6;      // zhuang, chuang, shuang
  const MAX_INPUT = 1000;
  const MAX_ALTERNATIVES = 30;
  const TONE_MISS = 20;        // nats — more than any frequency gap, so an exact tone always ranks first
  const NEUTRAL_MISS = 3;      // ...unless a later syllable of a word is neutral in the dictionary and the user
                               // wrote its full tone: textbooks print cōngmíng where dictionaries have cōngming
  const JOINED_SPLIT = 2;      // nats per syllable boundary inside unspaced letters: lüe is 略, not lü + e (绿萼)
  const UNMARKED_MISS = 4;     // written-with-tones text: a syllable without a mark is neutral (吧, 吗, 了)
  const OTHER_SPLIT = 4;       // nats: candidates that read the same letters as different syllables (xi'an for xian) rank lower
  const SINGLE_PENALTY = 1.5;  // nats per one-character word; a plain unigram model otherwise prefers
                               // strings of frequent homophones (在见) over a real word (再见)
  const MARK_TONE = { '\u0304': 1, '\u0301': 2, '\u030C': 3, '\u0300': 4 };
  const PUNCTUATION = { ',': '，', '?': '？', '!': '！', ':': '：', ';': '；', '(': '（', ')': '）' };
  const SEPARATOR_RE = /[\s'\u2019\u2018\u02BC\-\u2010\u2011]/;
  const isAlnum = ch => !!ch && /[A-Za-z0-9]/.test(ch);

  // ---- 1. text → cells -------------------------------------------------------------------
  // L letter (ü is "v", tone mark kept) · D tone digit right after a letter · S separator ·
  // O anything else. Every cell remembers where it came from so text that can't be converted
  // is handed back exactly as typed.
  function applyMark(cell, mark) {
    if (mark === '\u0308') { if (cell.ch === 'u') cell.ch = 'v'; }
    else if (MARK_TONE[mark] !== undefined && cell.tone == null) cell.tone = MARK_TONE[mark];
  }

  function parse(input) {
    // Full-width letters/digits (ｎｉ　ｈａｏ) are one UTF-16 unit each, so offsets stay aligned.
    const text = String(input).slice(0, MAX_INPUT)
      .replace(/[\uFF21-\uFF3A\uFF41-\uFF5A\uFF10-\uFF19]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/\u3000/g, ' ');
    const cells = [];
    for (let i = 0; i < text.length;) {
      const c = String.fromCodePoint(text.codePointAt(i)), at = i, prev = cells[cells.length - 1];
      i += c.length;
      const adjacent = prev && prev.t === 'L' && prev.end === at;

      if (/[\u0300-\u036F]/.test(c)) {                       // a mark typed after its letter (decomposed text)
        if (adjacent) { applyMark(prev, c); prev.end = i; } else cells.push({ t: 'O', start: at, end: i });
        continue;
      }
      const decomposed = c.normalize('NFD');
      if (/^[A-Za-z]$/.test(decomposed[0])) {                // n · Ǐ · ü · ǚ …
        const cell = { t: 'L', ch: decomposed[0].toLowerCase(), tone: null, start: at, end: i };
        for (const mark of decomposed.slice(1)) applyMark(cell, mark);
        cells.push(cell);
        continue;
      }
      if (c === ':' && adjacent && prev.ch === 'u' && prev.tone == null) {   // nu:3 · lu:e
        const before = cells[cells.length - 2];
        if (before && before.t === 'L' && before.end === prev.start && 'nljqxy'.includes(before.ch)) { prev.ch = 'v'; prev.end = i; continue; }
      }
      if (/[0-5]/.test(c) && adjacent) { cells.push({ t: 'D', tone: c === '5' ? 0 : +c, start: at, end: i }); continue; }
      if (SEPARATOR_RE.test(c)) { cells.push({ t: 'S', start: at, end: i }); continue; }
      if (c === '.' && text.startsWith('...', at)) {         // "..." → ……
        let j = at; while (text[j] === '.') j++;
        cells.push({ t: 'O', out: '……', start: at, end: j }); i = j; continue;
      }
      const cell = { t: 'O', start: at, end: i };
      if (PUNCTUATION[c]) cell.out = PUNCTUATION[c];
      else if (c === '.') { if (!(isAlnum(text[at - 1]) && isAlnum(text[i]))) cell.out = '。'; }   // keep 3.5 and a.com
      else if (c === '"') cell.quote = true;
      cells.push(cell);
    }
    return cells;
  }

  // ---- 2. cells → possible syllables -----------------------------------------------------
  function baseOf(letters) {
    let base = letters;
    if (base.includes('v')) base = base.replace(/^([jqxy])v/, '$1u');   // jv · xve · yvan → ju · xue · yuan
    if (base === 'lue' || base === 'nue') base = base.replace('ue', 've'); // lue · nue → lüe · nüe
    return SYLLABLE_SET.has(base) ? base : null;
  }

  // Erhua: an "r" glued to a syllable is 儿 (huar, dianr, yi1dianr3), unless it starts another
  // syllable (ren, re).
  function isErhua(cells, i) {
    const cell = cells[i], before = cells[i - 1], next = cells[i + 1];
    return !!cell && cell.t === 'L' && cell.ch === 'r' && !!before && (before.t === 'L' || before.t === 'D') &&
      before.end === cell.start && !(next && next.t === 'L');
  }

  // Every syllable that can start at cell `i`: { base, end, tone } — end is the next cell after
  // it (a tone digit that follows is part of the syllable). Overlapping options ("xian" = xian
  // or xi+an) are all returned; the dictionary decides which one survives.
  function edgesAt(cells, i) {
    const edges = [];
    let letters = '', mark = null;
    for (let j = i; j < cells.length && j < i + MAX_SYLLABLE; j++) {
      const c = cells[j];
      if (c.t !== 'L' || (j > i && c.breakBefore)) break;
      letters += c.ch;
      if (c.tone != null) { if (mark != null) break; mark = c.tone; }
      const base = baseOf(letters);
      if (!base) continue;
      let end = j + 1, tone = mark;
      if (mark == null && cells[end] && cells[end].t === 'D') { tone = cells[end].tone; end++; }
      // "dianr3": the 3 is the tone of dian — the r after it is only a suffix
      else if (mark == null && isErhua(cells, end) && cells[end + 1] && cells[end + 1].t === 'D') tone = cells[end + 1].tone;
      edges.push({ base, end, tone, start: i });
    }
    if (isErhua(cells, i)) {
      const end = cells[i + 1] && cells[i + 1].t === 'D' ? i + 2 : i + 1;
      edges.push({ base: 'er', end, tone: null, start: i });
    }
    return edges;
  }

  // ---- 3. dictionary ---------------------------------------------------------------------
  let INDEX = null, PREFIXES = null, LOGN = 0;
  const PARSED = new Map();

  function load(data) {
    INDEX = new Map(Object.entries(data.k));
    LOGN = data.z;
    PREFIXES = new Set();                       // every proper syllable-prefix of a multi-syllable key
    for (const key of INDEX.keys()) {
      const parts = key.split(' ');
      for (let n = 1; n < parts.length; n++) PREFIXES.add(parts.slice(0, n).join(' '));
    }
    PARSED.clear();
  }
  const isLoaded = () => INDEX !== null;

  // "<n chars><n tones><class>" records, best first (see scripts/build-ime.js).
  function group(key) {
    let entries = PARSED.get(key);
    if (entries) return entries;
    const raw = INDEX.get(key), n = key.split(' ').length, step = 2 * n + 1;
    entries = [];
    for (let o = 0; o < raw.length; o += step) {
      entries.push({ chars: raw.substr(o, n), tones: raw.substr(o + n, n), cls: parseInt(raw[o + 2 * n], 36) });
    }
    PARSED.set(key, entries);
    return entries;
  }

  // 不 and 一 change tone before other syllables (bú shì, yí ge) and the popup's own pinyin
  // shows the changed tone, while dictionaries list bù / yī — accept either spelling.
  const sandhi = (ch, want, have) => (ch === '不' && have === 4 && want === 2) || (ch === '一' && have === 1 && (want === 2 || want === 4));

  function score(entry, tones, toned) {
    let s = entry.cls / 2 - LOGN;
    for (let m = 0; m < tones.length; m++) {
      const want = tones[m], have = +entry.tones[m];
      if (want == null) { if (toned && have !== 0) s -= UNMARKED_MISS; continue; }
      if (want !== have && !sandhi(entry.chars[m], want, have)) s -= have === 0 && m > 0 ? NEUTRAL_MISS : TONE_MISS;
    }
    return s;
  }

  // Calls visit(chars, end, score, syllables) for every dictionary word that starts at cell
  // `start`; `syllables` are the edges it was read as.
  function eachWordAt(ctx, start, visit) {
    const walk = (at, key, tones, path) => {
      for (const edge of ctx.edges(at)) {
        const k = key ? key + ' ' + edge.base : edge.base;
        const hasWords = INDEX.has(k), hasMore = PREFIXES.has(k);
        if (!hasWords && !hasMore) continue;
        const t = tones.concat([edge.tone]), p = path.concat([edge]);
        if (hasWords) for (const entry of group(k)) visit(entry.chars, edge.end, score(entry, t, ctx.toned), p);
        if (hasMore) {
          let next = edge.end;
          while (ctx.cells[next] && ctx.cells[next].t === 'S') next++;   // words may span separators
          const cell = ctx.cells[next];
          if (cell && cell.t === 'L' && !cell.breakBefore) walk(next, k, t, p);
        }
      }
    };
    walk(start, '', [], []);
  }

  // ---- 4. best segmentation --------------------------------------------------------------
  // A run of letters that is not pinyin (an English word, a name, a URL) stays as typed instead
  // of being shredded into stray syllables: it has to split completely into syllables — except
  // the run still being typed at the very end, which may trail off in the start of one ("sh").
  function splitsIntoSyllables(cells, from, to, open) {
    const reach = new Array(to - from + 1).fill(false);
    reach[0] = true;
    for (let i = from; i < to; i++) {
      if (!reach[i - from] || cells[i].t !== 'L') continue;
      for (const edge of edgesAt(cells, i)) if (edge.end <= to) reach[edge.end - from] = true;
    }
    if (reach[to - from]) return true;
    if (!open) return false;
    for (let i = from; i < to; i++) {
      if (!reach[i - from]) continue;
      const tail = cells.slice(i, to);
      if (tail.every(c => c.t === 'L') && SYLLABLE_PREFIXES.has(tail.map(c => c.ch).join(''))) return true;
    }
    return false;
  }

  function context(src, breaks) {
    const cells = parse(src), edgeCache = new Map();
    for (const at of breaks || []) { const cell = cells.find(c => c.start === at); if (cell) cell.breakBefore = true; }
    for (let i = 0; i < cells.length;) {
      if (cells[i].t !== 'L' && cells[i].t !== 'D') { i++; continue; }
      let j = i;
      while (j < cells.length && (cells[j].t === 'L' || cells[j].t === 'D')) j++;
      if (!splitsIntoSyllables(cells, i, j, j === cells.length)) for (let k = i; k < j; k++) cells[k].literal = true;
      i = j;
    }
    const edges = at => {
      if (!edgeCache.has(at)) edgeCache.set(at, cells[at].literal ? [] : edgesAt(cells, at));
      return edgeCache.get(at);
    };
    // Tones written on about half the syllables (a syllable averages ~3 letters) means the text
    // is written with tones — and pinyin leaves the neutral tone unmarked, so a bare syllable
    // in it is a neutral one (ni3 chi1 fan4 le ma).
    let letters = 0, marked = 0;
    for (const c of cells) {
      if (c.literal) continue;
      if (c.t === 'L') { letters++; if (c.tone != null) marked++; } else if (c.t === 'D') marked++;
    }
    return { cells, edges, toned: marked > 0 && marked * 3.2 >= letters * 0.5 };
  }

  const MAX_CANDIDATES = 300;
  const adjust = (chars, s) => (chars.length === 1 ? s - SINGLE_PENALTY : s);

  // Best segmentation of cells [lo, hi) into dictionary words (and whatever can't be converted).
  // `skip` = [start, end] forbids one word from covering exactly that span — used to see how a
  // word would split.
  function segment(ctx, lo, hi, skip) {
    const cells = ctx.cells;
    // A syllable that starts right after another letter, with nothing between them, is a
    // boundary the user did not mark — the fewer of those, the likelier the reading.
    const joined = edge => edge.start > 0 && cells[edge.start - 1].t === 'L' && cells[edge.start - 1].end === cells[edge.start].start;
    const literalCost = LOGN + 8;                 // dearer than any word, so conversion always wins
    const best = new Array(hi + 1).fill(-Infinity), back = new Array(hi + 1).fill(null);
    best[lo] = 0;
    const relax = (to, value, step) => { if (value > best[to]) { best[to] = value; back[to] = step; } };

    for (let i = lo; i < hi; i++) {
      if (best[i] === -Infinity) continue;
      const cell = cells[i];
      if (cell.t === 'L') {
        const top = new Map();                    // end → best word for [i, end)
        eachWordAt(ctx, i, (chars, end, s, path) => {
          if (end > hi || (skip && i === skip[0] && end === skip[1])) return;
          const value = adjust(chars, s) - JOINED_SPLIT * path.filter(joined).length, cur = top.get(end);
          if (!cur || value > cur.s) top.set(end, { chars, s: value, path });
        });
        for (const [end, w] of top) relax(end, best[i] + w.s, { from: i, kind: 'word', text: w.chars, path: w.path });
      }
      const free = cell.t === 'S' || cell.t === 'O';
      const kind = cell.t === 'S' ? 'sep' : (cell.out || cell.quote) ? 'punct' : 'literal';
      relax(i + 1, best[i] - (free ? 0 : literalCost), { from: i, kind, cell });
    }

    const steps = [];
    for (let at = hi; at > lo; at = back[at].from) steps.push({ ...back[at], to: at });
    return steps.reverse();
  }

  // The other ways to write one word: everything the dictionary has for the same letters, best
  // first — and, among the first few, the characters a several-syllable word would split into
  // ("xiang qu" gives 想去 as well as the word 相去), since a long word is the likeliest wrong guess.
  function alternatives(ctx, start, end, chosen) {
    const scored = [];
    const sameSyllables = path => path.length === chosen.length && path.every((edge, i) => edge.start === chosen[i].start && edge.end === chosen[i].end);
    eachWordAt(ctx, start, (chars, to, s, path) => {
      if (to === end) scored.push({ chars, s: adjust(chars, s) - (sameSyllables(path) ? 0 : OTHER_SPLIT) });
    });
    scored.sort((a, b) => b.s - a.s);
    const list = scored.map(x => x.chars);
    const split = chosen.length > 1 ? segment(ctx, start, end, [start, end]) : [];
    if (split.length > 1 && split.every(step => step.kind === 'word' || step.kind === 'sep')) {
      list.splice(Math.min(3, list.length), 0, split.filter(step => step.kind === 'word').map(step => step.text).join(''));
    }
    return [...new Set(list)].slice(0, MAX_ALTERNATIVES);
  }

  /**
   * convert("ni3 hao3, shi4jie4") → { text: '你好，世界', parts: [...] }
   * Each part is { kind: 'word' | 'literal' | 'punct' | 'sep', raw, start, text, alts?, splits? }:
   * `start` is where its letters begin in the input; `alts` (words) lists the other
   * characters/words that fit the same letters, best first, so a UI can let the user swap one;
   * `splits` (words of several syllables) are the input offsets where the syllables after the
   * first begin. Pass them back as `options.breaks` to stop any word spanning those points —
   * that is how a name like "li ming" gets 李明 instead of the word 黎明. The parts' texts
   * always concatenate to `text`.
   */
  function convert(input, options) {
    if (!INDEX) throw new Error('PinyinIME: dictionary not loaded');
    const src = String(input).slice(0, MAX_INPUT);
    const ctx = context(src, options && options.breaks), cells = ctx.cells;

    let quoteOpen = true;
    const parts = [];
    for (const step of segment(ctx, 0, cells.length)) {
      const raw = src.slice(cells[step.from].start, cells[step.to - 1].end);
      const last = parts[parts.length - 1];
      const start = cells[step.from].start;
      if (step.kind === 'literal' && last && last.kind === 'literal') { last.raw += raw; last.text += raw; continue; }
      if (step.kind === 'word') {
        const part = { kind: 'word', raw, start, text: step.text, alts: alternatives(ctx, step.from, step.to, step.path) };
        if (step.path.length > 1) part.splits = step.path.slice(1).map(edge => cells[edge.start].start);
        parts.push(part);
      } else if (step.kind === 'punct') {
        let out = step.cell.out;
        if (step.cell.quote) { out = quoteOpen ? '“' : '”'; quoteOpen = !quoteOpen; }
        parts.push({ kind: 'punct', raw, start, text: out });
      } else parts.push({ kind: step.kind, raw, start, text: raw });
    }

    // A space between two converted pieces is only a syllable boundary — drop it; keep the
    // ones that separate typed-through text ("你好 world"). Leading/trailing ones go.
    const converted = p => p && (p.kind === 'word' || p.kind === 'punct');
    parts.forEach((p, i) => {
      if (p.kind !== 'sep') return;
      let l = i - 1, r = i + 1;
      while (parts[l] && parts[l].kind === 'sep') l--;
      while (parts[r] && parts[r].kind === 'sep') r++;
      if (!parts[l] || !parts[r] || (converted(parts[l]) && converted(parts[r]))) p.text = '';
    });
    return { text: parts.map(p => p.text).join(''), parts };
  }

  /**
   * candidates("zhongguo", options, 0, 8) → [{ text: '中国', end: 8 }, { text: '中过', end: 8 }, { text: '中', end: 5 }, { text: '种', end: 5 }, …]
   * What can be written for the letters that start at `start`: first the words for exactly the span `preferEnd` (the one the conversion
   * chose), then every other word that begins there, the longer ones first and the most usual first within a length — down to single
   * characters, so a character that no longer word offers can still be found. `end` is the input offset where the letters it stands for
   * stop; typing the candidate takes those letters out of the input and leaves the rest to be converted.
   */
  function candidates(input, options, start, preferEnd) {
    if (!INDEX) throw new Error('PinyinIME: dictionary not loaded');
    const src = String(input).slice(0, MAX_INPUT);
    const ctx = context(src, options && options.breaks), cells = ctx.cells;
    const first = cells.findIndex(c => c.t === 'L' && c.start >= start);
    if (first < 0) return [];
    const bySpan = new Map();
    eachWordAt(ctx, first, (chars, endCell, s) => {
      const end = cells[endCell - 1].end;
      if (!bySpan.has(end)) bySpan.set(end, []);
      bySpan.get(end).push({ chars, s: adjust(chars, s) });
    });
    const spans = [...bySpan.keys()].sort((a, b) => (a === preferEnd ? -1 : b === preferEnd ? 1 : b - a));
    const out = [], seen = new Set();
    for (const end of spans) {
      for (const w of bySpan.get(end).sort((a, b) => b.s - a.s)) {
        const key = end + ':' + w.chars;
        if (seen.has(key) || out.length >= MAX_CANDIDATES) continue;
        seen.add(key); out.push({ text: w.chars, end });
      }
    }
    return out;
  }

  const api = { SYLLABLES, load, isLoaded, convert, candidates };
  root.PinyinIME = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
