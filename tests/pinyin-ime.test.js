/**
 * Pinyin → 汉字 engine (extension/lib/pinyin-ime.js) against the REAL dictionary
 * (extension/lib/ime-data.js), so a rebuilt dictionary or an engine change that hurts the
 * conversion shows up here.
 */
const fs = require('fs');
const path = require('path');
const { pinyin } = require('pinyin-pro');
const IME = require('../extension/lib/pinyin-ime.js');
require('../extension/lib/ime-data.js'); // sets self.PINYIN_IME_DATA

const DATA = self.PINYIN_IME_DATA;
const text = (input, options) => IME.convert(input, options).text;
const words = (input, options) => IME.convert(input, options).parts.filter(p => p.kind === 'word');
const mark = code => String.fromCharCode(code); // combining marks, kept out of the source as escapes
const stripMarks = s => [...s.normalize('NFD')].filter(c => c.charCodeAt(0) < 0x300 || c.charCodeAt(0) > 0x36f).join('');

beforeAll(() => IME.load(DATA));

describe('every notation gives the same characters', () => {
  test.each([
    'ni hao', 'nǐ hǎo', 'ni3 hao3', 'nihao', 'NI HAO', 'Nǐ Hǎo', 'ni3hao3', 'nihao3', 'ni3hao',
    '  ni   hao  ', "ni'hao", 'ni-hao', 'ｎｉ　ｈａｏ', 'ni5 hao0',
  ])('%j → 你好', input => {
    expect(text(input)).toBe('你好');
  });

  test('tone marks typed as separate combining characters', () => {
    expect(text('ni' + mark(0x30c) + ' hao' + mark(0x30c))).toBe('你好');
    expect(text('nu' + mark(0x308) + mark(0x30c))).toBe('女');
  });

  test.each(['nǚ', 'nü3', 'nv3', 'nu:3', 'NV', 'nü'])('ü as %j → 女', input => {
    expect(text(input)).toBe('女');
  });

  test.each(['lüè', 'lve4', 'lue4', 'lu:e4', 'lüe', 'lve'])('lüe as %j → 略', input => {
    expect(text(input)).toBe('略');
  });

  test('v / ü after j q x y is just u (jv = ju, xve = xue, yvan = yuan)', () => {
    for (const [typed, standard] of [['jv', 'ju'], ['qv', 'qu'], ['xve', 'xue'], ['yvan', 'yuan']]) {
      expect(text(typed)).toBe(text(standard));
    }
    expect(text('lv')).not.toBe(text('lu'));
  });

  test('a run of syllables is split without any separator', () => {
    expect(text('wodepengyou')).toBe('我的朋友');
    expect(text('zhongguorenminyinhang')).toBe('中国人民银行');
    expect(text('wo3xiang3he1shui3')).toBe('我想喝水');
  });
});

describe('tones', () => {
  test.each([[1, '妈'], [2, '麻'], [3, '马'], [4, '骂'], [5, '吗']])('ma%i → %s', (tone, expected) => {
    expect(text('ma' + tone)).toBe(expected);
  });

  test.each([1, 2, 3, 4])('ma%i lists every character read that way before any other', tone => {
    const alts = words('ma' + tone)[0].alts;
    const reads = ch => pinyin(ch, { type: 'array', toneType: 'num', multiple: true }).includes('ma' + tone);
    const firstOther = alts.findIndex(ch => !reads(ch));
    expect(firstOther).not.toBe(0);
    if (firstOther !== -1) expect(alts.slice(firstOther).some(reads)).toBe(false);
  });

  test('neutral tone is 5 or 0', () => {
    expect(text('ma5')).toBe(text('ma0'));
  });

  test('a wrong tone is a preference, not a filter: ni1 is still converted and still offers 你', () => {
    const [part] = words('ni1');
    expect(part.text).not.toBe('ni1');
    expect(part.alts).toContain('你');
    expect(part.alts.indexOf('你')).toBeGreaterThan(0); // behind the characters that really are ni1
  });

  test('不 and 一 are accepted both as listed (bù, yī) and as pronounced (bú, yí)', () => {
    for (const input of ['bu4 shi4', 'bu2 shi4', 'bù shì', 'bú shì']) expect(text(input)).toBe('不是');
    for (const input of ['yi1 ge4', 'yi2 ge4', 'yī gè', 'yí gè']) expect(text(input)).toBe('一个');
  });

  test('textbooks print cōngmíng where dictionaries have a neutral tone: full tone still matches', () => {
    expect(text('cong1 ming2')).toBe('聪明');
    expect(text('cōngmíng')).toBe('聪明');
  });

  test('in text written with tones, a bare syllable is neutral (ba, ma, le)', () => {
    expect(text('chi1 fan4 ba')).toBe('吃饭吧');
    expect(text('ni3 hao3 ma')).toBe('你好吗');
    expect(text('ni3 chi1 fan4 le ma')).toBe('你吃饭了吗');
  });

  test('...but not in text written without tones', () => {
    expect(words('ba')[0].alts.slice(0, 4)).toContain('把');
  });
});

