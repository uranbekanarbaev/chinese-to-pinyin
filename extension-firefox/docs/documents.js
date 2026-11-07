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
    if (/\.docx$/.test(name)) return 'docx';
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
  // .docx is a zip: the text is in word/document.xml, which is stored deflated (the browser can inflate it)
  const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
  const xmlToText = xml => xml.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|apos);/g, m => entities[m]).replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n));
  async function readDocx(file) {
    const bytes = new Uint8Array(await file.arrayBuffer()), view = new DataView(bytes.buffer);
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw new Error('This is not a Word (.docx) document.');
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    for (let n = 0; n < count && view.getUint32(at, true) === 0x02014b50; n++) {
      const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true), offset = view.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + extra + comment;
      if (name !== 'word/document.xml') continue;
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true), data = bytes.subarray(start, start + size);
      const xml = method === 0 ? new TextDecoder().decode(data) : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      return xmlToText(xml);
    }
    throw new Error('No text was found in this document.');
  }
  let pdfjs = null;
  async function readPdf(file, onStatus) {
    pdfjs = pdfjs || await import(chrome.runtime.getURL('docs/pdfjs/pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('docs/pdfjs/pdf.worker.min.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: chrome.runtime.getURL('docs/pdfjs/cmaps/'), cMapPacked: true, isEvalSupported: false }).promise;
    const pages = Math.min(doc.numPages, 30);
    let text = '';
    for (let number = 1; number <= pages && text.length < LIMIT; number++) {
      onStatus && onStatus('Reading the PDF…');
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      let pageText = content.items.map(item => item.str + (item.hasEOL ? '\n' : '')).join('');
      if (!HANZI.test(pageText)) {                       // a scan: draw the page and recognise it
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        onStatus && onStatus('Reading the PDF…');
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
    else if (kind === 'docx') text = await readDocx(file);
    else {
      const raw = await file.text();
      text = kind === 'subtitles' ? cleanSubtitles(raw) : kind === 'lyrics' ? cleanLyrics(raw) : raw;
    }
    text = text.replace(/\n{3,}/g, '\n\n').trim();
    const limit = options.limit || LIMIT, chars = Array.from(text), truncated = chars.length > limit;
    return { text: truncated ? chars.slice(0, limit).join('') : text, kind, truncated, total: chars.length };
  }
  self.CTPDocs = { read, kindOf, LIMIT, cleanSubtitles, cleanLyrics, unRadical, readDocx, xmlToText };
})();
