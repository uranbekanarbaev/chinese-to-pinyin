/** CTPKind (extension/lib/text-kind.js): what the letters in a box look like — Chinese, pinyin or English. */
beforeAll(() => { require('../extension/lib/pinyin-ime.js'); require('../extension/lib/text-kind.js'); });
const kind = text => CTPKind.classify(text);

describe('Chinese', () => {
  test.each(['你好', '我 love 你', 'hello 世界'])('%s', text => expect(kind(text).kind).toBe('chinese'));
});
describe('pinyin', () => {
  test.each(['nǐ hǎo', 'ni3 hao3', 'ni3hao3', 'wǒ xǐ huan xué xí zhōng wén', 'ni hao', 'wo ai ni', "xi'an", 'zhongwen', 'nihao', 'wo xiang he cha', 'nǚ'])('%s is pinyin, and not an English word', text => {
    expect(kind(text)).toEqual({ kind: 'pinyin', ambiguous: false });
  });
  test.each(['he', 'you', 'can', 'ni', 'banana', 'you can'])('%s is pinyin written without tones that is also English: both are offered', text => {
    expect(kind(text)).toEqual({ kind: 'pinyin', ambiguous: true });
  });
  test('tones settle it even for an English-looking word', () => expect(kind('hé')).toEqual({ kind: 'pinyin', ambiguous: false }));
});
describe('English', () => {
  test.each(['hello', 'thank you', 'where is the library?', "don't", 'library', 'café'])('%s', text => expect(kind(text).kind).toBe('english'));
});
describe('nothing to say', () => {
  test.each(['', '   ', 'a', 'h', '123', '!!', 'привет', 'ひらがな'])('"%s"', text => expect(kind(text).kind).toBe('none'));
});
