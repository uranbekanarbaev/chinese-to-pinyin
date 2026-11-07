/** CTPExport (extension/export.js): ruby markup, the study sheet, the Word page and the word list. */
beforeAll(() => { global.PinyinPro = require('pinyin-pro'); global.CTPText = require('../extension/lib/text-tools.js'); self.CTPText = global.CTPText; require('../extension/export.js'); });
const options = { toneType: 'symbol' };
test('ruby markup has pinyin over each hanzi, keeps punctuation and line breaks, and escapes markup', () => {
  const html = CTPExport.rubyHtml('你好，<世界>\n再见', options);
  expect(html).toContain('<ruby>你<rp>(</rp><rt>nǐ</rt><rp>)</rp></ruby>');
  expect(html).toContain('，');
  expect(html).toContain('&lt;');
  expect(html).not.toContain('<世');
  expect(html.split('<br>')).toHaveLength(2);
});
test('the study sheet has one block per sentence, with the translation when there is one', () => {
  const data = CTPExport.study('你好。再见！\n谢谢', options, { english: line => (line.startsWith('你好') ? 'Hello.' : ''), meaning: () => '' });
  expect(data.lines.map(l => l.text)).toEqual(['你好。', '再见！', '谢谢']);
  const html = CTPExport.studyHtml(data);
  expect((html.match(/class="line"/g) || []).length).toBe(3);
  expect(html).toContain('<p class="en">Hello.</p>');
  expect(html).not.toContain('<h2>Words</h2>');           // no dictionary meanings: no table of words
});
test('the word list takes words with a meaning, skips function words and repeats, and the CSV is quoted with a BOM', () => {
  const meanings = { 你好: 'hello', 世界: 'world', 的: 'of' };
  global.CTPReadings = { syllables: x => Array.from(x).map(() => 'x'), analyze: () => [
    { hanzi: true, text: '你好', syllables: ['nǐ', 'hǎo'] }, { hanzi: true, text: '的', syllables: ['de'] }, { hanzi: true, text: '你好', syllables: ['nǐ', 'hǎo'] },
    { hanzi: false, text: '，' }, { hanzi: true, text: '世界', syllables: ['shì', 'jiè'] }, { hanzi: true, text: '没有', syllables: ['méi', 'yǒu'] } ] };
  self.CTPReadings = global.CTPReadings;
  const data = CTPExport.study('你好的，世界没有', options, { meaning: w => meanings[w] || '' });
  expect(data.words.map(w => w.word)).toEqual(['你好', '世界', '没有']);
  const csv = CTPExport.wordsCsv(data);
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv).toContain('"你好","nǐ hǎo","hello"');
  expect(csv).not.toContain('没有');
  expect(CTPExport.studyHtml(data)).toContain('<h2>Words</h2>');
  delete self.CTPReadings; delete global.CTPReadings;
});
test('the Word page has pinyin over the characters in a table per sentence', () => {
  const html = CTPExport.studyWord(CTPExport.study('你好\n再见', { toneType: 'num' }, {}));
  expect((html.match(/<table/g) || []).length).toBe(2);
  expect(html.indexOf('ni3')).toBeLessThan(html.indexOf('>你<'));
});