describe('syllable boundaries', () => {
  test("xian is one syllable; xi an / xi'an are two", () => {
    expect(text('xian')).toBe('先');
    expect(text('xi an')).toBe('西安');
    expect(text("xi'an")).toBe('西安');
  });

  test('the other reading of the same letters is still offered, but behind the real one-syllable characters', () => {
    const alts = words('xian')[0].alts;
    expect(alts).toContain('西安');
    expect(alts.indexOf('西安')).toBeGreaterThan(5);
  });

  test('lüe is one syllable (略), not lü + e (绿萼)', () => {
    expect(text('lüe')).toBe('略');
  });

  test('a word spans spaces (wo men) and joined syllables (women)', () => {
    expect(text('wo men')).toBe('我们');
    expect(text('women')).toBe('我们');
    expect(text('wo3 men5')).toBe('我们');
  });

  test('erhua: a trailing r is 儿', () => {
    expect(text('huar')).toBe('花儿');
    expect(text('nar')).toBe('哪儿');
    expect(text('yi4dianr')).toBe('一点儿');
  });

  test('erhua: a tone digit after the r is the tone of the syllable before it (nar4 = nàr, not nǎr)', () => {
    expect(text('nar3')).toBe('哪儿');
    expect(text('nar4')).toBe('那儿');
    expect(text('huar1')).toBe('花儿');
    expect(text('huar4')).toBe('话儿');
    expect(text('wan2r5')).toBe('玩儿');
  });
});

describe('text that is not pinyin stays as typed', () => {
  test.each([
    ['hello world', 'hello world'],
    ['iPhone', 'iPhone'],
    ['David', 'David'],
    ['www.example.com', 'www.example.com'],
    ['mp3', 'mp3'],
    ['wait...', 'wait……'],
    ['3.5', '3.5'],
    ['2024', '2024'],
    ['你好', '你好'],
  ])('%j → %j', (input, expected) => {
    expect(text(input)).toBe(expected);
  });

  test('typed-through words keep their spaces; pinyin boundaries lose them', () => {
    expect(text('ni hao world')).toBe('你好 world');
    expect(text('wo you 3 ge pingguo')).toBe('我有 3 个苹果');
    expect(text('ni hao')).toBe('你好');
  });

  test('a name in Latin letters is not shredded into syllables', () => {
    expect(text('wo jiao David')).toMatch(/David$/);
  });

  test('the syllable still being typed at the end is kept as letters', () => {
    expect(text('wo3 xiang3 sh')).toBe('我想 sh');
    expect(text('wo3 xiang3 he1 sh')).toBe('我想喝 sh');
  });

  test('joined syllables followed by the start of one: the finished part is converted', () => {
    expect(text('wo3xiang3sh')).toBe('我想sh');
  });

  test('a run with a typo is left alone instead of half-converted', () => {
    expect(text('nihoa')).toBe('nihoa');
  });
});

describe('punctuation', () => {
  test(', . ? ! : ; ( ) become Chinese punctuation, decimals and URLs do not', () => {
    expect(text('1,2.3!')).toBe('1，2.3！');
    expect(text('(1)?')).toBe('（1）？');
    expect(text('1:2;3。')).toBe('1：2；3。');
    expect(text('ni hao, wo shi Li Ming.')).toMatch(/^你好，.*。$/);
  });

  test('quotes alternate open / close', () => {
    expect(text('"1" "2"')).toBe('“1”“2”');
  });

  test('spaces next to Chinese punctuation are dropped', () => {
    expect(text('ni hao , wo')).toBe('你好，我');
  });
});

