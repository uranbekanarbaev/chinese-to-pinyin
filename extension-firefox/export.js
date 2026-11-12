/* CTPExport — the result as something to study from, on this device.
     rubyHtml(text, options)                 <ruby> markup (pinyin over each character)
     study(text, options, extras)            {lines:[{text, english}], words:[{word, pinyin, meaning}]}
     studyHtml(data)                         the study sheet for the printer / "save as PDF" (styled by print.css)
     studyWord(data)                         the same sheet as a page Word opens (pinyin over each character in tables)
     wordsCsv(data)                          the word list for flashcard apps (word, pinyin, meaning; UTF-8 with BOM)
   `options` are the reading options of the popup. `extras.english(line)` gives a translation if one is known, `extras.meaning(word)` a dictionary meaning. */
(() => {
  const HANZI = /[㐀-鿿豈-﫿]/u;
  const T = key => (self.CTPI18n ? self.CTPI18n.t(key) : key);   // the headings of the sheet are in the language of the person
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lines = text => String(text || '').replace(/\r/g, '').split('\n');
  const cells = (line, options) => {
    const chars = Array.from(line), syllables = self.CTPText.syllables(line, options);
    return chars.map((ch, at) => ({ ch, py: HANZI.test(ch) ? syllables[at] : '' }));
  };
  const ruby = (line, options) => cells(line, options).map(c => c.py ? `<ruby>${esc(c.ch)}<rp>(</rp><rt>${esc(c.py)}</rt><rp>)</rp></ruby>` : esc(c.ch)).join('');
  const rubyHtml = (text, options = {}) => lines(text).map(line => ruby(line, options)).join('<br>\n');

  const FUNCTION_WORDS = new Set(Array.from('的了是在吗吧呢啊呀嘛着过也都就还又和与及'));
  function study(text, options = {}, extras = {}) {
    // one block per sentence: a long paragraph would wrap in the middle of a word with its pinyin
    const sentences = line => line.match(/[^。！？!?；;]+[。！？!?；;”’」』）)"']*|[。！？!?；;]+/g) || [line];
    const rows = lines(text).filter(line => line.trim()).flatMap(line => sentences(line).map(part => part.trim()).filter(Boolean))
      .map(part => ({ text: part, english: (extras.english && extras.english(part)) || '' }));
    const words = [], seen = new Set();
    if (self.CTPReadings && self.CTPReadings.analyze) {
      for (const piece of self.CTPReadings.analyze(rows.map(r => r.text).join('\n'), { ...options, toneType: 'symbol' })) {
        if (!piece.hanzi || seen.has(piece.text) || !HANZI.test(piece.text) || FUNCTION_WORDS.has(piece.text)) continue;
        seen.add(piece.text);
        words.push({ word: piece.text, pinyin: piece.syllables.join(' '), meaning: (extras.meaning && extras.meaning(piece.text)) || '' });
      }
    }
    return { lines: rows, words, options };
  }
  const withMeaning = data => data.words.filter(w => w.meaning);

  function studyHtml(data) {
    const body = data.lines.map(row => `<section class="line"><p class="zh">${ruby(row.text, data.options)}</p>${row.english ? `<p class="en">${esc(row.english)}</p>` : ''}</section>`).join('\n');
    const words = withMeaning(data);
    const table = words.length ? `<h2>${T('Words')}</h2><table class="words"><tr><th>${T('Word')}</th><th>Pinyin</th><th>${T('Meaning')}</th></tr>${words.map(w => `<tr><td class="w">${esc(w.word)}</td><td class="p">${esc(w.pinyin)}</td><td>${esc(w.meaning)}</td></tr>`).join('')}</table>` : '';
    return `${body}\n${table}`;
  }
  function studyWord(data) {
    const blocks = data.lines.map(row => {
      const parts = cells(row.text, data.options);
      const top = parts.map(c => `<td style="text-align:center;font:10pt Arial;color:#2458d6;padding:0 2pt">${esc(c.py)}</td>`).join('');
      const bottom = parts.map(c => `<td style="text-align:center;font:18pt 'SimSun','Songti SC',serif;padding:0 2pt">${esc(c.ch)}</td>`).join('');
      return `<table style="border-collapse:collapse;margin:0 0 4pt"><tr>${top}</tr><tr>${bottom}</tr></table>${row.english ? `<p style="font:11pt Arial;color:#555;margin:0 0 12pt">${esc(row.english)}</p>` : '<p style="margin:0 0 8pt"></p>'}`;
    });
    const words = withMeaning(data);
    const table = words.length ? `<h2 style="font:bold 14pt Arial">${T('Words')}</h2><table style="border-collapse:collapse;width:100%">${words.map(w => `<tr><td style="border-bottom:1px solid #ccc;font:15pt 'SimSun','Songti SC',serif;padding:3pt 8pt">${esc(w.word)}</td><td style="border-bottom:1px solid #ccc;font:11pt Arial;color:#2458d6;padding:3pt 8pt">${esc(w.pinyin)}</td><td style="border-bottom:1px solid #ccc;font:11pt Arial;padding:3pt 8pt">${esc(w.meaning)}</td></tr>`).join('')}</table>` : '';
    return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${T('Chinese with pinyin')}</title></head><body>${blocks.join('\n')}${table}</body></html>`;
  }
  const csvCell = value => '"' + String(value).replace(/"/g, '""') + '"';
  function wordsCsv(data) {
    return '﻿' + withMeaning(data).map(w => [w.word, w.pinyin, w.meaning].map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  self.CTPExport = { rubyHtml, study, studyHtml, studyWord, wordsCsv };
})();
