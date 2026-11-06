/**
 * extension/lib/text-tools.js (CTPText): the pinyin text that gets copied and saved, the portions
 * the voice service is asked for, and the speaker that plays them.
 */
const realPinyinPro = require('pinyin-pro');

let T;
beforeAll(() => {
  global.PinyinPro = realPinyinPro;
  T = require('../extension/lib/text-tools.js');
});

describe('pinyinLine — pinyin for copying, with digits and Latin text left whole', () => {
  const line = (text, options) => T.pinyinLine(text, options);

  test('digits stay whole numbers instead of "2 3" (the copy bug)', () => {
    expect(line('全國行政區域劃分為23個省[註 7]、5個自治區')).toBe('quán guó xíng zhèng qū yù huá fēn wéi 23 gè shěng [zhù 7]、 5 gè zì zhì qū');
    expect(line('面積約960萬平方公里[14]，位居世界第三位')).toBe('miàn jī yuē 960 wàn píng fāng gōng lǐ [14]， wèi jū shì jiè dì sān wèi');
    expect(line('2024年')).toBe('2024 nián');
  });

  test('Latin words, letters+digits, decimals and percentages stay whole', () => {
    expect(line('Hello世界')).toBe('Hello shì jiè');
    expect(line('iPhone15手机')).toBe('iPhone15 shǒu jī');
    expect(line('增长3.5%')).toBe('zēng zhǎng 3.5%');
    expect(line('价格1,000元')).toBe('jià gé 1,000 yuán');
    expect(line('a.com和b.cn')).toBe('a.com hé b.cn');
    expect(line("don't")).toBe("don't");
  });

  test.each([
    ['23個', '23 gè'],
    ['個23', 'gè 23'],
    ['為23個省', 'wéi 23 gè shěng'],
    ['A你B', 'A nǐ B'],
    ['你A', 'nǐ A'],
    ['A你', 'A nǐ'],
    ['你2好', 'nǐ 2 hǎo'],
  ])('a syllable and the digits or letters next to it are separated by a space, never glued: %s', (text, expected) => {
    expect(line(text)).toBe(expected);
  });

  test('punctuation and brackets attach to their neighbours the way they are written', () => {
    expect(line('你好，世界。')).toBe('nǐ hǎo， shì jiè。');
    expect(line('你好（世界）！')).toBe('nǐ hǎo （shì jiè）！');
    expect(line('他说：“你好。”')).toBe('tā shuō： “nǐ hǎo。”');
    expect(line('[註 6][15]')).toBe('[zhù 6][15]');
  });

  test('a word that was read in context keeps its context reading: 银行 is yín háng', () => {
    expect(line('银行')).toBe('yín háng');
    expect(T.syllables('银行')).toEqual(['yín', 'háng']);
  });

  test('line breaks and blank lines survive; runs of spaces collapse', () => {
    expect(line('你好\n世界')).toBe('nǐ hǎo\nshì jiè');
    expect(line('你好\n\n世界')).toBe('nǐ hǎo\n\nshì jiè');
    expect(line('你好   world  \n 世界')).toBe('nǐ hǎo world\nshì jiè');
    expect(line('  你好  ')).toBe('nǐ hǎo');
  });

  test('tone style and syllable separator are honoured', () => {
    expect(line('你好 23个', { toneType: 'num' })).toBe('ni3 hao3 23 ge4');
    expect(line('你好', { toneType: 'none' })).toBe('ni hao');
    expect(line('你好世界', { separator: '  ' })).toBe('nǐ  hǎo  shì  jiè');
    expect(line('你好 world 23个', { separator: '  ' })).toBe('nǐ  hǎo world 23  gè');
  });

  test('text without Chinese is returned as written; empty input gives an empty string', () => {
    expect(line('Hello, world! (3.5%)')).toBe('Hello, world! (3.5%)');
    expect(line('')).toBe('');
    expect(line(undefined)).toBe('');
    expect(line(null)).toBe('');
  });

  test('characters outside the BMP keep the syllables aligned', () => {
    const text = 'a😀你好𠮷b';
    expect(T.syllables(text)).toHaveLength(Array.from(text).length);
    expect(line(text)).toContain('😀');
    expect(line(text)).toContain('nǐ hǎo');
  });

  test('a long text is converted quickly', () => {
    const started = Date.now();
    const out = line('全國行政區域劃分為23個省[註 7]、5個自治區。'.repeat(500));
    expect(out.length).toBeGreaterThan(10000);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test('falls back to one call per character when the library cannot return an array', () => {
    const saved = global.PinyinPro;
    global.PinyinPro = { pinyin: (text, options) => (options.type === 'array' ? 'not an array' : text === '你' ? 'nǐ' : text === '好' ? 'hǎo' : text) };
    try { expect(T.pinyinLine('你好23')).toBe('nǐ hǎo 23'); } finally { global.PinyinPro = saved; }
  });
});

describe('splitForSpeech — portions of at most 100 characters', () => {
  const len = s => Array.from(s).length;
  const speakable = s => (s.match(/[\p{L}\p{N}]/gu) || []).join('');

  test('a short text is one portion; nothing speakable is no portion', () => {
    expect(T.splitForSpeech('你好')).toEqual(['你好']);
    expect(T.splitForSpeech('  你好。  ')).toEqual(['你好。']);
    expect(T.splitForSpeech('')).toEqual([]);
    expect(T.splitForSpeech('   ')).toEqual([]);
    expect(T.splitForSpeech('。。。！？')).toEqual([]);
    expect(T.splitForSpeech(undefined)).toEqual([]);
  });

  test('portions end at sentence ends and are packed up to the limit', () => {
    const sentence = '这是第一句话。';                    // 7 characters
    const portions = T.splitForSpeech(sentence.repeat(30));
    expect(portions.map(len)).toEqual([98, 98, 14]);       // 14 sentences fit in 100, the 15th does not
    for (const portion of portions) expect(portion.endsWith('。')).toBe(true);
  });

  test('a sentence longer than the limit is cut at its commas, then anywhere', () => {
    const clauses = ('很长很长很长很长很长，').repeat(20);   // 200 characters, commas every 11
    const cut = T.splitForSpeech(clauses);
    expect(cut.every(p => len(p) <= 100)).toBe(true);
    expect(cut.every(p => p.endsWith('，'))).toBe(true);
    const solid = T.splitForSpeech('很'.repeat(250));
    expect(solid.map(len)).toEqual([100, 100, 50]);
  });

  test('the limit counts characters, so an emoji or astral hanzi is one', () => {
    expect(T.splitForSpeech('你'.repeat(100)).map(len)).toEqual([100]);
    expect(T.splitForSpeech('你'.repeat(101)).map(len)).toEqual([100, 1]);
    expect(T.splitForSpeech('𠮷'.repeat(101)).map(len)).toEqual([100, 1]);
  });

  test('decimals and addresses are not cut at their dot; Latin sentences keep their spaces', () => {
    expect(T.splitForSpeech('增长了3.5%。明天更好')).toEqual(['增长了3.5%。明天更好']);
    expect(T.splitForSpeech('Hello world. How are you?')).toEqual(['Hello world. How are you?']);
  });

  test('lines are separate pieces and are packed together when they fit', () => {
    expect(T.splitForSpeech('你好\n\n世界')).toEqual(['你好世界']);
    const lines = Array.from({ length: 60 }, (_, i) => `第${i}行内容`).join('\n');
    const portions = T.splitForSpeech(lines);
    expect(portions.length).toBeGreaterThan(3);
    expect(portions.every(p => len(p) <= 100)).toBe(true);
  });

  test('a custom limit works', () => {
    expect(T.splitForSpeech('你好世界', 2)).toEqual(['你好', '世界']);
  });

  test('no speakable character is ever lost or invented (fuzz)', () => {
    let seed = 7;
    const random = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const bits = ['你', '好', '世界', '，', '。', '！', '?', '.', ',', '、', ';', ' ', '\n', 'abc', '123', '3.5', '“', '”', '😀', '很长很长很长'];
    for (let run = 0; run < 400; run++) {
      let text = '';
      for (let i = random(400) + 1; i > 0; i--) text += bits[random(bits.length)];
      const portions = T.splitForSpeech(text);
      expect(portions.every(p => len(p) <= T.SPEECH_PORTION && p.trim() === p && /[\p{L}\p{N}]/u.test(p))).toBe(true);
      expect(speakable(portions.join(''))).toBe(speakable(text));
    }
  });
});

describe('firstCharacters', () => {
  test('keeps at most n characters, trimmed, without splitting an astral character', () => {
    expect(T.firstCharacters('你好世界', 2)).toBe('你好');
    expect(T.firstCharacters('  你好  ', 10)).toBe('你好');
    expect(T.firstCharacters('𠮷𠮷𠮷', 2)).toBe('𠮷𠮷');
    expect(T.firstCharacters('', 5)).toBe('');
    expect(T.firstCharacters(undefined, 5)).toBe('');
    expect(Array.from(T.firstCharacters('你'.repeat(500), 100))).toHaveLength(100);
  });
});

describe('createSpeaker — a long text played portion by portion', () => {
  let events, audios;
  class FakeAudio {
    constructor(url) { this.url = url; this.paused = false; audios.push(this); events.push(`audio:${url}`); }
    play() { setTimeout(() => this.onended && !this.paused && this.onended(), 5); return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const three = ['一二三。', '四五六。', '七八九。'].join('');
  const speaker = (fetchAudio, options) => T.createSpeaker(fetchAudio, { Audio: FakeAudio, max: 4, ...options });
  const blobOf = text => `blob:${text}`;

  beforeEach(() => {
    events = []; audios = [];
    global.URL.createObjectURL = jest.fn(blob => blob);
    global.URL.revokeObjectURL = jest.fn();
  });

  test('reads every portion in order, fetching the next one while the current one plays', async () => {
    const s = speaker(async text => { events.push(`fetch:${text}`); return blobOf(text); });
    const progress = [];
    const result = await s.play(three, (n, total) => progress.push([n, total]));
    expect(result).toEqual({ played: 3, total: 3, stopped: false });
    expect(progress).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(events).toEqual(['fetch:一二三。', 'fetch:四五六。', 'audio:blob:一二三。', 'fetch:七八九。', 'audio:blob:四五六。', 'audio:blob:七八九。']);
    expect(global.URL.revokeObjectURL).toHaveBeenCalledTimes(3);
    expect(s.busy).toBe(false);
  });

  test('a short text is a single request', async () => {
    const fetchAudio = jest.fn(async text => blobOf(text));
    const result = await T.createSpeaker(fetchAudio, { Audio: FakeAudio }).play('你好');
    expect(result).toEqual({ played: 1, total: 1, stopped: false });
    expect(fetchAudio).toHaveBeenCalledTimes(1);
    expect(fetchAudio).toHaveBeenCalledWith('你好');
  });

  test('nothing to speak: no request at all', async () => {
    const fetchAudio = jest.fn();
    const s = speaker(fetchAudio);
    expect(await s.play('。。。')).toEqual({ played: 0, total: 0, stopped: false });
    expect(await s.play('')).toEqual({ played: 0, total: 0, stopped: false });
    expect(fetchAudio).not.toHaveBeenCalled();
    expect(s.busy).toBe(false);
  });

  test('stop() ends playback after the current audio is paused, and asks for nothing more', async () => {
    const fetchAudio = jest.fn(async text => blobOf(text));
    const s = speaker(fetchAudio);
    const playing = s.play(three);
    await new Promise(resolve => setTimeout(resolve, 1));
    expect(s.busy).toBe(true);
    s.stop();
    const result = await playing;
    expect(result.stopped).toBe(true);
    expect(result.played).toBeLessThan(3);
    expect(audios[0].paused).toBe(true);
    expect(fetchAudio.mock.calls.length).toBeLessThanOrEqual(2);   // at most the one prefetched portion
    expect(s.busy).toBe(false);
  });

  test('playing again while busy replaces the first playback', async () => {
    const s = speaker(async text => blobOf(text));
    const first = s.play(three);
    await new Promise(resolve => setTimeout(resolve, 1));
    const second = await s.play('九九九九');
    expect((await first).stopped).toBe(true);
    expect(second).toEqual({ played: 1, total: 1, stopped: false });
  });

  test('a failed request stops the reading and says how far it got; the error is kept as it was', async () => {
    const limit = Object.assign(new Error('Daily voice limit reached (3,000 characters). Try again tomorrow.'), { status: 429 });
    const s = speaker(async text => { if (text.startsWith('四')) throw limit; return blobOf(text); });
    await expect(s.play(three)).rejects.toMatchObject({ status: 429, played: 1, total: 3, message: expect.stringMatching(/Daily voice limit/) });
    expect(s.busy).toBe(false);
    expect(audios).toHaveLength(1);
  });

  test('a failed first request reports nothing played', async () => {
    const s = speaker(async () => { throw Object.assign(new Error('offline'), { offline: true }); });
    await expect(s.play(three)).rejects.toMatchObject({ played: 0, total: 3, offline: true });
  });

  test('a prefetched request that fails after stop() is not an unhandled rejection', async () => {
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    const s = speaker(async text => { if (text.startsWith('四')) throw new Error('boom'); return blobOf(text); });
    const playing = s.play(three);
    await new Promise(resolve => setTimeout(resolve, 1));
    s.stop();
    await playing;
    await new Promise(resolve => setTimeout(resolve, 20));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  test('a playback error is reported with the same annotations', async () => {
    class BrokenAudio { constructor() { setTimeout(() => this.onerror && this.onerror(), 1); } play() { return new Promise(() => {}); } pause() {} }
    const s = T.createSpeaker(async text => blobOf(text), { Audio: BrokenAudio, max: 4 });
    await expect(s.play(three)).rejects.toMatchObject({ message: 'Could not play audio', played: 0, total: 3 });
  });
});
