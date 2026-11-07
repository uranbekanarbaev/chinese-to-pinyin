/* The reader page: a picture, a PDF, a Word file or a text file is opened as a small working tool. On the left the document
   itself with the pinyin written over its text (for pictures and scans the text is recognised first), on the right the text with
   pinyin and, if wanted, English. Pinyin, Chinese and English can be switched on and off, the text can be edited, listened to,
   copied and exported as a study sheet. Everything is done on this device. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const HANZI = /[㐀-鿿豈-﫿]/u;
  const SENTENCE_RE = /(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))*(?:[。！？!?]|\.(?![A-Za-z0-9]))+[”’」』）)"']*|(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))+/g;
  let format = 'symbol', sandhi = true, text = '', fileName = '';
  const previews = [];                       // { ov, lines, width, height }
  const translations = new Map();
  const options = () => ({ toneType: format === 'num' ? 'num' : format === 'none' ? 'none' : format === 'zhuyin' ? 'zhuyin' : 'symbol', sandhi, separator: ' ' });
  const status = (message, error = false) => { $('status').textContent = message; $('status').className = error ? 'error' : ''; };
  const track = (name, props = {}) => { try { self.track(name, { ...props, surface: 'reader' }); } catch (e) { /* analytics never matters */ } };
  const syllablesOf = line => (self.CTPText ? self.CTPText.syllables(line, options()) : null);
  const toneClass = syllable => {
    const marked = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(syllable);
    if (marked && self.CTPReadings) return 't' + self.CTPReadings.toneOf(syllable);
    const digit = /([1-5])$/.exec(syllable); if (digit) return 't' + digit[1];
    if (format === 'zhuyin') return /ˊ$/.test(syllable) ? 't2' : /ˇ$/.test(syllable) ? 't3' : /ˋ$/.test(syllable) ? 't4' : /^˙/.test(syllable) ? 't5' : 't1';
    return format === 'none' ? '' : 't5';
  };

  // ---- the text pane -------------------------------------------------------------------------------------------------
  const translatable = sentence => sentence.trim() && HANZI.test(sentence);
  let translating = Promise.resolve();
  function translateInto(sentence, element) {
    const key = sentence.trim();
    if (translations.has(key)) { element.textContent = translations.get(key) || 'Translation not available'; element.classList.remove('wait'); return; }
    element.textContent = '…'; element.classList.add('wait');
    translating = translating.then(async () => {
      let value = translations.get(key);
      if (value === undefined) { try { value = (await self.CTPTranslator.translate(key)).text || ''; } catch (e) { value = ''; } translations.set(key, value); }
      element.textContent = value || 'Translation not available'; element.classList.remove('wait');
    });
  }
  function chunkFor(sentence) {
    const chunk = document.createElement('div'); chunk.className = 'chunk';
    if ($('english').getAttribute('aria-pressed') === 'true' && translatable(sentence)) { const en = document.createElement('p'); en.className = 'en'; chunk.appendChild(en); translateInto(sentence, en); }
    const zh = document.createElement('div'); zh.className = 'zh';
    const chars = Array.from(sentence), syllables = syllablesOf(sentence) || [];
    chars.forEach((ch, at) => {
      if (!HANZI.test(ch)) { zh.appendChild(document.createTextNode(ch)); return; }
      const ruby = document.createElement('ruby'), base = document.createElement('span'); base.className = 'b'; base.textContent = ch;
      const rt = document.createElement('rt'); rt.textContent = syllables[at] || ''; rt.className = toneClass(rt.textContent);
      ruby.append(base, rt); zh.appendChild(ruby);
    });
    chunk.appendChild(zh);
    return chunk;
  }
  function render() {
    const view = $('view'); view.replaceChildren();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      for (const sentence of (line.match(SENTENCE_RE) || [line])) if (sentence.trim()) view.appendChild(chunkFor(sentence));
    }
  }
  function overlays() {
    const read = line => syllablesOf(line);
    for (const p of previews) self.CTPLines.fill(p.ov, p.lines, p.width, p.height, read);
  }
  const refresh = () => { render(); overlays(); };

  // ---- the document pane -----------------------------------------------------------------------------------------------
  const keepHanzi = lines => lines.filter(l => l.text && HANZI.test(l.text));
  function addPage(node, lines, width, height) {
    const page = document.createElement('div'); page.className = 'page';
    const ov = document.createElement('div'); ov.className = 'ov';
    page.append(node, ov); $('preview').appendChild(page);
    const item = { ov, lines, width, height }; previews.push(item);
    new ResizeObserver(() => self.CTPLines.fill(ov, item.lines, width, height, line => syllablesOf(line))).observe(page);
    return item;
  }
  async function showImage(file) {
    const image = new Image(); image.src = URL.createObjectURL(file); await image.decode();
    status('Reading the picture…');
    const result = await self.CTPOcr.recognize(file);
    const lines = keepHanzi(result.lines);
    addPage(image, lines, image.naturalWidth, image.naturalHeight);
    return lines.map(l => l.text).join('\n');
  }
  let pdfjs = null;
  async function showPdf(file) {
    pdfjs = pdfjs || await import(chrome.runtime.getURL('docs/pdfjs/pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('docs/pdfjs/pdf.worker.min.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: chrome.runtime.getURL('docs/pdfjs/cmaps/'), cMapPacked: true, isEvalSupported: false }).promise;
    const pages = Math.min(doc.numPages, 30), parts = [];
    for (let number = 1; number <= pages; number++) {
      status(pages > 1 ? `Reading the PDF… page ${number} of ${pages}` : 'Reading the PDF…');
      const page = await doc.getPage(number), viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      const content = await page.getTextContent();
      let lines = keepHanzi(content.items.map(item => {
        const t = pdfjs.Util.transform(viewport.transform, item.transform), h = Math.hypot(t[2], t[3]);
        return { text: self.CTPDocs.unRadical(item.str), x: t[4], y: t[5] - h, w: item.width * viewport.scale, h };
      }));
      let pageText;
      if (lines.length) pageText = self.CTPDocs.unRadical(content.items.map(item => item.str + (item.hasEOL ? '\n' : '')).join(''));
      else { lines = keepHanzi((await self.CTPOcr.recognize(await createImageBitmap(canvas))).lines); pageText = lines.map(l => l.text).join('\n'); }
      addPage(canvas, lines, canvas.width, canvas.height);
      if (pageText.trim()) parts.push(pageText.trim());
    }
    return parts.join('\n');
  }

  async function loadFile(file) {
    const kind = self.CTPDocs.kindOf(file);
    if (!kind) { status('This file type is not supported. Use a picture, a PDF, a Word (.docx) file, or a .txt / .srt / .lrc file.', true); return; }
    document.body.classList.remove('empty', 'no-preview');
    $('preview').replaceChildren(); previews.length = 0; translations.clear();
    fileName = file.name || 'picture'; $('name').textContent = fileName; $('name').title = fileName; document.title = fileName + ' — Chinese to Pinyin';
    status('Reading…'); track('reader_file_opened', { kind, size_kb: Math.round(file.size / 1024) });
    const started = performance.now();
    try {
      if (kind === 'image') text = await showImage(file);
      else if (kind === 'pdf') text = await showPdf(file);
      else { text = (await self.CTPDocs.read(file, { limit: 60000 })).text; document.body.classList.add('no-preview'); }
    } catch (error) { status(error.message || 'This file could not be read.', true); track('reader_file_failed', { kind, reason: String(error.message).slice(0, 80) }); return; }
    if (!text.trim()) { status(kind === 'image' ? 'No Chinese text was found in this picture.' : 'No Chinese text was found in this file.', true); document.body.classList.add('no-preview'); }
    else status('');
    $('raw').value = text; refresh(); loadWordList();
    track('reader_file_read', { kind, length: text.length, ms: Math.round(performance.now() - started) });
  }

  // ---- the word list (cuts the text into words, lets the reading follow the words) ---------------------------------------
  let wordsLoading = null;
  function loadScript(src) { return new Promise(resolve => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = resolve; document.head.appendChild(s); }); }
  function loadWordList() {
    if (wordsLoading || !self.CTPReadings || self.CTPReadings.isLoaded()) return;
    wordsLoading = loadScript('lib/hsk-words.js').then(() => loadScript('lib/lexicon-data.js')).then(() => { try { self.CTPReadings.load(self.CTPLexicon.entries()); } catch (e) { return; } refresh(); });
  }
  let englishData = null;
  function loadEnglishData() {
    englishData = englishData || Promise.all(['lib/gloss.js', 'lib/phrases.js', 'lib/hsk-words.js'].map(src => (src === 'lib/hsk-words.js' && self.CTP_HSK) ? 0 : loadScript(src)))
      .then(() => { if (self.CTP_GLOSS && !self.CTPEnglish.isBuilt()) self.CTPEnglish.build(self.CTP_GLOSS); });
    return englishData;
  }

  // ---- the buttons -------------------------------------------------------------------------------------------------------
  const toggle = (button, on) => { button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on)); };
  $('pinyin').onclick = () => { const on = $('pinyin').getAttribute('aria-pressed') !== 'true'; toggle($('pinyin'), on); document.body.classList.toggle('no-pinyin', !on); };
  $('hanzi').onclick = () => { const on = $('hanzi').getAttribute('aria-pressed') !== 'true'; toggle($('hanzi'), on); document.body.classList.toggle('no-hanzi', !on); };
  $('english').onclick = () => { const on = $('english').getAttribute('aria-pressed') !== 'true'; toggle($('english'), on); render(); track('reader_english', { on }); };
  $('edit').onclick = () => {
    const on = $('edit').getAttribute('aria-pressed') !== 'true'; toggle($('edit'), on);
    $('raw').classList.toggle('hidden', !on); $('view').classList.toggle('hidden', on);
    if (on) { $('raw').value = text; $('raw').focus(); } else { text = $('raw').value; refresh(); }
  };
  $('open').onclick = () => $('file').click();
  $('file').onchange = () => { const file = $('file').files[0]; $('file').value = ''; if (file) loadFile(file); };
  for (const type of ['dragenter', 'dragover']) document.addEventListener(type, e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); document.body.classList.add('dragging'); } });
  document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
  document.addEventListener('drop', e => { document.body.classList.remove('dragging'); const file = e.dataTransfer?.files?.[0]; if (file) { e.preventDefault(); loadFile(file); } });

  const closeMenus = () => document.querySelectorAll('.drop').forEach(m => m.classList.add('hidden'));
  for (const [open, menu] of [['copy-open', 'copy-menu'], ['export-open', 'export-menu']]) $(open).onclick = e => { e.stopPropagation(); const hidden = $(menu).classList.contains('hidden'); closeMenus(); $(menu).classList.toggle('hidden', !hidden); };
  document.addEventListener('click', closeMenus);
  const currentText = () => ($('edit').getAttribute('aria-pressed') === 'true' ? $('raw').value : text);
  const englishFor = line => (line.match(SENTENCE_RE) || [line]).map(s => translations.get(s.trim())).filter(Boolean).join(' ');
  document.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    const t = currentText().trim(); if (!t) return;
    const lines = t.split('\n').filter(l => l.trim());
    const value = b.dataset.copy === 'zh' ? t : b.dataset.copy === 'py' ? lines.map(l => self.CTPText.pinyinLine(l, options())).join('\n')
      : lines.flatMap(l => [l, self.CTPText.pinyinLine(l, options()), englishFor(l)]).filter(Boolean).join('\n');
    try { await navigator.clipboard.writeText(value); status('Copied'); } catch (e) { status('Could not copy.', true); }
    track('reader_copy', { what: b.dataset.copy });
  });
  const download = (name, type, content) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a'); link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  document.querySelectorAll('[data-export]').forEach(b => b.onclick = async () => {
    const t = currentText().trim(); if (!t) { status('There is no text to export.', true); return; }
    await loadEnglishData();
    const opts = { ...options(), toneType: options().toneType === 'zhuyin' ? 'symbol' : options().toneType };
    const data = self.CTPExport.study(t, opts, { english: englishFor, meaning: w => (self.CTPEnglish.isBuilt() ? self.CTPEnglish.meaning(w) : '') });
    const kind = b.dataset.export, base = (fileName.replace(/\.[^.]+$/, '') || 'chinese');
    if (kind === 'word') download(base + '-study-sheet.doc', 'application/msword', '﻿' + self.CTPExport.studyWord(data));
    else if (kind === 'csv') { if (!data.words.some(w => w.meaning)) { status('No dictionary words were found in this text.', true); return; } download(base + '-words.csv', 'text/csv;charset=utf-8', self.CTPExport.wordsCsv(data)); }
    else { await chrome.storage.local.set({ printJob: self.CTPExport.studyHtml(data) }); chrome.tabs.create({ url: chrome.runtime.getURL('print.html') }); }
    track('reader_export', { format: kind, length: t.length });
  });
  let speaking = false;
  $('listen').onclick = async () => {
    const kit = self.CTPSpeech, button = $('listen');
    if (speaking) { kit && kit.stop(); speechSynthesis.cancel(); return; }
    const t = currentText().trim(); if (!t) return;
    speaking = true; button.textContent = '■ Stop';
    try { if (kit) await kit.speak(t, { speed: 1, lang: 'zh-CN' }); else await new Promise(resolve => { const u = new SpeechSynthesisUtterance(t); u.lang = 'zh-CN'; u.onend = u.onerror = resolve; speechSynthesis.speak(u); }); }
    finally { speaking = false; button.textContent = '🔊 Listen'; }
    track('reader_listen', { length: t.length });
  };

  // ---- start ---------------------------------------------------------------------------------------------------------------
  (async () => {
    try { const s = await chrome.storage.sync.get(['pinyinFormat', 'sandhi', 'toneColors']); format = s.pinyinFormat || 'symbol'; sandhi = s.sandhi !== false; document.documentElement.classList.toggle('tone-colors', !!s.toneColors); } catch (e) { /* defaults */ }
    track('reader_opened');
    try { const file = await self.CTPReaderStore.take(); if (file) await loadFile(file); } catch (e) { status('The file could not be opened. Choose it again.', true); }
  })();
})();
