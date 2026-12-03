/* global PinyinPro, CDICT, segmentChinese */

(() => {
// Guard against a duplicate injection of this exact live build. A newer build can replace an old
// one without a page refresh; the popup clears these markers before recovering a stale context.
const CONTENT_VERSION = '2.3.0-r3';
if (window.__ctpContentLoaded && window.__ctpContentVersion === CONTENT_VERSION) return;
try { window.__ctpContentTeardown?.(); } catch (_) { /* an older build may not support teardown */ }
window.__ctpContentLoaded = true;
window.__ctpContentVersion = CONTENT_VERSION;

// ── PinyinPro guard ─────────────────────────────────────────────────────────
let pinyin;
try {
  pinyin = PinyinPro.pinyin;
  if (typeof pinyin !== 'function') throw new Error('pinyin is not a function');
} catch (e) {
  console.error('CTP: PinyinPro failed to load, falling back to identity', e);
  pinyin = (char) => char;
}

const CHINESE_RE    = /[一-鿿㐀-䶿豈-﫿]/;
const ANNOTATION_ATTR = 'data-pinyin-ext';

let isAnnotated      = false;
let currentFormat    = 'symbol';
let pinyinColor      = 'auto';
let pagePinyinSize   = 14;
let videoPinyinSize  = 18;
let observer         = null;
let observedBody     = null;
let observerPaused   = false;
let isVideoAnnotated = false;
let videoObserver    = null;
let translateEnabled = false;

// ── On-device translation (Chrome 138+ Translator API) ────────────────────

let _translatorInstance = null;
let _translatorState    = 'idle'; // 'idle'|'checking'|'downloading'|'ready'|'unavailable'
let _translateUsedAt    = 0;      // debounce: max one Amplitude event per 30 s

async function ensureTranslator(onProgress) {
  if (_translatorState === 'ready' && _translatorInstance) return _translatorInstance;
  if (_translatorState === 'unavailable') return null;
  if (!('Translator' in self)) { _translatorState = 'unavailable'; return null; }
  try {
    _translatorState = 'checking';
    const avail = await Promise.race([
      self.Translator.availability({ sourceLanguage: 'zh', targetLanguage: 'en' }),
      new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 5000)),
    ]);
    if (avail === 'no') { _translatorState = 'unavailable'; return null; }
    if (avail !== 'readily') {
      safeSendMessage({ type: 'AMP_TRACK', event: 'Расш_перевод_скачивание_начато' });
    }
    _translatorState = 'downloading';
    _translatorInstance = await self.Translator.create({
      sourceLanguage: 'zh', targetLanguage: 'en',
      monitor: (m) => {
        m.addEventListener('downloadprogress', (e) => {
          const pct = e.total > 0 ? Math.round((e.loaded / e.total) * 100) : null;
          if (onProgress) onProgress(pct);
        });
      },
    });
    _translatorState = 'ready';
    safeSendMessage({ type: 'AMP_TRACK', event: 'Расш_перевод_скачивание_завершено' });
    return _translatorInstance;
  } catch (e) {
    console.warn('CTP: Translator API failed', e);
    _translatorState = 'unavailable';
    return null;
  }
}

// ── Safe message sender ────────────────────────────────────────────────────

function safeSendMessage(msg) {
  try {
    if (!chrome.runtime?.id) return;
    chrome.runtime.sendMessage(msg, () => { void chrome.runtime.lastError; });
  } catch (_) {}
}

// ── DOM readiness guard ────────────────────────────────────────────────────

function runWhenReady(cb) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', cb, { once: true });
  } else {
    cb();
  }
}

// ── Pinyin per character ───────────────────────────────────────────────────

function getRT(char) {
  switch (currentFormat) {
    case 'symbol':
    case 'symbol-space':
      return pinyin(char, { toneType: 'symbol' });
    case 'num':
      return pinyin(char, { toneType: 'num' });
    case 'none':
      return pinyin(char, { toneType: 'none' });
    default:
      return pinyin(char, { toneType: 'symbol' });
  }
}

