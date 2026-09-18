/* global PinyinPro, CDICT, segmentChinese */

(() => {
// Guard against double injection into the same frame: the popup falls back to
// chrome.scripting.executeScript when PING doesn't answer (e.g. a stale content
// script left over from before an extension reload). That re-run happens in the
// SAME isolated world, so top-level `let`/`const` here would throw "already
// declared" on the second run — bail out instead.
if (window.__ctpContentLoaded) return;
window.__ctpContentLoaded = true;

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
let observer         = null;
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

// ── Annotation color (auto = inherit from element) ────────────────────────

function getAnnotationColor(el) {
  if (pinyinColor !== 'auto') return pinyinColor;
  return (el && window.getComputedStyle(el).color) || '#ffffff';
}

// ── DOM annotation ─────────────────────────────────────────────────────────

function buildFragment(textNode) {
  const text = textNode.textContent;
  if (!CHINESE_RE.test(text)) return null;

  const color = getAnnotationColor(textNode.parentElement);
  const frag = document.createDocumentFragment();
  let buf = '';

  for (const char of text) {
    if (CHINESE_RE.test(char)) {
      if (buf) { frag.appendChild(document.createTextNode(buf)); buf = ''; }
      const ruby = document.createElement('ruby');
      ruby.setAttribute(ANNOTATION_ATTR, '1');
      ruby.appendChild(document.createTextNode(char));
      const rt = document.createElement('rt');
      rt.textContent = getRT(char);
      rt.setAttribute('style',
        `font-size:0.55em;color:${color};font-weight:500;line-height:1;`);
      ruby.appendChild(rt);
      frag.appendChild(ruby);
    } else {
      buf += char;
    }
  }
  if (buf) frag.appendChild(document.createTextNode(buf));
  return frag;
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

function applyAnnotations(nodes) {
  observerPaused = true;
  try {
    for (const node of nodes) {
      if (!document.body) { observerPaused = false; return; }
      try {
        if (!node.isConnected || !node.parentNode) continue;
        const orig = node.textContent;
        const frag = buildFragment(node);
        if (!frag) continue;
        const wrapper = document.createElement('span');
        wrapper.setAttribute(ANNOTATION_ATTR, 'wrapper');
        wrapper.dataset.orig = orig;
        wrapper.appendChild(frag);
        node.parentNode.replaceChild(wrapper, node);
      } catch (_) { /* skip broken node */ }
    }
  } finally {
    observerPaused = false;
  }
}

function annotatePage() {
  if (!document.body) return;
  if (isAnnotated) removeAnnotations();
  applyAnnotations(collectTextNodes(document.body));
  isAnnotated = true;
  startObserver();
}

function removeAnnotations() {
  stopObserver();
  document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).forEach(w => {
    const orig = w.dataset.orig || w.textContent || '';
    if (w.parentNode) {
      w.parentNode.replaceChild(document.createTextNode(orig), w);
    }
  });
  if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
  document._ctpTooltipAttached = false;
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

    const chineseText = ruby.childNodes[0]?.textContent?.trim();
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
      applyAnnotations([node]);
  } else if (node.nodeType === Node.ELEMENT_NODE && !node.hasAttribute(ANNOTATION_ATTR)) {
    const nodes = collectTextNodes(node);
    if (nodes.length) applyAnnotations(nodes);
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
          if (p && !p.closest(`[${ANNOTATION_ATTR}]`)) applyAnnotations([node]);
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
  const roots = getSubtitleRoots();
  if (roots.length) roots.forEach(r => applyAnnotations(collectTextNodes(r)));
  startVideoObserver();
  isVideoAnnotated = true;
}

function removeVideoAnnotations() {
  stopVideoObserver();
  isVideoAnnotated = false;
}

// ── Message handler ────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg.type) {
    case 'PING':
      sendResponse({ alive: true });
      break;
    case 'GET_STATE': {
      const hasWrappers =
        document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).length > 0;
      sendResponse({
        annotated: isAnnotated && hasWrappers,
        format: currentFormat,
        videoAnnotated: isVideoAnnotated,
      });
      break;
    }
    case 'ANNOTATE_PAGE': {
      if (msg.format) currentFormat = msg.format;
      annotatePage();
      const rubyCount = document.querySelectorAll(`ruby[${ANNOTATION_ATTR}]`).length;
      sendResponse({ ok: true, count: rubyCount, domain: location.hostname });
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
      translateEnabled = msg.enabled;
      sendResponse({ ok: true });
      break;
    case 'PANEL_ANNOTATE':
      if (msg.format) currentFormat = msg.format;
      annotatePage();
      sendResponse({ ok: true });
      break;
  }
  return true;
});

// ── Auto-annotate on page load ─────────────────────────────────────────────

try {
  if (chrome.runtime?.id) {
    chrome.storage.sync.get(['autoAnnotate', 'autoSites', 'autoVideo', 'pinyinFormat', 'pinyinColor', 'translateEnabled'], data => {
      if (data.pinyinFormat) currentFormat = data.pinyinFormat;
      if (data.pinyinColor) pinyinColor = data.pinyinColor;
      translateEnabled = !!data.translateEnabled;
      if (data.autoVideo) runWhenReady(() => annotateVideoSubtitles());
      if (data.autoAnnotate || (data.autoSites && data.autoSites[location.hostname])) {
        runWhenReady(() => {
          const t0 = Date.now();
          annotatePage();
          const count = document.querySelectorAll(`ruby[${ANNOTATION_ATTR}]`).length;
          safeSendMessage({
            type: 'AMP_TRACK',
            event: 'Расш_аннотация_получена',
            props: {
              время_мс:          Date.now() - t0,
              кол_во_иероглифов: count,
              домен:             location.hostname,
              формат:            currentFormat,
              источник:          'авто',
            },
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
      }
    });
  }
} catch (e) {
  console.error('CTP: storage.sync.get failed', e);
}

})();
