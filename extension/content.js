/* global PinyinPro, CHINESE_TEXT_SEGMENTS */
const { pinyin } = PinyinPro;
const { CHINESE_RE, segmentText } = CHINESE_TEXT_SEGMENTS;

const ANNOTATION_ATTR = 'data-pinyin-ext';

let isAnnotated      = false;
let currentFormat    = 'symbol';
let pinyinColor      = 'auto';
let observer         = null;
let observerPaused   = false;
let isVideoAnnotated = false;
let videoObserver    = null;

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

  for (const segment of segmentText(text)) {
    if (!segment.isChinese) {
      frag.appendChild(document.createTextNode(segment.text));
      continue;
    }
    // Each Chinese character in the run gets its own <ruby> so the pinyin
    // annotation lines up character-by-character, not per-run.
    for (const char of segment.text) {
      const ruby = document.createElement('ruby');
      ruby.setAttribute(ANNOTATION_ATTR, '1');
      ruby.appendChild(document.createTextNode(char));
      const rt = document.createElement('rt');
      rt.textContent = getRT(char);
      rt.setAttribute('style',
        `font-size:0.55em;color:${color};font-weight:500;line-height:1;`);
      ruby.appendChild(rt);
      frag.appendChild(ruby);
    }
  }
  return frag;
}

function collectTextNodes(root) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      const tag = p.tagName;
      if (['SCRIPT','STYLE','NOSCRIPT','TEXTAREA','INPUT',
           'CODE','PRE','RT'].includes(tag))
        return NodeFilter.FILTER_REJECT;
      if (p.closest(`[${ANNOTATION_ATTR}]`)) return NodeFilter.FILTER_REJECT;
      return CHINESE_RE.test(node.textContent)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    }
  });
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function applyAnnotations(nodes) {
  observerPaused = true;
  nodes.forEach(node => {
    if (!node.parentNode) return;
    const orig = node.textContent;
    const frag = buildFragment(node);
    if (!frag) return;
    const wrapper = document.createElement('span');
    wrapper.setAttribute(ANNOTATION_ATTR, 'wrapper');
    wrapper.dataset.orig = orig;
    wrapper.appendChild(frag);
    node.parentNode.replaceChild(wrapper, node);
  });
  observerPaused = false;
}

function annotatePage() {
  if (isAnnotated) removeAnnotations();
  applyAnnotations(collectTextNodes(document.body));
  isAnnotated = true;
  startObserver();
}

function removeAnnotations() {
  stopObserver();
  document.querySelectorAll(`[${ANNOTATION_ATTR}="wrapper"]`).forEach(w => {
    w.parentNode.replaceChild(document.createTextNode(w.dataset.orig), w);
  });
  isAnnotated = false;
}

// ── MutationObserver for dynamic / SPA content ────────────────────────────

let debounceTimer = null;

function startObserver() {
  if (observer) return;
  observer = new MutationObserver(mutations => {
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
        // YouTube sometimes mutates text content in-place, catch it here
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
  }
  return true;
});

// ── Auto-annotate on page load ─────────────────────────────────────────────

chrome.storage.sync.get(['autoAnnotate', 'pinyinFormat', 'pinyinColor'], data => {
  if (data.pinyinFormat) currentFormat = data.pinyinFormat;
  if (data.pinyinColor) pinyinColor = data.pinyinColor;
  if (data.autoAnnotate) {
    const t0 = Date.now();
    annotatePage();
    const count = document.querySelectorAll(`ruby[${ANNOTATION_ATTR}]`).length;
    chrome.runtime.sendMessage({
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
    chrome.runtime.sendMessage({ type: 'AMP_IDENTIFY', props: { авто_аннотация_включена: true } });
  }
});