// ── Reading in context ─────────────────────────────────────────────────────
// A text node is read as a whole (lib/readings.js): 银行 is yín háng, 行长 háng zhǎng, 长得 zhǎng de — not one
// character at a time. The word list (1.6 MB) is injected by the background only when a page is annotated.
let sandhiOn = true;
let toneColorsOn = true;       // coloured tones are on unless the setting turns them off
const TONE_COLORS = { 1: '#d64545', 2: '#c9741d', 3: '#2b8f55', 4: '#2f6fcf', 5: '#7b828c' };
const setToneColors = on => { toneColorsOn = !!on; if (window.CTPLines) window.CTPLines.setColors(toneColorsOn); };
const colorOfSyllable = text => (window.CTPLines ? window.CTPLines.toneColor(text) : (window.CTPReadings ? TONE_COLORS[window.CTPReadings.toneOf(text)] : '')) || '';
let lexiconRequested = false;
function engineOptions() {
  return { toneType: currentFormat === 'num' ? 'num' : currentFormat === 'none' ? 'none' : currentFormat === 'zhuyin' ? 'zhuyin' : 'symbol', sandhi: sandhiOn };
}
let lexiconPromise = null;
function requestLexicon() {
  const engine = window.CTPReadings;
  if (!engine || engine.isLoaded()) return Promise.resolve(!!engine);
  if (lexiconPromise) return lexiconPromise;
  lexiconPromise = new Promise(resolve => {
    try {
      if (!chrome.runtime?.id) return resolve(false);
      chrome.runtime.sendMessage({ type: 'LOAD_LEXICON' }, response => {
        void chrome.runtime.lastError;
        if (!response || !response.ok || !window.CTP_LEXICON || !window.CTPLexicon) return resolve(false);
        try { engine.load(window.CTPLexicon.entries()); } catch (_) { return resolve(false); }
        resolve(true);
      });
    } catch (_) { resolve(false); }
  });
  return lexiconPromise;
}
// Pinyin of every character of `text` (an array aligned with Array.from(text)) and the word each character belongs to.
function readText(text) {
  const engine = window.CTPReadings;
  if (!engine) return null;
  try {
    const { syllables, pieces } = engine.read(text, engineOptions());
    const chars = Array.from(text), words = new Array(syllables.length).fill('');
    for (const piece of pieces) if (piece.hanzi) { const word = chars.slice(piece.start, piece.end).join(''); for (let k = piece.start; k < piece.end; k++) words[k] = word; }
    return { syllables, words };
  } catch (_) { return null; }
}

// ── Annotation color (auto = inherit from element) ────────────────────────

function getAnnotationColor(el) {
  if (pinyinColor !== 'auto') return pinyinColor;
  return (el && window.getComputedStyle(el).color) || '#ffffff';
}
function getPinyinStyle(color, source = 'page') {
  const size = source === 'video' ? videoPinyinSize : pagePinyinSize;
  // A little space keeps the pinyin of one character apart from the next. (A video caption's box has a fixed width: its line is kept
  // in one piece instead, see applyAnnotations, so the extra width never breaks it in two.)
  return `font-size:${size}px;color:${color};font-weight:500;line-height:1;padding:0 .1em;`;
}

// ── Per-sentence translation (only used when translateEnabled) ────────────
// Mirrors the popup's interlinear layout: one English line above each Chinese
// sentence. Kept as a strictly opt-in add-on to the existing ruby annotation —
// the default (translation off) path below is untouched, since ruby is the one
// thing browsers already know how to size inline without disrupting arbitrary
// page layouts, while an extra translation line unavoidably adds height.