describe('candidates and splitting', () => {
  test('a word lists its alternatives, best first, all different', () => {
    const [part] = words('shi');
    expect(part.alts[0]).toBe('是');
    expect(part.alts.slice(0, 6)).toEqual(expect.arrayContaining(['时', '事']));
    expect(new Set(part.alts).size).toBe(part.alts.length);
    expect(part.alts[0]).toBe(part.text);
  });

  test('parts carry where their letters start and concatenate to the text', () => {
    const input = 'ni hao, wo shi Li Ming.';
    const result = IME.convert(input);
    expect(result.parts.map(p => p.text).join('')).toBe(result.text);
    for (const part of result.parts.filter(p => p.kind === 'word')) {
      expect(input.substr(part.start, part.raw.length)).toBe(part.raw);
    }
  });

  test('a long word can be split into its syllables (li ming → 李明, not 黎明)', () => {
    const [name] = words('Li Ming');
    expect(name.text).toBe('黎明');
    expect(name.splits).toEqual([3]);
    const split = words('Li Ming', { breaks: name.splits });
    expect(split.map(p => p.raw)).toEqual(['Li', 'Ming']);
    expect(split.map(p => p.start)).toEqual([0, 3]);
    expect(split[0].alts).toContain('李');
    expect(split[1].alts).toContain('明');
  });

  test('joined syllables split too', () => {
    const [name] = words('liming');
    expect(name.splits).toEqual([2]);
    expect(words('liming', { breaks: [2] }).map(p => p.raw)).toEqual(['li', 'ming']);
  });

  test('a long word offers the characters it would split into, among the first candidates', () => {
    const [part] = words('hao ma');
    expect(part.text).toBe('号码');
    expect(part.alts.slice(0, 4)).toContain('好吗');
  });

  test('one-syllable words have nothing to split', () => {
    expect(words('shi')[0].splits).toBeUndefined();
  });
});

describe('robustness', () => {
  test.each(['', ' ', '   ', '!!!', '？？？', '😀', '你好', "'", '-', '5', '0', ':', 'ü', 'v', 'u:'])('%j does not throw', input => {
    expect(() => IME.convert(input)).not.toThrow();
  });

  test('parts always cover the input exactly and their texts make up the result (fuzz)', () => {
    let seed = 12345;
    const random = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const pieces = [...IME.SYLLABLES.slice(0, 60), 'ǎ', 'ü', 'v', 'u:', '1', '2', '3', '4', '5', '0', ' ', ' ', "'", '-', ',', '.', '?', '"',
      '你', '好', '😀', 'X', 'hello', mark(0x301), mark(0x308), '...', '３'];
    const broken = [];
    for (let run = 0; run < 300; run++) {
      let input = '';
      for (let i = random(14) + 1; i > 0; i--) input += pieces[random(pieces.length)];
      const result = IME.convert(input);
      if (result.parts.map(p => p.raw).join('') !== input || result.parts.map(p => p.text).join('') !== result.text) broken.push(input);
    }
    expect(broken).toEqual([]);
  });

  test('long input is cut at 1000 characters and stays fast', () => {
    const started = Date.now();
    const result = IME.convert('ji'.repeat(2000));
    expect(result.parts.map(p => p.raw).join('').length).toBe(1000);
    for (const input of ['xi'.repeat(200), 'a'.repeat(300), 'zhongguo '.repeat(80), 'xian'.repeat(150), 'hello '.repeat(100)]) IME.convert(input);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  test('convert before load throws a clear error', () => {
    let fresh;
    jest.isolateModules(() => { fresh = require('../extension/lib/pinyin-ime.js'); });
    expect(() => fresh.convert('ni')).toThrow(/not loaded/);
  });
});

describe('the dictionary file', () => {
  const syllables = new Set(IME.SYLLABLES);
  const records = [];
  for (const [key, packed] of Object.entries(DATA.k)) {
    const n = key.split(' ').length;
    for (let o = 0; o < packed.length; o += 2 * n + 1) {
      records.push({ key, n, chars: packed.substr(o, n), tones: packed.substr(o + n, n), cls: packed[o + 2 * n] });
    }
  }

  test('is versioned, and credits the sources it was derived from', () => {
    expect(DATA.v).toBe(1);
    expect(typeof DATA.z).toBe('number');
    const header = fs.readFileSync(path.join(__dirname, '..', 'extension', 'lib', 'ime-data.js'), 'utf8').slice(0, 500);
    expect(header).toMatch(/jieba/);
    expect(header).toMatch(/MIT License/);
    expect(header).toMatch(/pinyin-pro/);
  });

  test('every key is a run of valid syllables and every group is a whole number of records', () => {
    const bad = Object.entries(DATA.k).filter(([key, packed]) => {
      const parts = key.split(' ');
      return !parts.every(s => syllables.has(s)) || packed.length % (2 * parts.length + 1) !== 0;
    }).map(([key]) => key);
    expect(bad).toEqual([]);
  });

  test('every record is CJK characters, tone digits 0-4 and a base-36 class', () => {
    const cjk = ch => ch.charCodeAt(0) >= 0x4e00 && ch.charCodeAt(0) <= 0x9fff;
    const bad = records.filter(r => [...r.chars].length !== r.n || ![...r.chars].every(cjk) || !/^[0-4]+$/.test(r.tones) || !/^[0-9a-z]$/.test(r.cls));
    expect(bad.map(r => r.key + ':' + r.chars)).toEqual([]);
  });

  test('is big enough to be useful: tens of thousands of words, every common character', () => {
    expect(records.length).toBeGreaterThan(60000);
    expect(records.filter(r => r.n === 1).length).toBeGreaterThan(20000);
    expect(records.filter(r => r.n >= 2).length).toBeGreaterThan(40000);
  });

  test('has every HSK word', () => {
    const hsk = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'backend', 'data', 'hsk-dictionary.json'), 'utf8')).words;
    const known = new Set(records.map(r => r.chars));
    expect(Object.keys(hsk).filter(word => !known.has(word))).toEqual([]);
  });
});

