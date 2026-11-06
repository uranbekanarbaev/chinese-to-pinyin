/* CTPExport — the result as a document, on this device.
     CTPExport.rubyHtml(text, options)   <ruby> markup (pinyin over each character)
     CTPExport.wordHtml(text, options)   a page Word opens: pinyin over each character in a table, one block per line
   `options` are the reading options of the popup (toneType, sandhi …). Used by the "Export" menu of the popup. */
(() => {
  const HANZI = /[\u3400-\u9fff\uf900-\ufaff]/u;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lines = text => String(text || '').replace(/\r/g, '').split('\n');
  const cells = (line, options) => {
    const chars = Array.from(line), syllables = self.CTPText.syllables(line, options);
    return chars.map((ch, at) => ({ ch, py: HANZI.test(ch) ? syllables[at] : '' }));
  };
  function rubyHtml(text, options = {}) {
    return lines(text).map(line => cells(line, options).map(c => c.py ? `<ruby>${esc(c.ch)}<rp>(</rp><rt>${esc(c.py)}</rt><rp>)</rp></ruby>` : esc(c.ch)).join('')).join('<br>\n');
  }
  function wordHtml(text, options = {}) {
    const blocks = lines(text).filter(l => l.trim()).map(line => {
      const row = cells(line, options);
      const top = row.map(c => `<td style="text-align:center;font:10pt Arial;color:#2458d6;padding:0 2pt">${esc(c.py)}</td>`).join('');
      const bottom = row.map(c => `<td style="text-align:center;font:18pt 'SimSun','Songti SC',serif;padding:0 2pt">${esc(c.ch)}</td>`).join('');
      return `<table style="border-collapse:collapse;margin:0 0 10pt"><tr>${top}</tr><tr>${bottom}</tr></table>`;
    });
    return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>Chinese with pinyin</title></head><body>${blocks.join('\n')}</body></html>`;
  }
  self.CTPExport = { rubyHtml, wordHtml };
})();