// Lossless (segments concatenate back to the exact input, so no page text is ever dropped or
// reordered). A "." only ends a sentence when it isn't glued to a letter/digit (3.5, a.com).
const SENTENCE_RE = /(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))*(?:[。！？!?]|\.(?![A-Za-z0-9]))+[”’」』）)"']*|(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))+/g;
function splitSentences(text) {
  return text.match(SENTENCE_RE) || [];
}
const translationCache = new Map();   // sentence -> English text | null (settled)
const translationPending = new Map(); // sentence -> Promise (in flight): repeated UI text is translated once
let translateStyleInjected = false;
function ensureTranslateStyle() {
  if (translateStyleInjected || !document.head) return;
  translateStyleInjected = true;
  const style = document.createElement('style');
  style.setAttribute(ANNOTATION_ATTR, 'style');
  // The gloss inherits the page's own text color (dimmed) so it stays readable on dark themes too.
  style.textContent = `[${ANNOTATION_ATTR}="sentence"]{display:inline-block;vertical-align:top;max-width:100%}` +
    `[${ANNOTATION_ATTR}="gloss-en"]{display:block;font-size:max(11px,0.55em);font-weight:500;line-height:1.3;color:inherit;opacity:.72;overflow-wrap:break-word}`;
  document.head.appendChild(style);
}
// Inline-block sentence blocks defeat `text-overflow: ellipsis` and line clamping (the text
// just gets cut off), and that pattern is everywhere (list titles). Keep plain ruby there.
function isClamped(el) {
  for (let e = el, depth = 0; e && e !== document.body && depth < 4; e = e.parentElement, depth++) {
    const cs = window.getComputedStyle(e);
    if (cs.textOverflow === 'ellipsis') return true;
    const clamp = cs.getPropertyValue('-webkit-line-clamp');
    if (clamp && clamp !== 'none') return true;
  }
  return false;
}
// Sentences on the page: the translator built into the browser when it is ready on this device, otherwise the server of the
// site through the background (lib/smart-fallback.js there). Nothing big is downloaded for a web page.
const CTPTranslator = self.CTPTranslator || {
  async translate(text) {
    try {
      if (typeof Translator !== 'undefined' && (await Translator.availability({ sourceLanguage: 'zh', targetLanguage: 'en' })) === 'available') {
        if (!this.session) this.session = Translator.create({ sourceLanguage: 'zh', targetLanguage: 'en' });
        const out = await Promise.race([(await this.session).translate(text), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 5000))]);
        if (out) return { text: out, method: 'browser_model' };
      }
    } catch (_) { /* the server is next */ }
    const reply = await new Promise(resolve => { try { chrome.runtime.sendMessage({ type: 'CTP_TRANSLATE', text, from: 'zh' }, r => { void chrome.runtime.lastError; resolve(r); }); } catch (_) { resolve(null); } });
    return reply && reply.text ? { text: reply.text, method: 'server_model' } : { text: null, method: 'unavailable' };
  },
};
async function translateSentenceInto(sentence, target) {
  let text = translationCache.get(sentence);
  if (text === undefined) {
    let pending = translationPending.get(sentence);
    if (!pending) {
      pending = CTPTranslator.translate(sentence)
        .then(result => result.text || null, () => null)
        .then(value => { translationCache.set(sentence, value); translationPending.delete(sentence); return value; });
      translationPending.set(sentence, pending);
    }
    text = await pending;
  }
  // The page may have been un-annotated (or the node replaced) while we were waiting.
  if (target.isConnected) target.textContent = text || '';
}

// ── DOM annotation ─────────────────────────────────────────────────────────

function buildPlainFragment(text, color, source = 'page') {
  const frag = document.createDocumentFragment();
  const read = readText(text);
  let buf = '', index = 0;
  for (const char of text) {
    if (CHINESE_RE.test(char)) {
      if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; }
      const ruby = document.createElement('ruby');
      ruby.setAttribute(ANNOTATION_ATTR, '1');
      if (read && read.words[index]) ruby.setAttribute('data-ctp-word', read.words[index]);
      ruby.appendChild(document.createTextNode(char));
      const rt = document.createElement('rt');
      rt.textContent = read ? read.syllables[index] : getRT(char);
      rt.setAttribute('style', getPinyinStyle((toneColorsOn && colorOfSyllable(rt.textContent)) || color, source));
      ruby.appendChild(rt);
      frag.appendChild(ruby);
    } else {
      buf += char;
    }
    index++;
  }
  if (buf) frag.appendChild(document.createTextNode(buf));
  return frag;
}

function buildTranslatedFragment(text, color, source = 'page') {
  ensureTranslateStyle();
  const frag = document.createDocumentFragment();
  for (const sentence of splitSentences(text)) {
    if (!CHINESE_RE.test(sentence)) { frag.appendChild(document.createTextNode(sentence)); continue; }
    const block = document.createElement('span');
    block.setAttribute(ANNOTATION_ATTR, 'sentence');
    const en = document.createElement('span');
    en.setAttribute(ANNOTATION_ATTR, 'gloss-en');
    block.appendChild(en);
    block.appendChild(buildPlainFragment(sentence, color, source));
    frag.appendChild(block);
    translateSentenceInto(sentence.trim(), en).catch(() => {});
  }
  return frag;
}

function buildFragment(textNode, source = 'page') {
  const text = textNode.textContent;
  if (!CHINESE_RE.test(text)) return null;
  const color = getAnnotationColor(textNode.parentElement);
  return translateEnabled && !isClamped(textNode.parentElement)
    ? buildTranslatedFragment(text, color, source)
    : buildPlainFragment(text, color, source);
}

