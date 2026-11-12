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
  test('the popup lists the kinds of file', () => {
    const html = read('popup-v2.html');
    expect(html).toMatch(/id="open-file"[^>]*>📄 Open a file</);
    expect(html).toMatch(/class="hint">Photo · PDF · Word · text · subtitles/);
  });
  test('the empty reader names them too', () => expect(document.getElementById('drop').textContent).toMatch(/photo.*PDF.*Word.*subtitles.*lyrics/i));
  test('the file chooser takes exactly what the reader can read', () => expect(read('reader.html')).toMatch(/accept="image\/\*,\.pdf,\.docx,\.txt,\.srt,\.vtt,\.lrc,/));
});

describe('the page picker is part of the reader', () => {
  test('it starts hidden and has the controls', () => {
    for (const id of ['picker', 'pick-grid', 'pick-all', 'pick-none', 'pick-range', 'pick-read', 'pick-back', 'pages']) expect(document.getElementById(id)).not.toBeNull();
    expect(document.body.classList.contains('picking')).toBe(false);
    expect(document.getElementById('pick-read').disabled).toBe(true);
  });
});
