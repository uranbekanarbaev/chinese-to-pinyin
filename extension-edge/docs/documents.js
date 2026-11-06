/* CTPDocs — text from a file the person gives the popup, on this device.
     CTPDocs.read(file, {onStatus}) → Promise<{text, kind, truncated}>
   Pictures go to the on-device text recognition (ocr/), PDF text is read with pdf.js (pages without text — scans — are
   recognised the same way), .txt/.srt/.lrc are read as text (subtitle numbers, times and lyric stamps are removed).
   Nothing is uploaded. */
(() => {
  const LIMIT = 5000;               // characters kept: the popup stays fast and the result readable
  const HANZI = /[㐀-鿿豈-﫿]/;
  const kindOf = file => {
    const name = (file.name || '').toLowerCase();
    if (/^image\//.test(file.type) || /\.(png|jpe?g|webp|bmp|gif)$/.test(name)) return 'image';
    if (file.type === 'application/pdf' || /\.pdf$/.test(name)) return 'pdf';
    if (/\.(srt|vtt)$/.test(name)) return 'subtitles';
    if (/\.lrc$/.test(name)) return 'lyrics';
    if (/^text\//.test(file.type) || /\.(txt|md|text)$/.test(name)) return 'text';
    return '';
  };
  // PDF fonts often map characters to the Kangxi radical forms (⾏ ⻓ ⼀): turn them back into the ordinary characters, and leave punctuation alone.
  const SIMPLIFIED_RADICALS = { '⻔': '门', '⻓': '长', '⻢': '马', '⻅': '见', '⻉': '贝', '⻛': '风', '⻜': '飞', '⻩': '黄', '⻬': '齐', '⻯': '龙', '⻚': '页', '⻦': '鸟', '⻨': '麦', '⻥': '鱼', '⻳': '龟', '⻘': '青', '⻤': '鬼', '⻆': '角' };
  const unRadical = text => text.replace(/[\u2e80-\u2fdf]/g, ch => SIMPLIFIED_RADICALS[ch] || ch.normalize('NFKC'));
  const cleanSubtitles = text => text.replace(/\r/g, '').split('\n').filter(line => line.trim() && !/^\d+$/.test(line.trim()) && !/-->/.test(line) && !/^WEBVTT/.test(line)).join('\n');
  const cleanLyrics = text => text.replace(/\r/g, '').split('\n').map(line => line.replace(/\[[^\]]*\]/g, '').trim()).filter(Boolean).join('\n');
  const chineseLines = lines => lines.filter(line => HANZI.test(line.text)).map(line => line.text).join('\n');
  async function readImage(file, onStatus) {
    onStatus && onStatus('Reading the picture…');
    const result = await self.CTPOcr.recognize(file);
    return chineseLines(result.lines);
  }
  let pdfjs = null;
  async function readPdf(file, onStatus) {
    pdfjs = pdfjs || await import(chrome.runtime.getURL('docs/pdfjs/pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('docs/pdfjs/pdf.worker.min.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: chrome.runtime.getURL('docs/pdfjs/cmaps/'), cMapPacked: true, isEvalSupported: false }).promise;
    const pages = Math.min(doc.numPages, 30);
    let text = '';
    for (let number = 1; number <= pages && text.length < LIMIT; number++) {
      onStatus && onStatus(`Reading the PDF… page ${number} of ${pages}`);
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      let pageText = content.items.map(item => item.str + (item.hasEOL ? '\n' : '')).join('');
      if (!HANZI.test(pageText)) {                       // a scan: draw the page and recognise it
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        onStatus && onStatus(`Recognising the text on page ${number} of ${pages}…`);
        pageText = chineseLines((await self.CTPOcr.recognize(await createImageBitmap(canvas))).lines);
      }
      pageText = unRadical(pageText);
      if (pageText.trim()) text += (text ? '\n' : '') + pageText.trim();
    }
    return text;
  }
  async function read(file, options = {}) {
    const kind = kindOf(file);
    if (!kind) throw new Error('This file type is not supported. Use a picture, a PDF, or a .txt/.srt/.lrc file.');
    let text = '';
    if (kind === 'image') text = await readImage(file, options.onStatus);
    else if (kind === 'pdf') text = await readPdf(file, options.onStatus);
    else {
      const raw = await file.text();
      text = kind === 'subtitles' ? cleanSubtitles(raw) : kind === 'lyrics' ? cleanLyrics(raw) : raw;
    }
    text = text.replace(/\n{3,}/g, '\n\n').trim();
    const chars = Array.from(text), truncated = chars.length > LIMIT;
    return { text: truncated ? chars.slice(0, LIMIT).join('') : text, kind, truncated, total: chars.length };
  }
  self.CTPDocs = { read, kindOf, LIMIT, cleanSubtitles, cleanLyrics, unRadical };
})();
