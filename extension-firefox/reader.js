/* The reader page: a photo, a PDF (page by page, the pages are chosen first), a Word file or a text file is opened as a small working tool. On the left the document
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
  const T = (key, vars) => (self.CTPI18n ? self.CTPI18n.t(key, vars) : String(key).replace(/\{(\w+)\}/g, (m, name) => (vars && name in vars ? vars[name] : m)));
  // the message is kept in English (data-k) and shown in the language of the person
  const status = (message, error = false) => { $('status').dataset.k = message || ''; $('status').textContent = message ? T(message) : ''; $('status').className = error ? 'error' : ''; };
  const track = (name, props = {}) => { try { const send = (n, p) => self.track(n, { ...p, surface: 'reader' }); send(name, props); if (self.CTPFeatures) self.CTPFeatures.record(name, props, send); } catch (e) { /* analytics never matters */ } };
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
    if (translations.has(key)) { element.textContent = translations.get(key) || T('Translation not available'); element.classList.remove('wait'); return; }
    element.textContent = '…'; element.classList.add('wait');
    translating = translating.then(async () => {
      let value = translations.get(key);
      if (value === undefined) { try { value = (await self.CTPTranslator.translate(key)).text || ''; } catch (e) { value = ''; } translations.set(key, value); }
      element.textContent = value || T('Translation not available'); element.classList.remove('wait');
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
    const observer = new ResizeObserver(() => self.CTPLines.fill(ov, item.lines, width, height, line => syllablesOf(line))); observer.observe(page); observers.push(observer);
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
  // ---- a PDF: the whole document is shown first, only the pages the person chooses are read (one after another) -----------------
  const FIRST_PAGES = 200, MORE_PAGES = 100;   // the first screen shows 200 pages; a button brings the next 100, and so on
  let pdfjs = null, pdfDoc = null, pageTotal = 0, pagesShown = 0, session = 0, reading = false, lastTile = 0, thumbs = null, thumbChain = Promise.resolve();
  const pageCache = new Map();               // page number → { canvas, lines, text }: read pages stay, more can be added later
  const picked = new Set();
  const observers = [];
  const rangesOf = set => { const n = [...set].sort((x, y) => x - y), out = []; for (let i = 0; i < n.length; i++) { let j = i; while (n[j + 1] === n[j] + 1) j++; out.push(j > i ? n[i] + '-' + n[j] : String(n[i])); i = j; } return out.join(', '); };
  function parseRange(value, total) {
    const out = new Set();
    for (const part of String(value).split(/[,;\s]+/).filter(Boolean)) {
      const m = /^(\d*)\s*[-–—]\s*(\d*)$/.exec(part);
      let from, to;
      if (m && (m[1] || m[2])) { from = m[1] ? +m[1] : 1; to = m[2] ? +m[2] : total; } else if (/^\d+$/.test(part)) from = to = +part; else continue;
      for (let n = Math.max(1, Math.min(from, to)); n <= Math.min(total, Math.max(from, to)); n++) out.add(n);
    }
    return out;
  }
  self.CTPReaderPages = { parseRange, rangesOf };   // (the page choice is tested through these)
  async function renderPage(number) {
    const page = await pdfDoc.getPage(number), viewport = page.getViewport({ scale: 1.5 });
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
    return { canvas, lines, text: pageText.trim() };
  }
  function showReading() {                   // the pages read so far, in the order of the document; the text beside them grows with each page
    $('preview').replaceChildren(); previews.length = 0; observers.splice(0).forEach(o => o.disconnect());
    const parts = [];
    for (const number of [...pageCache.keys()].sort((x, y) => x - y)) {
      const page = pageCache.get(number); addPage(page.canvas, page.lines, page.canvas.width, page.canvas.height);
      if (page.text) parts.push(page.text);
    }
    text = parts.join('\n'); $('raw').value = text; refresh();
  }
  async function readPicked(how) {
    const mine = session, todo = [...picked].sort((x, y) => x - y).filter(n => !pageCache.has(n));
    if (reading || !todo.length) return;
    reading = true; document.body.classList.remove('picking', 'no-preview'); $('pages').classList.toggle('hidden', pageTotal < 2);
    track('reader_pages_read', { total: pageTotal, selected: todo.length, all: todo.length + pageCache.size >= pageTotal, how: how || 'picker' });
    const started = performance.now();
    try {
      for (let i = 0; i < todo.length; i++) {
        if (mine !== session) return;
        status(todo.length > 1 || pageTotal > 1 ? T('Reading page {n} ({i} of {total})…', { n: todo[i], i: i + 1, total: todo.length }) : 'Reading the PDF…');
        pageCache.set(todo[i], await renderPage(todo[i])); showReading();
      }
    } catch (error) { if (mine === session) { status(error.message || 'This file could not be read.', true); track('reader_file_failed', { kind: 'pdf', reason: String(error.message).slice(0, 80) }); } return; }
    finally { if (mine === session) reading = false; }
    if (mine !== session) return;
    if (!text.trim()) { status('No Chinese text was found on the chosen pages.', true); document.body.classList.toggle('no-preview', !pageCache.size); } else status('');
    loadWordList();
    track('reader_file_read', { kind: 'pdf', length: text.length, pages: pageCache.size, ms: Math.round(performance.now() - started) });
  }
  function syncPicker() {
    const last = Math.max(0, ...picked); if (last > pagesShown) addTiles(Math.ceil(last / MORE_PAGES) * MORE_PAGES);
    const fresh = [...picked].filter(n => !pageCache.has(n)).length;
    for (const tile of $('pick-grid').children) { const n = +tile.dataset.n, on = picked.has(n); tile.classList.toggle('on', on); tile.classList.toggle('done', pageCache.has(n)); tile.firstChild.checked = on; }
    for (const tile of $('pick-grid').children) tile.querySelector('.num').textContent = T(pageCache.has(+tile.dataset.n) ? 'Page {n} · read' : 'Page {n}', { n: +tile.dataset.n });
    $('pick-count').textContent = T('Pages selected: {n} of {total}', { n: picked.size, total: pageTotal });
    $('pick-read').disabled = !fresh || reading; $('pick-read').textContent = T('Read selected pages');
    $('pick-back').classList.toggle('hidden', !pageCache.size); $('pick-range').value = rangesOf(picked);
  }
  function addTiles(upTo) {
    const grid = $('pick-grid');
    for (let n = pagesShown + 1; n <= Math.min(upTo, pageTotal); n++) {
      const tile = document.createElement('label'); tile.className = 'pick'; tile.dataset.n = n;
      const box = document.createElement('input'); box.type = 'checkbox'; box.setAttribute('aria-label', T('Page {n}', { n }));
      const ph = document.createElement('span'); ph.className = 'ph'; const num = document.createElement('span'); num.className = 'num'; num.textContent = T('Page {n}', { n });
      box.addEventListener('click', e => {
        if (e.shiftKey && lastTile) for (let k = Math.min(lastTile, n); k <= Math.max(lastTile, n); k++) box.checked ? picked.add(k) : picked.delete(k);
        else box.checked ? picked.add(n) : picked.delete(n);
        lastTile = n; syncPicker();
      });
      tile.append(box, ph, num); grid.appendChild(tile); thumbs.observe(tile);
    }
    pagesShown = Math.min(Math.max(pagesShown, upTo), pageTotal);
    drawMore();
  }
  function drawMore() {
    const left = pageTotal - pagesShown, more = $('pick-more');
    more.classList.toggle('hidden', left <= 0);
    if (left > 0) more.textContent = T('Next pages: {from}–{to} of {total}', { from: pagesShown + 1, to: pagesShown + Math.min(MORE_PAGES, left), total: pageTotal });
  }
  function buildPicker() {
    const grid = $('pick-grid'); grid.replaceChildren(); thumbs && thumbs.disconnect(); lastTile = 0; pagesShown = 0;
    thumbs = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        const tile = entry.target; thumbs.unobserve(tile);
        thumbChain = thumbChain.then(async () => {   // one thumbnail at a time, only when it comes into view
          if (!tile.isConnected) return;
          try {
            const page = await pdfDoc.getPage(+tile.dataset.n), viewport = page.getViewport({ scale: 0.3 });
            const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
            tile.querySelector('.ph').replaceWith(canvas);
          } catch (e) { /* the tile stays grey: the page can still be chosen */ }
        });
      }
    }, { rootMargin: '400px' });
    addTiles(FIRST_PAGES);
    syncPicker();
  }
  async function showPdf(file) {
    pdfjs = pdfjs || await import(chrome.runtime.getURL('docs/pdfjs/pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('docs/pdfjs/pdf.worker.min.mjs');
    try { pdfDoc && pdfDoc.destroy(); } catch (e) { /* the old document is gone anyway */ }
    pdfDoc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: chrome.runtime.getURL('docs/pdfjs/cmaps/'), cMapPacked: true, isEvalSupported: false }).promise;
    pageTotal = pdfDoc.numPages; pageCache.clear(); picked.clear(); reading = false;
    if (pageTotal === 1) { picked.add(1); await readPicked('single'); return; }
    // more than one page: show all of it and let the person choose
    document.body.classList.add('picking'); $('pages').classList.remove('hidden'); $('preview').replaceChildren(); text = ''; $('raw').value = ''; refresh();
    status('');
    track('reader_pages_shown', { total: pdfDoc.numPages });
    buildPicker();
  }

  async function loadFile(file) {
    const kind = self.CTPDocs.kindOf(file);
    if (!kind) { status('This file type is not supported. Use a photo, a PDF, a Word (.docx) file, a text file or subtitles (.srt .vtt .lrc).', true); return; }
    document.body.classList.remove('empty', 'no-preview', 'picking'); $('pages').classList.add('hidden');
    session++; reading = false; pageCache.clear(); picked.clear(); observers.splice(0).forEach(o => o.disconnect()); thumbs && thumbs.disconnect();
    $('preview').replaceChildren(); previews.length = 0; translations.clear();
    fileName = file.name || 'picture'; $('name').textContent = fileName; $('name').title = fileName; document.title = fileName + ' — Chinese to Pinyin';
    status('Reading…'); track('reader_file_opened', { kind, size_kb: Math.round(file.size / 1024) });
    const started = performance.now();
    try {
      if (kind === 'image') text = await showImage(file);
      else if (kind === 'pdf') { await showPdf(file); return; }     // a PDF reads its pages itself, after the person has chosen them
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
  $('pick-all').onclick = () => { for (let n = 1; n <= pageTotal; n++) picked.add(n); syncPicker(); };
  $('pick-more').onclick = () => { addTiles(pagesShown + MORE_PAGES); syncPicker(); };
  $('pick-none').onclick = () => { picked.clear(); syncPicker(); };
  $('pick-range').onchange = () => { const typed = parseRange($('pick-range').value, pageTotal); picked.clear(); typed.forEach(n => picked.add(n)); syncPicker(); };
  $('pick-range').onkeydown = e => { if (e.key === 'Enter') { $('pick-range').onchange(); if (!$('pick-read').disabled) readPicked('range'); } };
  $('pick-read').onclick = () => readPicked('picker');
  $('pick-back').onclick = () => document.body.classList.remove('picking');
  $('pages').onclick = () => { document.body.classList.add('picking'); syncPicker(); window.scrollTo(0, 0); };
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
  let speaking = false, serverVoice = null;
  $('listen').onclick = async () => {
    const kit = self.CTPSpeech, button = $('listen');
    if (speaking) { kit && kit.stop(); speechSynthesis.cancel(); if (serverVoice) serverVoice.stop(); return; }
    const t = currentText().trim(); if (!t) return;
    speaking = true; button.textContent = '■ ' + T('Stop');
    try {
      // the voice of the device speaks, unless Xiao Ya was chosen in Settings or the device has no Chinese voice (then Xiao Ya is downloaded, once)
      let stored = 'browser', deviceVoice = null;
      try { stored = (await chrome.storage.local.get('listenVoice')).listenVoice || 'browser'; } catch (e) { /* the default */ }
      try { if (self.CTPVoices) deviceVoice = await self.CTPVoices.pick('zh', stored !== 'xiaoya' && stored !== 'browser' ? stored : null); } catch (e) { /* none */ }
      let spoken = false;
      let downloaded = true;
      if (self.CTPCloud && (stored === 'xiaoya' || !deviceVoice) && self.CTPModels) { try { downloaded = await self.CTPModels.has('voice-xiaoya'); } catch (e) { /* assume it is there */ } }
      if (!downloaded) self.CTPCloud.keeper.keep('voice-xiaoya', () => self.CTPModels.ensure('voice-xiaoya'));
      else if (kit && (stored === 'xiaoya' || !deviceVoice)) { try { spoken = !!(await kit.speak(t, { speed: 1, lang: 'zh-CN' })); } catch (e) { if (!self.CTPCloud) throw e; } }
      else spoken = await new Promise(resolve => { const u = new SpeechSynthesisUtterance(t); u.lang = deviceVoice ? deviceVoice.lang : 'zh-CN'; if (deviceVoice) u.voice = deviceVoice; u.onend = () => resolve(true); u.onerror = event => resolve(event.error === 'canceled' || event.error === 'interrupted'); speechSynthesis.speak(u); });
      if (!spoken && self.CTPCloud) { serverVoice = self.CTPCloud.speak(t); try { await serverVoice.done; } catch (e) { status('Could not play audio', true); } finally { serverVoice = null; } }
    }
    finally { speaking = false; button.textContent = '🔊 ' + T('Listen'); }
    track('reader_listen', { length: t.length });
  };

  // ---- start ---------------------------------------------------------------------------------------------------------------
  (async () => {
    try { const s = await chrome.storage.sync.get(['pinyinFormat', 'sandhi', 'toneColors']); format = s.pinyinFormat || 'symbol'; sandhi = s.sandhi !== false; const colors = s.toneColors !== false; document.documentElement.classList.toggle('tone-colors', colors); if (self.CTPLines) self.CTPLines.setColors(colors); } catch (e) { /* defaults */ }
    if (self.CTPI18n) {
      self.CTPI18n.apply();
      if (self.CTPLanguagePicker) self.CTPLanguagePicker.mount(document.querySelector('.bar'));
      $('listen').textContent = '🔊 ' + T('Listen');
      self.CTPI18n.onChange(() => {
        $('listen').textContent = speaking ? '■ ' + T('Stop') : '🔊 ' + T('Listen');
        $('status').textContent = $('status').dataset.k ? T($('status').dataset.k) : '';
        if (pageTotal > 1) { syncPicker(); drawMore(); }
      });
      try { chrome.storage.onChanged.addListener((changes, area) => { if (area === 'sync' && changes.uiLang && changes.uiLang.newValue && changes.uiLang.newValue !== self.CTPI18n.lang()) self.CTPI18n.use(changes.uiLang.newValue); }); } catch (e) { /* no storage events */ }
      await self.CTPI18n.load();
    }
    // a model that is coming (translation, text in pictures, the voice): how far it is, whichever page is downloading it (lib/model-store.js)
    const drawModel = p => {
      const line = $('status');
      if (p && p.state === 'downloading' && p.total) { line.dataset.k = ''; line.className = ''; line.textContent = T('Downloading {name}… {percent}%', { name: T(p.name), percent: Math.min(99, Math.floor(100 * p.loaded / p.total)) }); }
      else if (p && p.state === 'failed' && Date.now() - p.ts < 20000) { line.dataset.k = ''; line.className = 'error'; line.textContent = T('Could not download {name}. Check the connection and try again.', { name: T(p.name) }); }
      else if (!p && /…\s*\d+%$/.test(line.textContent) && !line.dataset.k) line.textContent = '';
    };
    try { chrome.storage.local.get('modelProgress').then(r => drawModel(r.modelProgress)); chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.modelProgress) drawModel(changes.modelProgress.newValue); }); } catch (e) { /* no storage events */ }
    track('reader_opened');
    try { const file = await self.CTPReaderStore.take(); if (file) await loadFile(file); } catch (e) { status('The file could not be opened. Choose it again.', true); }
  })();
})();
