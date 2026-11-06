/**
 * @jest-environment node
 *
 * The reading engine (extension/lib/readings.js + readings-hsk.js + the word list) against a hand-written corpus
 * of difficult readings (tests/readings-corpus.txt): polyphones in context (行长 háng zhǎng, 长得 zhǎng de, 还钱 huán qián),
 * neutral tones (朋友 péng you), 一/不 sandhi, surnames, place names and idioms.
 * It loads the REAL files, including the real pinyin-pro (the shared setup only mocks it for the other suites).
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const lib = file => fs.readFileSync(path.join(__dirname, '..', 'extension', 'lib', file), 'utf8');
function engine({ wordList }) {
  const ctx = { console }; ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx);
  for (const file of ['pinyin-pro.js', 'zhuyin.js', 'readings.js', 'readings-hsk.js', 'lexicon.js']) vm.runInContext(lib(file), ctx);
  if (wordList) { vm.runInContext(lib('hsk-words.js'), ctx); vm.runInContext(lib('lexicon-data.js'), ctx); ctx.CTPReadings.load(ctx.CTPLexicon.entries()); }
  return ctx.CTPReadings;
}
const corpus = fs.readFileSync(path.join(__dirname, 'readings-corpus.txt'), 'utf8').split('\n')
  .filter(line => line && !line.startsWith('#')).map(line => line.split('|').map(part => part.trim()));
const hanziReadings = (readings, text) => {
  const chars = Array.from(text);
  return readings.syllables(text).filter((_, at) => readings.HANZI.test(chars[at])).join(' ');
};

describe('with the word list (what the popup and annotated pages use)', () => {
  const readings = engine({ wordList: true });
  test('the corpus has the size it should', () => expect(corpus.length).toBeGreaterThan(550));
  test.each(corpus)('%s → %s', (text, expected) => expect(hanziReadings(readings, text)).toBe(expected));

  test('the 13 checks of the competitor study: 13 of 13', () => {
    const text = '今天早上我去银行办理业务，行长告诉我一个好消息：我的贷款方案已经通过了。银行行长长得很高。他还没还钱。我喜欢音乐，也喜欢快乐的生活。重庆是一座很重要的城市。';
    const line = readings.syllables(text).join(' ');
    for (const part of ['yín háng bàn', 'háng zhǎng gào', 'háng zhǎng zhǎng de', 'hái méi huán qián', 'yīn yuè', 'kuài lè', 'chóng qìng', 'zhòng yào', 'tōng guò le', 'wǒ de dài']) expect(line).toContain(part);
  });
  test('digits, Latin words and e-mail stay as written', () => {
    const line = readings.syllables('我的手机号码是13800138000，邮箱是test@example.com').join('');
    expect(line).toContain('13800138000');
    expect(line).toContain('test@example.com');
  });
  test('tone styles: numbers, none, zhuyin', () => {
    expect(readings.syllables('朋友', { toneType: 'num' }).join(' ')).toBe('peng2 you5');
    expect(readings.syllables('银行', { toneType: 'none' }).join(' ')).toBe('yin hang');
    expect(readings.syllables('银行', { toneType: 'zhuyin' }).join(' ')).toBe('ㄧㄣˊ ㄏㄤˊ');
  });
  test('sandhi can be switched off: 一个 yí gè → yī gè, 不是 bú shì → bù shì', () => {
    expect(readings.syllables('一个不是', { sandhi: true }).join(' ')).toBe('yí gè bú shì');
    expect(readings.syllables('一个不是', { sandhi: false }).join(' ')).toBe('yī gè bù shì');
  });
  test('a word is not read from a neighbouring word: 东西方 stays dōng xī fāng', () => {
    expect(readings.syllables('东西方文化').join(' ')).toBe('dōng xī fāng wén huà');
  });
  test('土地 is a noun (dì), 慢慢地 an adverb (de), 把地扫干净 keeps dì', () => {
    expect(readings.syllables('土地').join(' ')).toBe('tǔ dì');
    expect(readings.syllables('慢慢地走').join(' ')).toBe('màn màn de zǒu');
    expect(readings.syllables('把地扫干净').join(' ')).toBe('bǎ dì sǎo gān jìng');
  });
});

describe('before the word list has arrived (safe subset, never worse than pinyin-pro)', () => {
  const readings = engine({ wordList: false });
  test.each([['银行', 'yín háng'], ['行长', 'háng zhǎng'], ['长得', 'zhǎng de'], ['还钱', 'huán qián'], ['得到', 'dé dào'], ['觉得', 'jué de'], ['朋友', 'péng you'], ['土地', 'tǔ dì']])(
    '%s → %s', (text, expected) => expect(hanziReadings(readings, text)).toBe(expected));
});