function collectTextNodes(root) {
  const nodes = [];
  if (!root) return nodes;
  const scan = scanRoot => {
  const walker = document.createTreeWalker(scanRoot, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      const tag = p.tagName;
      if (['SCRIPT','STYLE','NOSCRIPT','TEXTAREA','INPUT',
           'CODE','PRE','RT','SVG'].includes(tag))
        return NodeFilter.FILTER_REJECT;
      if (p.closest('svg')) return NodeFilter.FILTER_REJECT;
      if (p.closest(`[${ANNOTATION_ATTR}]`)) return NodeFilter.FILTER_REJECT;
      return CHINESE_RE.test(node.textContent)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    }
  });
  while (walker.nextNode()) nodes.push(walker.currentNode);
  scanRoot.querySelectorAll?.('*').forEach(el => {
    if (el.shadowRoot) scan(el.shadowRoot);
  });
  };
  scan(root);
  return nodes;
}

function applyAnnotations(nodes, source = 'page') {
  observerPaused = true;
  try {
    for (const node of nodes) {
      if (!document.body) { observerPaused = false; return; }
      try {
        if (!node.isConnected || !node.parentNode) continue;
        const orig = node.textContent;
        const frag = buildFragment(node, source);
        if (!frag) continue;
        const wrapper = document.createElement('span');
        wrapper.setAttribute(ANNOTATION_ATTR, 'wrapper');
        wrapper.dataset.ctpAnnotationSource = source;
        if (source === 'video') wrapper.style.whiteSpace = 'nowrap';   // a caption is one line of the video's own box: never broken by the pinyin's width
        wrapper.dataset.orig = orig;
        wrapper.appendChild(frag);
        node.parentNode.replaceChild(wrapper, node);
      } catch (_) { /* skip broken node */ }
    }
  } finally {
    observerPaused = false;
  }
}

function configureOverlay() {
  if (window.CTPOverlay) window.CTPOverlay.configure({ options: engineOptions });
}

