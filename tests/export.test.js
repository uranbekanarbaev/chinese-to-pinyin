/** CTPExport (extension/export.js): ruby markup and the Word page. */
beforeAll(() => { global.PinyinPro = require('pinyin-pro'); global.CTPText = require('../extension/lib/text-tools.js'); self.CTPText = global.CTPText; require('../extension/export.js'); });
test('ruby markup has pinyin over each hanzi, keeps punctuation and line breaks, and escapes markup', () => {
  const html = CTPExport.rubyHtml('你好，<世界>\n再见', { toneType: 'symbol' });
  expect(html).toContain('<ruby>你<rp>(</rp><rt>nǐ</rt><rp>)</rp></ruby>');
  expect(html).toContain('，');
  expect(html).toContain('&lt;');
  expect(html).not.toContain('<世');
  expect(html.split('<br>')).toHaveLength(2);
});
test('the Word page has one table per non-empty line, pinyin row over the characters row', () => {
  const html = CTPExport.wordHtml('你好\n\n再见', { toneType: 'num' });
  expect((html.match(/<table/g) || []).length).toBe(2);
  expect(html).toContain('ni3');
  expect(html).toContain('zai4');
  expect(html.indexOf('ni3')).toBeLessThan(html.indexOf('>你<'));
});