describe('quality guards (a rebuilt dictionary or a ranking change must not make these worse)', () => {
  const hsk = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'backend', 'data', 'hsk-dictionary.json'), 'utf8')).words;
  // Every third multi-character HSK word keeps this fast while still being a broad sample.
  const sample = Object.entries(hsk).filter(([word]) => [...word].length > 1).filter((_, i) => i % 3 === 0);

  test('HSK words come back from their textbook pinyin (tone marks) at least 95% of the time', () => {
    const ok = sample.filter(([word, [py]]) => text(py) === word).length;
    expect(ok / sample.length).toBeGreaterThan(0.95);
  });

  test('...and from the same pinyin without tones at least 85% of the time', () => {
    const ok = sample.filter(([word, [py]]) => text(stripMarks(py)) === word).length;
    expect(ok / sample.length).toBeGreaterThan(0.85);
  });

  test.each([
    ['wo3 shi4 xue2 sheng1.', '我是学生。'],
    ['ni3 shi4 lao3 shi1 ma?', '你是老师吗？'],
    ['wo3 ai4 ni3.', '我爱你。'],
    ['bu2 ke4 qi.', '不客气。'],
    ['wo3 xiang3 he1 shui3.', '我想喝水。'],
    ['jin1 tian1 tian1 qi4 hen3 hao3.', '今天天气很好。'],
    ['wo3 men zhu4 zai4 bei3 jing1.', '我们住在北京。'],
    ['ni3 hui4 shuo1 ying1 yu3 ma?', '你会说英语吗？'],
    ['wo3 xi3 huan xue2 xi2 han4 yu3.', '我喜欢学习汉语。'],
    ['ta1 zai4 bei3 jing1 gong1 zuo4.', '他在北京工作。'],
    ['zhe4 shi4 wo3 de peng2 you.', '这是我的朋友。'],
    ['qing3 wen4, ce4 suo3 zai4 nar3?', '请问，厕所在哪儿？'],
    ['wo3 hen3 gao1 xing4 ren4 shi ni3.', '我很高兴认识你。'],
    ['zai4 jian4, ming2 tian1 jian4!', '再见，明天见！'],
  ])('%s', (input, expected) => {
    expect(text(input)).toBe(expected);
  });
});