// A big page is annotated in portions with a rest between them, so the page (and this script, which must answer the popup) stays
// responsive; "remove" stops a portion that is still to come. A big page first waits (a moment) for the word list, so it is read once;
// a small one is done at once and read again when the word list arrives.
let annotateRun = 0, annotating = Promise.resolve();
function annotatePage() {
  if (!document.body) return Promise.resolve();
  const ready = requestLexicon();
  if (isAnnotated) removeAnnotations();
  const run = ++annotateRun;
  const nodes = collectTextNodes(document.body);
  isAnnotated = true;
  startObserver();
  const loaded = !window.CTPReadings || window.CTPReadings.isLoaded();
  if (nodes.length <= 60) {
    applyAnnotations(nodes);
    if (!loaded) ready.then(ok => { if (ok && run === annotateRun && isAnnotated) annotatePage(); });
    annotating = Promise.resolve();
    return annotating;
  }
  annotating = (async () => {
    if (!loaded) await Promise.race([ready, new Promise(resolve => setTimeout(resolve, 2500))]);
    for (let at = 0; at < nodes.length && run === annotateRun; at += 40) {
      applyAnnotations(nodes.slice(at, at + 40));
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  })();
  return annotating;
}
// resolves when the annotation that is running now (and any that replaced it) is finished
async function annotationDone() { let p; do { p = annotating; await p; } while (p !== annotating); }

// Everything matching `selector` on the page, inside open shadow roots too — collectTextNodes
// annotates those, and document.querySelectorAll does not reach into them.
function findDeep(selector, root = document, found = []) {
  root.querySelectorAll(selector).forEach(node => found.push(node));
  root.querySelectorAll('*').forEach(el => { if (el.shadowRoot) findDeep(selector, el.shadowRoot, found); });
  return found;
}

// The annotated text of the page as it is now, whoever put it there: this copy of the script, an
// older copy or another extension (they all use the same attribute). Video subtitles have their
// own on/off switch and are not part of it.
const PAGE_WRAPPER = `[${ANNOTATION_ATTR}="wrapper"]:not([data-ctp-annotation-source="video"])`;

function removeAnnotations() {
  annotateRun++;
  stopObserver();
  findDeep(PAGE_WRAPPER).forEach(w => {
    const orig = w.dataset.orig || w.textContent || '';
    if (w.parentNode) {
      w.parentNode.replaceChild(document.createTextNode(orig), w);
    }
  });
  if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
  document._ctpTooltipAttached = false;
  translationCache.clear();
  translationPending.clear();
  isAnnotated = false;

}

// ── Tooltip system for English meanings on hover ──────────────────────────

let tooltipEl = null;

function getOrCreateTooltip() {
  if (tooltipEl) return tooltipEl;
  tooltipEl = document.createElement('div');
  tooltipEl.setAttribute('data-pinyin-tooltip', '');
  tooltipEl.style.cssText = `
    position: fixed;
    z-index: 2147483647;
    background: rgba(0,0,0,0.85);
    color: #fff;
    padding: 4px 8px;
    border-radius: 4px;
    font-size: 12px;
    font-family: system-ui, sans-serif;
    pointer-events: none;
    display: none;
    max-width: 300px;
    line-height: 1.4;
  `;
  document.body.appendChild(tooltipEl);
  return tooltipEl;
}

function attachTooltipListener() {
  if (document._ctpTooltipAttached) return;
  document._ctpTooltipAttached = true;

  document.addEventListener('mouseover', e => {
    const ruby = e.target.closest('[data-pinyin-ext="wrapper"] ruby');
    if (!ruby) { getOrCreateTooltip().style.display = 'none'; return; }

    const chineseText = ruby.getAttribute('data-ctp-word') || ruby.childNodes[0]?.textContent?.trim();
    if (!chineseText || !window.CDICT) return;

    const meaning = window.CDICT[chineseText] ||
      (window.segmentChinese
        ? window.segmentChinese(chineseText).map(s => window.CDICT[s]).filter(Boolean).join('; ')
        : null);
    if (!meaning) return;

    const tip = getOrCreateTooltip();
    tip.textContent = meaning;
    tip.style.display = 'block';
  });

  document.addEventListener('mousemove', e => {
    const tip = tooltipEl;
    if (!tip || tip.style.display === 'none') return;
    const x = e.clientX + 12;
    const y = e.clientY + 12;
    tip.style.left = Math.min(x, window.innerWidth - 310) + 'px';
    tip.style.top  = Math.min(y, window.innerHeight - 60) + 'px';
  });

  document.addEventListener('mouseout', e => {
    const ruby = e.target.closest('[data-pinyin-ext="wrapper"] ruby');
    if (ruby) { getOrCreateTooltip().style.display = 'none'; }
  });
}

// ── MutationObserver for dynamic / SPA content ────────────────────────────

let debounceTimer = null;

function startObserver() {
  if (observer) return;
  observedBody = document.body;
  observer = new MutationObserver(mutations => {
    if (!document.body) { stopObserver(); return; }
    if (!isAnnotated || observerPaused) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const toAnnotate = [];
      mutations.forEach(m => {
        m.addedNodes.forEach(node => {
          if (node.nodeType === Node.TEXT_NODE) {
            const p = node.parentElement;
            if (p && !p.closest(`[${ANNOTATION_ATTR}]`) && CHINESE_RE.test(node.textContent))
              toAnnotate.push(node);
          } else if (node.nodeType === Node.ELEMENT_NODE &&
                     !node.hasAttribute(ANNOTATION_ATTR)) {
            toAnnotate.push(...collectTextNodes(node));
          }
        });
      });
      if (toAnnotate.length) applyAnnotations(toAnnotate);
    }, 120);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll('*').forEach(el => {
    if (el.shadowRoot) observer.observe(el.shadowRoot, { childList: true, subtree: true });
  });
}

function stopObserver() {
  if (observer) { observer.disconnect(); observer = null; }
  clearTimeout(debounceTimer);
}

// ── Video subtitle annotation ──────────────────────────────────────────────

const SUBTITLE_ROOTS = [
  '.ytp-caption-window-container',     // YouTube
  '.ytp-captions-text',                // YouTube alt
  '.player-timedtext',                 // Netflix
  '.bilibili-player-video-subtitle',   // Bilibili
  '.vjs-text-track-display',           // VideoJS (generic)
  '.ctp-root',                          // Amazon Prime
  '[data-purpose="captions-display"]', // Udemy
];

function getSubtitleRoots() {
  const found = [];
  SUBTITLE_ROOTS.forEach(sel => found.push(...document.querySelectorAll(sel)));
  return found;
}

function annotateSubtitleNode(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const p = node.parentElement;
    if (p && !p.closest(`[${ANNOTATION_ATTR}]`) && CHINESE_RE.test(node.textContent))
      applyAnnotations([node], 'video');
  } else if (node.nodeType === Node.ELEMENT_NODE && !node.hasAttribute(ANNOTATION_ATTR)) {
    const nodes = collectTextNodes(node);
    if (nodes.length) applyAnnotations(nodes, 'video');
  }
}

