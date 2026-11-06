/** CTPDocs (extension/docs/documents.js): which files it takes and how subtitles, lyrics and PDF radicals are cleaned. */
beforeAll(() => { global.chrome = global.chrome || {}; require('../extension/docs/documents.js'); });

describe('kindOf', () => {
  test.each([
    [{ name: 'a.png', type: 'image/png' }, 'image'], [{ name: 'shot', type: 'image/jpeg' }, 'image'], [{ name: 'b.PDF', type: '' }, 'pdf'],
    [{ name: 'c.srt', type: '' }, 'subtitles'], [{ name: 'c.vtt', type: 'text/vtt' }, 'subtitles'], [{ name: 'd.lrc', type: '' }, 'lyrics'],
    [{ name: 'e.txt', type: 'text/plain' }, 'text'], [{ name: 'f.docx', type: 'application/vnd.openxmlformats' }, ''],
  ])('%j → %s', (file, kind) => expect(CTPDocs.kindOf(file)).toBe(kind));
});
describe('cleaning', () => {
  test('subtitles lose numbers and times, keep the lines', () => {
    expect(CTPDocs.cleanSubtitles('1\r\n00:00:01,000 --> 00:00:03,000\r\n你好，世界。\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\n再见\r\n')).toBe('你好，世界。\n再见');
  });
  test('lyrics lose the time stamps and the tags', () => {
    expect(CTPDocs.cleanLyrics('[ti:歌]\n[00:01.00]你好\n[00:05.50]世界')).toBe('你好\n世界');
  });
  test('PDF radical forms become the ordinary characters, punctuation stays', () => {
    expect(CTPDocs.unRadical('银⾏⻓告⼀，。')).toBe('银行长告一，。');
  });
});
describe('read', () => {
  test('a text file is read as it is and cut at the limit', async () => {
    const long = '你'.repeat(CTPDocs.LIMIT + 10);
    const result = await CTPDocs.read({ name: 'a.txt', type: 'text/plain', text: async () => long });
    expect(result.truncated).toBe(true);
    expect(Array.from(result.text)).toHaveLength(CTPDocs.LIMIT);
    expect(result.total).toBe(CTPDocs.LIMIT + 10);
  });
  test('an unknown file type is refused in words', async () => {
    await expect(CTPDocs.read({ name: 'a.docx', type: '' })).rejects.toThrow(/not supported/);
  });
});
