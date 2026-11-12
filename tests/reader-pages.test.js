/** The reader (extension/reader.js): the page choice for a document of more than one page, and what the file buttons say. */
const fs = require('fs');
const path = require('path');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8');

beforeAll(() => {
  document.body.innerHTML = read('reader.html').replace(/^[\s\S]*<body[^>]*>/, '').replace(/<script[\s\S]*$/, '');
  global.chrome.storage.sync = { get: jest.fn(async () => ({})) };
  global.self.track = jest.fn();
  global.self.CTPReaderStore = { take: jest.fn(async () => null) };
  global.self.CTPDocs = { kindOf: () => '', unRadical: t => t };
  require('../extension/reader.js');
});

describe('the pages box ("1-3, 5")', () => {
  const parse = (value, total = 10) => [...self.CTPReaderPages.parseRange(value, total)];
  test('single pages and ranges', () => expect(parse('1-3, 5')).toEqual([1, 2, 3, 5]));
  test('open ends mean the first and the last page', () => { expect(parse('8-')).toEqual([8, 9, 10]); expect(parse('-2')).toEqual([1, 2]); });
  test('a range typed backwards still works', () => expect(parse('4-2')).toEqual([2, 3, 4]));
  test('pages beyond the document and junk are ignored', () => expect(parse('9-14, x, 0, 3', 10)).toEqual([9, 10, 3]));
  test('separators may be commas, semicolons or spaces', () => expect(parse('1;3 5,7')).toEqual([1, 3, 5, 7]));
  test('a choice is written back as short ranges', () => expect(self.CTPReaderPages.rangesOf(new Set([5, 1, 2, 3, 7]))).toBe('1-3, 5, 7'));
});

describe('the buttons say what can be opened', () => {
  test('the empty reader names them too', () => expect(document.getElementById('drop').textContent).toMatch(/photo.*PDF.*Word.*subtitles.*lyrics/i));
  test('the file chooser takes exactly what the reader can read', () => expect(read('reader.html')).toMatch(/accept="image\/\*,\.pdf,\.docx,\.txt,\.srt,\.vtt,\.lrc,/));
});

describe('the file button and the empty field say little, and the right thing', () => {
  const html = read('popup-v2.html');
  test('the button names what it takes, with no hint line under it', () => {
    expect(html).toMatch(/id="open-file"[^>]*>File · Photo · Word · PDF</);
    expect(html).not.toMatch(/class="hint"/);
  });
  test('there is no logo row in the panel', () => expect(html).not.toMatch(/class="brand"/));
  test('the empty field shows a grey example: Chinese, pinyin, English', () => {
    expect(html).toMatch(/class="g-zh">.*你好！我喜欢学习中文。/);
    expect(html).toMatch(/class="g-py">nǐ hǎo! wǒ xǐ huan xué xí zhōng wén\./);
    expect(html).toMatch(/class="g-en">Hello! I like to learn Chinese\./);
  });
  test('the reader no longer explains the picker in a sentence', () => expect(read('reader.html')).not.toMatch(/The whole document is shown/));
});

describe('the page picker is part of the reader', () => {
  test('it starts hidden and has the controls', () => {
    for (const id of ['picker', 'pick-grid', 'pick-all', 'pick-none', 'pick-range', 'pick-read', 'pick-back', 'pick-more', 'pages']) expect(document.getElementById(id)).not.toBeNull();
    expect(document.body.classList.contains('picking')).toBe(false);
    expect(document.getElementById('pick-read').disabled).toBe(true);
  });
});