function startVideoObserver() {
  if (videoObserver) return;
  videoObserver = new MutationObserver(mutations => {
    if (!isVideoAnnotated || observerPaused) return;
    mutations.forEach(m => {
      if (m.type === 'childList') {
        m.addedNodes.forEach(n => annotateSubtitleNode(n));
      } else if (m.type === 'characterData') {
        // YouTube sometimes mutates text content in-place — catch it here
        const node = m.target;
        if (CHINESE_RE.test(node.textContent)) {
          const p = node.parentElement;
          if (p && !p.closest(`[${ANNOTATION_ATTR}]`)) applyAnnotations([node], 'video');
        }
      }
    });
  });

  const roots = getSubtitleRoots();
  const targets = roots.length ? roots : [document.body];
  targets.forEach(root => videoObserver.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
  }));
}

function stopVideoObserver() {
  if (videoObserver) { videoObserver.disconnect(); videoObserver = null; }
}

function annotateVideoSubtitles() {
  requestLexicon();

  const roots = getSubtitleRoots();
  if (roots.length) roots.forEach(r => applyAnnotations(collectTextNodes(r), 'video'));
  startVideoObserver();
  isVideoAnnotated = true;
}

function removeVideoAnnotations() {
  stopVideoObserver();
  document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"][data-ctp-annotation-source="video"]`).forEach(w => {
    const orig = w.dataset.orig || w.textContent || '';
    if (w.parentNode) w.parentNode.replaceChild(document.createTextNode(orig), w);
  });
  isVideoAnnotated = false;
}

// ── Message handler ────────────────────────────────────────────────────────

const onRuntimeMessage = (msg, _sender, sendResponse) => {
  switch (msg.type) {
    case 'PING':
      sendResponse({ alive: true });
      break;
    case 'GET_STATE': {
      // "Annotated" means pinyin is on the page — not that this copy of the script put it there
      // (auto-annotation at load, an earlier visit or a leftover copy did): the popup's button
      // must offer to remove it whenever it is there.
      sendResponse({
        annotated: findDeep(PAGE_WRAPPER).length > 0,
        format: currentFormat,
        videoAnnotated: isVideoAnnotated,
      });
      break;
    }
    case 'ANNOTATE_PAGE': {
      if (msg.format) currentFormat = msg.format;
      Promise.resolve(annotatePage()).then(annotationDone).then(() => {
        const rubyCount = findDeep(PAGE_WRAPPER).reduce((count, wrapper) => count + wrapper.querySelectorAll(`ruby[${ANNOTATION_ATTR}]`).length, 0);
        sendResponse({ ok: true, count: rubyCount, domain: location.hostname });
      });
      break;
    }
    case 'REMOVE_ANNOTATIONS':
      removeAnnotations();
      sendResponse({ ok: true });
      break;
    case 'SET_FORMAT':
      currentFormat = msg.format;
      if (isAnnotated) annotatePage();
      sendResponse({ ok: true });
      break;
    case 'START_OCR':
      configureOverlay();
      sendResponse({ ok: window.top === window && !!window.CTPOverlay && window.CTPOverlay.startTool() });
      break;
    case 'SET_SANDHI':
      sandhiOn = msg.on !== false;
      if (isAnnotated) annotatePage();
      sendResponse({ ok: true });
      break;
    case 'SET_TONE_COLORS':
      setToneColors(msg.on);
      if (isAnnotated) annotatePage();
      sendResponse({ ok: true });
      break;
    case 'SET_COLOR':
      pinyinColor = msg.color;
      if (pinyinColor === 'auto') {
        if (isAnnotated) annotatePage();
      } else {
        document.querySelectorAll(`[${ANNOTATION_ATTR}] rt`).forEach(rt => {
          rt.style.color = pinyinColor;
        });
      }
      sendResponse({ ok: true });
      break;
    case 'SET_PAGE_PINYIN_SIZE':
      pagePinyinSize = Math.max(8, Math.min(32, Number(msg.size) || 14));
      findDeep(PAGE_WRAPPER).forEach(wrapper => wrapper.querySelectorAll('rt').forEach(rt => { rt.style.fontSize = `${pagePinyinSize}px`; }));
      sendResponse({ ok: true, size: pagePinyinSize });
      break;
    case 'SET_VIDEO_PINYIN_SIZE':
      videoPinyinSize = Math.max(10, Math.min(40, Number(msg.size) || 18));
      findDeep(`[${ANNOTATION_ATTR}="wrapper"][data-ctp-annotation-source="video"]`).forEach(wrapper => wrapper.querySelectorAll('rt').forEach(rt => { rt.style.fontSize = `${videoPinyinSize}px`; }));
      sendResponse({ ok: true, size: videoPinyinSize });
      break;
    case 'ANNOTATE_VIDEO_SUBTITLES':
      if (msg.format) currentFormat = msg.format;
      annotateVideoSubtitles();
      sendResponse({ ok: true });
      break;
    case 'REMOVE_VIDEO_ANNOTATIONS':
      removeVideoAnnotations();
      sendResponse({ ok: true });
      break;
    case 'SET_TRANSLATE_ENABLED':
      // English under the sentences of the page: only when the person turns it on (the mini tool, the panel), and never with a
      // model download for a web page (see CTPTranslator above: the browser's translator or the server)
      translateEnabled = msg.on === true;
      if (isAnnotated) annotatePage();
      sendResponse({ ok: true });
      break;
    case 'GET_PAGE_CHINESE': {
      // the Chinese of the page, paragraph by paragraph, for the panel's empty field (the main text first: article / main)
      const scope = document.querySelector('article, main, [role="main"]') || document.body;
      const parts = [], seen = new Set(); let size = 0;
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, { acceptNode: n => (CHINESE_RE.test(n.textContent) && !n.parentElement.closest('script,style,noscript,textarea,input,rt,rp,nav,footer,ctp-mini-tool,[data-pinyin-ext="gloss-en"],[aria-hidden="true"]') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
      let node, block = null, line = '';
      const push = () => { const t = line.replace(/\s+/g, ' ').trim(); if (t && CHINESE_RE.test(t) && !seen.has(t)) { seen.add(t); parts.push(t); size += t.length; } line = ''; };
      while ((node = walker.nextNode()) && size < (msg.limit || 800)) {
        const b = node.parentElement.closest('p,div,li,h1,h2,h3,h4,h5,h6,td,dd,blockquote,section');
        if (b !== block) { push(); block = b; }
        line += node.textContent;
      }
      push();
      let text = parts.join('\n');
      if (text.length > (msg.limit || 800)) { const cut = text.slice(0, msg.limit || 800), end = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('\n')); text = end > 80 ? cut.slice(0, end + 1) : cut; }
      sendResponse({ text, domain: location.hostname });
      break;
    }
    case 'PANEL_ANNOTATE':
      if (msg.format) currentFormat = msg.format;
      annotatePage();
      sendResponse({ ok: true });
      break;
  }
  return true;
};
chrome.runtime.onMessage.addListener(onRuntimeMessage);
// the mini tool (mini-tool.js) drives the same actions as the panel, without a round trip through the browser
window.__ctpPage = {
  annotated: () => findDeep(PAGE_WRAPPER).length > 0,
  translating: () => translateEnabled,
  ask: msg => new Promise(resolve => onRuntimeMessage(msg, {}, resolve)),
};

// ── Keeping the annotation ─────────────────────────────────────────────────
// With "Annotate page" on, a page stays annotated when the address changes without a reload (single-page sites), when the page comes back
// from the back/forward cache, when the site replaces its <body>, and when the switch is flipped in another tab.
let keepOn = false, keepTimers = [], keepHref = location.href;
function keepAnnotated() {
  if (!keepOn || !document.body || document.visibilityState === 'hidden') return;
  if (!isAnnotated) { Promise.resolve(annotatePage()); return; }
  if (!observer || observedBody !== document.body) { stopObserver(); startObserver(); }
  const extra = collectTextNodes(document.body).filter(n => n.isConnected);
  if (extra.length) applyAnnotations(extra);
}
function scheduleKeep() {
  keepTimers.forEach(clearTimeout);
  keepTimers = [250, 1200, 3500].map(ms => setTimeout(keepAnnotated, ms));
}
try {
  window.addEventListener('popstate', scheduleKeep);
  window.addEventListener('hashchange', scheduleKeep);
  window.addEventListener('pageshow', scheduleKeep);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleKeep(); });
  if (window.navigation && window.navigation.addEventListener) window.navigation.addEventListener('navigatesuccess', scheduleKeep);
  setInterval(() => { if (keepOn && location.href !== keepHref) { keepHref = location.href; scheduleKeep(); } }, 1000);
  if (chrome.storage && chrome.storage.onChanged) chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !changes.autoAnnotate) return;
    keepOn = !!changes.autoAnnotate.newValue;
    if (keepOn) scheduleKeep(); else if (isAnnotated) removeAnnotations();
  });
} catch (_) { /* a page without these APIs just keeps the observer */ }

// ── Auto-annotate on page load ─────────────────────────────────────────────

try {
  if (chrome.runtime?.id) {
    chrome.storage.sync.get(['autoAnnotate', 'autoVideo', 'pinyinFormat', 'pinyinColor', 'pagePinyinSize', 'videoPinyinSize', 'sandhi', 'toneColors'], data => {
      if (data.pinyinFormat) currentFormat = data.pinyinFormat;
      sandhiOn = data.sandhi !== false;
      setToneColors(data.toneColors !== false);
      if (data.pinyinColor) pinyinColor = data.pinyinColor;
      if (data.pagePinyinSize) pagePinyinSize = Math.max(8, Math.min(32, Number(data.pagePinyinSize) || 14));
      if (data.videoPinyinSize) videoPinyinSize = Math.max(10, Math.min(40, Number(data.videoPinyinSize) || 18));
      if (data.autoVideo) runWhenReady(() => annotateVideoSubtitles());
      keepOn = !!data.autoAnnotate;
      if (data.autoAnnotate) {
        runWhenReady(() => {
          const t0 = Date.now();
          Promise.resolve(annotatePage()).then(annotationDone).then(() => {
            const count = findDeep(PAGE_WRAPPER).reduce((total, wrapper) => total + wrapper.querySelectorAll(`ruby[${ANNOTATION_ATTR}]`).length, 0);
            safeSendMessage({
              type: 'AMP_TRACK',
              event: count > 0 ? 'annotation_received' : 'annotation_empty',
              props: { duration_ms: Date.now() - t0, count, domain: location.hostname, format: currentFormat, source: 'auto' },
            });
          });
          // Update user properties via background relay
          safeSendMessage({ type: 'AMP_IDENTIFY', props: { авто_аннотация_включена: true } });
          // Backup scan for late-loading content (SPAs, lazy rendering)
          setTimeout(() => {
            if (isAnnotated && document.body) {
              const extra = collectTextNodes(document.body).filter(n => n.isConnected);
              if (extra.length > 0) applyAnnotations(extra);
            }
          }, 2000);
        });
      } else {
        // A recovered script can inherit annotations created by the previous extension context.
        // Keep watching those pages instead of reporting them as annotated but letting SPA updates
        // lose their pinyin.
        runWhenReady(() => {
          if (findDeep(PAGE_WRAPPER).length > 0) {
            isAnnotated = true;
            startObserver();
          }
          if (!data.autoVideo && findDeep(`[${ANNOTATION_ATTR}="wrapper"][data-ctp-annotation-source="video"]`).length > 0) {
            isVideoAnnotated = true;
            startVideoObserver();
          }
        });
      }
    });
  }
} catch (e) {
  console.error('CTP: storage.sync.get failed', e);
}

// Allows a recovered or updated build to take ownership of an already-open page without leaving
// duplicate observers or message listeners behind. The visible annotations remain intact.
window.__ctpContentTeardown = () => {
  try { stopObserver(); } catch (_) {}
  try { stopVideoObserver(); } catch (_) {}
  try { window.CTPOverlay && window.CTPOverlay.stopAll(); } catch (_) {}
  try { chrome.runtime.onMessage.removeListener(onRuntimeMessage); } catch (_) {}
  try { tooltipEl?.remove(); } catch (_) {}
  tooltipEl = null;
  document._ctpTooltipAttached = false;
};

// The panel's "Reload the page" left an action for this tab: annotate now, without another click (background.js: CONTENT_READY).
if (window === window.top) {
  try {
    chrome.runtime.sendMessage({ type: 'CONTENT_READY' }, reply => {
      void chrome.runtime.lastError;
      if (reply && reply.action === 'annotate') runWhenReady(() => Promise.resolve(annotatePage()).then(annotationDone).catch(() => {}));
    });
  } catch (_) { /* the extension was reloaded: nothing to do */ }
}
})();
