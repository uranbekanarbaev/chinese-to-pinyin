// ── Global error handlers (catches silent popup crashes) ───────────────────
window.onerror = (msg, src, line) => { console.error('CTP popup error:', msg, src, line); };
window.onunhandledrejection = (e) => { console.error('CTP popup rejection:', e.reason); };

const { pinyin } = PinyinPro;

// ── DOM refs ───────────────────────────────────────────────────────────────
const inputText        = document.getElementById('inputText');
const outputArea       = document.getElementById('outputArea');
const annotateBtn      = document.getElementById('annotateBtn');
const clearBtn         = document.getElementById('clearBtn');
const pageStatus       = document.getElementById('pageStatus');
const removeBtn        = document.getElementById('removeBtn');
const formatSelector   = document.getElementById('formatSelector');
const autoToggle       = document.getElementById('autoAnnotate');
const videoAnnotateBtn = document.getElementById('videoAnnotateBtn');
const videoStatus      = document.getElementById('videoStatus');
const removeVideoBtn   = document.getElementById('removeVideoBtn');
const settingsBtn      = document.getElementById('settingsBtn');
const settingsPanel    = document.getElementById('settingsPanel');
const colorTrigger     = document.getElementById('colorTrigger');
const colorDropdown    = document.getElementById('colorDropdown');
const colorSwatch      = document.getElementById('colorSwatch');
const colorLabel       = document.getElementById('colorLabel');
const copyBtns         = document.getElementById('copyBtns');
const copyPinyinBtn    = document.getElementById('copyPinyinBtn');
const copyCnBtn        = document.getElementById('copyCnBtn');
const copyBothBtn      = document.getElementById('copyBothBtn');
const pageBanner       = document.getElementById('pageBanner');
const bannerIcon       = document.getElementById('bannerIcon');
const bannerTitle      = document.getElementById('bannerTitle');
const bannerDesc       = document.getElementById('bannerDesc');
const bannerRefresh    = document.getElementById('bannerRefresh');
const translateOutput  = document.getElementById('translateOutput');
const translateToggle  = document.getElementById('translateToggle');
const translateToggleRow = document.getElementById('translateToggleRow');

// Guard required elements
const REQUIRED_ELEMENTS = [inputText, outputArea, annotateBtn, formatSelector];
if (REQUIRED_ELEMENTS.some(el => !el)) {
  console.error('CTP: missing DOM element, aborting');
  // Don't throw — let whatever works still work
}

const CHINESE_RE     = /[一-鿿㐀-䶿豈-﫿]/;
const PINYIN_CHAR_RE = /[a-züāáǎàōóǒòēéěèīíǐìūúǔùǖǘǚǜ]/i;

let currentFormat = 'symbol';
let conversionDebounceTimer = null;
let translateDebounceTimer = null;

// ── Reverse index ──────────────────────────────────────────────────────────

let reverseIdx = null;

function buildReverseIndex() {
  if (reverseIdx) return;
  reverseIdx = {};
  for (let cp = 0x4E00; cp <= 0x9FFF; cp++) {
    const char = String.fromCodePoint(cp);
    const py = pinyin(char, { toneType: 'none' });
    if (!py || py === char) continue;
    const key = py.replace(/v/g, 'u');
    if (!/^[a-z]+$/.test(key)) continue;
    if (!reverseIdx[key]) reverseIdx[key] = [];
    reverseIdx[key].push(char);
  }
}

setTimeout(buildReverseIndex, 60);

// ── Input mode detection ───────────────────────────────────────────────────

function detectMode(text) {
  const t = text.trim();
  if (!t || CHINESE_RE.test(t)) return 'chinese';
  if (PINYIN_CHAR_RE.test(t)) return 'pinyin';
  return 'chinese';
}

function normalizeSyllable(s) {
  return s.trim().toLowerCase()
    .replace(/[1-5]$/, '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[üv]/g, 'u');
}

function getRT(char, format) {
  switch (format) {
    case 'symbol':
    case 'symbol-space': return pinyin(char, { toneType: 'symbol' });
    case 'num':          return pinyin(char, { toneType: 'num' });
    case 'none':         return pinyin(char, { toneType: 'none' });
    default:             return pinyin(char, { toneType: 'symbol' });
  }
}

// ── Chinese → Pinyin HTML ──────────────────────────────────────────────────

function toAnnotatedHTML(text, format) {
  if (!text) return '';
  const addSpace = format === 'symbol-space';
  return Array.from(text).map(char => {
    if (CHINESE_RE.test(char)) {
      const py = getRT(char, format);
      return `<ruby>${char}<rt>${py}</rt></ruby>${addSpace ? ' ' : ''}`;
    }
    if (char === '\n') return '<br>';
    return `<span class="non-chinese">${char}</span>`;
  }).join('');
}

// ── Pinyin → Chinese HTML ──────────────────────────────────────────────────

function pinyinToChineseHTML(text) {
  const syllables = text.trim().split(/\s+/).filter(Boolean);
  if (!syllables.length) return '';
  if (!reverseIdx) return '<div class="py2cn-loading">Building dictionary…</div>';

  const mainParts = [], altGroups = [];

  for (const syl of syllables) {
    const key = normalizeSyllable(syl);
    const candidates = reverseIdx[key] || [];
    const best = candidates[0] || '?';
    const confirmedPy = candidates.length ? getRT(best, currentFormat) : syl;

    mainParts.push(`<ruby>${best}<rt>${confirmedPy}</rt></ruby>`);

    const alts = candidates.slice(1, 9).map(c =>
      `<span class="py2cn-char" title="${pinyin(c, { toneType: 'symbol' })}">${c}</span>`
    ).join('');

    altGroups.push(`
      <div class="py2cn-alt-group">
        <span class="py2cn-syl">${syl}</span>
        <div class="py2cn-chars">
          <span class="py2cn-char best">${best}</span>${alts}
        </div>
      </div>`);
  }

  return `
    <div class="py2cn-main">${mainParts.join('')}</div>
    <div class="py2cn-alts">${altGroups.join('')}</div>`;
}

// ── Local dictionary lookup ────────────────────────────────────────────────

function lookupLocal(chineseText) {
  if (!window.CDICT || !window.segmentChinese) return null;
  if (!chineseText?.trim()) return null;
  const CHINESE_CHARS_RE = /[一-鿿㐀-䶿豈-﫿]/;
  const chinese = Array.from(chineseText).filter(c => CHINESE_CHARS_RE.test(c)).join('');
  if (!chinese) return null;
  const segments = window.segmentChinese(chinese);
  const parts = segments.map(seg => {
    const meaning = window.CDICT[seg];
    return meaning ? `${seg}: ${meaning}` : null;
  }).filter(Boolean);
  return parts.length ? parts.join(' | ') : null;
}

// ── Chrome Translator API (popup context, separate instance from content.js) ─

let _popupTranslatorInstance = null;
let _popupTranslatorState    = 'idle';

async function ensureTranslatorPopup(onProgress) {
  if (_popupTranslatorState === 'ready' && _popupTranslatorInstance) return _popupTranslatorInstance;
  if (_popupTranslatorState === 'unavailable') return null;
  if (!('Translator' in self)) { _popupTranslatorState = 'unavailable'; return null; }
  try {
    _popupTranslatorState = 'checking';
    const avail = await Promise.race([
      self.Translator.availability({ sourceLanguage: 'zh', targetLanguage: 'en' }),
      new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 5000)),
    ]);
    if (avail === 'no') { _popupTranslatorState = 'unavailable'; return null; }
    _popupTranslatorState = 'downloading';
    _popupTranslatorInstance = await self.Translator.create({
      sourceLanguage: 'zh', targetLanguage: 'en',
      monitor: (m) => {
        m.addEventListener('downloadprogress', (e) => {
          const pct = e.total > 0 ? Math.round((e.loaded / e.total) * 100) : null;
          if (onProgress) onProgress(pct);
        });
      },
    });
    _popupTranslatorState = 'ready';
    return _popupTranslatorInstance;
  } catch (e) {
    _popupTranslatorState = 'unavailable';
    return null;
  }
}

async function translateWithChromeAPI(text) {
  if (!('Translator' in self)) return null;
  try {
    const t = await ensureTranslatorPopup((pct) => {
      if (translateOutput) translateOutput.textContent = pct != null ? `Downloading model… ${pct}%` : 'Downloading model…';
    });
    if (!t) return null;
    return await Promise.race([
      t.translate(text),
      new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 8000)),
    ]);
  } catch { return null; }
}

// ── Translation (Chrome Translator > local CDICT > MyMemory API) ──────────

async function translateText(text) {
  if (!text?.trim()) return;
  const el = translateOutput;
  if (!el) return;

  // 1. Try Chrome Translator API first (offline, best quality)
  const chromeResult = await translateWithChromeAPI(text);
  if (chromeResult) {
    el.textContent = chromeResult;
    el.classList.remove('hidden');
    return;
  }

  const chinese = Array.from(text).filter(c => CHINESE_RE.test(c)).join('');
  if (!chinese) return;

  // 2. Local CDICT for short text (≤ 6 Chinese chars)
  if (chinese.length <= 6) {
    const local = lookupLocal(text);
    if (local) {
      el.textContent = local;
      el.classList.remove('hidden');
      return;
    }
  }

  // 3. MyMemory API fallback
  el.textContent = '…';
  el.classList.remove('hidden');
  try {
    const q = encodeURIComponent(chinese.slice(0, 500));
    const r = await Promise.race([
      fetch(`https://api.mymemory.translated.net/get?q=${q}&langpair=zh|en`).then(x => x.json()),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000))
    ]);
    if (r?.responseStatus === 200 && r?.responseData?.translatedText) {
      el.textContent = r.responseData.translatedText;
    } else {
      el.classList.add('hidden');
    }
  } catch {
    el.classList.add('hidden');
  }
}

// ── Preview update ─────────────────────────────────────────────────────────

function updatePreview() {
  if (!inputText || !outputArea) return;
  const text = inputText.value;
  if (!text.trim()) {
    outputArea.classList.add('hidden');
    outputArea.innerHTML = '';
    if (copyBtns) copyBtns.classList.add('hidden');
    if (translateOutput) { translateOutput.classList.add('hidden'); translateOutput.textContent = ''; }
    clearTimeout(conversionDebounceTimer);
    clearTimeout(translateDebounceTimer);
    return;
  }

  const mode = detectMode(text);

  if (mode === 'chinese') {
    outputArea.innerHTML = toAnnotatedHTML(text, currentFormat);
    if (copyBtns) copyBtns.classList.remove('hidden');
    clearTimeout(conversionDebounceTimer);
    conversionDebounceTimer = setTimeout(() => {
      const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
      if (count > 0) {
        track('Расш_конвертация_текста', { кол_во_иероглифов: count, формат: currentFormat });
      }
    }, 1500);

    // Debounced translation
    clearTimeout(translateDebounceTimer);
    translateDebounceTimer = setTimeout(() => translateText(text), 2000);
  } else {
    outputArea.innerHTML = pinyinToChineseHTML(text);
    if (copyBtns) copyBtns.classList.add('hidden');
    if (translateOutput) { translateOutput.classList.add('hidden'); translateOutput.textContent = ''; }
    clearTimeout(translateDebounceTimer);
  }

  outputArea.classList.remove('hidden');
}

if (inputText) inputText.addEventListener('input', updatePreview);

// ── Paste fix ──────────────────────────────────────────────────────────────

if (inputText) {
  inputText.addEventListener('paste', e => {
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    if (!text || !CHINESE_RE.test(text) || !PINYIN_CHAR_RE.test(text)) return;
    e.preventDefault();
    const cleaned = text
      .replace(/[a-züāáǎàōóǒòēéěèīíǐìūúǔùǖǘǚǜ\d\s]+/gi, '')
      .trim();
    const s = inputText.selectionStart, end = inputText.selectionEnd;
    inputText.value = inputText.value.slice(0, s) + cleaned + inputText.value.slice(end);
    inputText.selectionStart = inputText.selectionEnd = s + cleaned.length;
    updatePreview();
  });
}

// ── Clear ──────────────────────────────────────────────────────────────────

if (clearBtn) {
  clearBtn.addEventListener('click', () => {
    track('Расш_текст_очищен');
    clearTimeout(conversionDebounceTimer);
    clearTimeout(translateDebounceTimer);
    if (inputText) inputText.value = '';
    if (outputArea) { outputArea.innerHTML = ''; outputArea.classList.add('hidden'); }
    if (copyBtns) copyBtns.classList.add('hidden');
    if (translateOutput) { translateOutput.classList.add('hidden'); translateOutput.textContent = ''; }
    if (inputText) inputText.focus();
  });
}

// ── Copy buttons ───────────────────────────────────────────────────────────

function flashBtn(btn, original) {
  btn.textContent = 'Copied ✓';
  btn.classList.add('copied');
  setTimeout(() => { btn.textContent = original; btn.classList.remove('copied'); }, 1200);
}

if (copyPinyinBtn) {
  copyPinyinBtn.addEventListener('click', () => {
    const text = inputText ? inputText.value.trim() : '';
    const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
    track('Расш_результат_скопирован', { вид: 'пиньинь', кол_во_иероглифов: count });
    const py = pinyin(text, { toneType: 'symbol', separator: ' ' });
    navigator.clipboard.writeText(py);
    flashBtn(copyPinyinBtn, 'Copy Pīnyīn');
  });
}

if (copyCnBtn) {
  copyCnBtn.addEventListener('click', () => {
    const text = inputText ? inputText.value.trim() : '';
    const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
    track('Расш_результат_скопирован', { вид: 'иероглифы', кол_во_иероглифов: count });
    navigator.clipboard.writeText(text);
    flashBtn(copyCnBtn, 'Copy 汉字');
  });
}

if (copyBothBtn) {
  copyBothBtn.addEventListener('click', () => {
    const text = inputText ? inputText.value.trim() : '';
    const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
    track('Расш_результат_скопирован', { вид: 'оба', кол_во_иероглифов: count });
    const py = pinyin(text, { toneType: 'symbol', separator: ' ' });
    navigator.clipboard.writeText(`${text}\n${py}`);
    flashBtn(copyBothBtn, 'Copy Both');
  });
}

// ── Format selector ────────────────────────────────────────────────────────

if (formatSelector) {
  formatSelector.addEventListener('click', e => {
    const btn = e.target.closest('.format-btn');
    if (!btn) return;
    currentFormat = btn.dataset.format;
    document.querySelectorAll('.format-btn').forEach(b =>
      b.classList.toggle('active', b === btn)
    );
    chrome.storage.sync.set({ pinyinFormat: currentFormat });
    track('Расш_настройка_формат_изменена', { значение: currentFormat });
    ampIdentify({ любимый_формат: currentFormat });
    updatePreview();
    sendToTab({ type: 'SET_FORMAT', format: currentFormat });
  });
}

// ── Tab messaging ──────────────────────────────────────────────────────────

function sendToTab(message, timeoutMs = 5000) {
  return new Promise(resolve => {
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      if (!tabs?.length || !tabs[0]) return resolve(null);
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; resolve(null); } }, timeoutMs);
      try {
        chrome.tabs.sendMessage(tabs[0].id, message, resp => {
          clearTimeout(timer);
          if (!done) {
            done = true;
            if (chrome.runtime.lastError) resolve(null);
            else resolve(resp);
          }
        });
      } catch (_) {
        clearTimeout(timer);
        if (!done) { done = true; resolve(null); }
      }
    });
  });
}

// ── Page status banner ─────────────────────────────────────────────────────

const RESTRICTED_PREFIXES = [
  'chrome://', 'chrome-extension://', 'about:', 'edge://',
  'brave://', 'data:', 'javascript:',
];

function isRestrictedUrl(url) {
  if (!url) return true;
  return RESTRICTED_PREFIXES.some(p => url.startsWith(p));
}

function showBanner(type, title, desc, withRefresh) {
  if (!pageBanner) return;
  pageBanner.className = `page-banner ${type}`;
  if (bannerIcon) bannerIcon.textContent = type === 'warn' ? '!' : 'i';
  if (bannerTitle) bannerTitle.textContent = title;
  if (bannerDesc) bannerDesc.textContent = desc;
  if (bannerRefresh) bannerRefresh.classList.toggle('hidden', !withRefresh);
  if (annotateBtn) annotateBtn.style.cssText      = 'opacity:0.4;pointer-events:none';
  if (videoAnnotateBtn) videoAnnotateBtn.style.cssText = 'opacity:0.4;pointer-events:none';
  track('Расш_баннер_показан', { тип: type, заголовок: title });
}

function hideBanner() {
  if (!pageBanner) return;
  pageBanner.classList.add('hidden');
  if (annotateBtn) annotateBtn.style.cssText      = '';
  if (videoAnnotateBtn) videoAnnotateBtn.style.cssText = '';
}

if (bannerRefresh) {
  bannerRefresh.addEventListener('click', () => {
    track('Расш_обновить_страницу');
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      if (tabs[0]) chrome.tabs.reload(tabs[0].id);
    });
  });
}

// ── AHA moment: update annotation count + user properties ─────────────────

function _onAnnotationSuccess(count, domain) {
  chrome.storage.local.get(['annotation_count', 'first_annotation_date'], data => {
    const total    = (data.annotation_count || 0) + 1;
    const firstDate = data.first_annotation_date || new Date().toISOString();
    const updates  = { annotation_count: total };
    if (!data.first_annotation_date) updates.first_annotation_date = firstDate;
    chrome.storage.local.set(updates);

    // AHA moment — 5th successful annotation
    if (total === 5) {
      const дней_с_первого = Math.floor(
        (Date.now() - new Date(firstDate).getTime()) / 86400000
      );
      track('Расш_пользователь_активирован', {
        запросов:        total,
        дней_с_первого,
      });
    }

    ampIdentify({
      всего_аннотаций:      total,
      первая_аннотация_дата: firstDate,
      любимый_формат:       currentFormat,
    });
  });
}

// ── Page / video annotation ────────────────────────────────────────────────

async function syncAnnotationState() {
  const tabs = await new Promise(r =>
    chrome.tabs.query({ active: true, currentWindow: true }, r)
  );
  const tab = tabs?.[0];
  if (!tab) return;

  if (isRestrictedUrl(tab.url)) {
    showBanner('warn', 'Not available here', 'Extensions cannot run on browser internal pages.', false);
    return;
  }

  // Check if content script is alive via PING
  const ping = await sendToTab({ type: 'PING' }, 1500);
  if (!ping?.alive) {
    showBanner('info', 'Content script not responding',
      'Content script failed to load. Try refreshing the page or reinstalling the extension.', true);
    return;
  }

  hideBanner();
  const resp = await sendToTab({ type: 'GET_STATE' });
  if (resp) {
    setAnnotated(resp.annotated);
    setVideoAnnotated(resp.videoAnnotated);
  }
}

function setAnnotated(on) {
  if (!annotateBtn) return;
  if (on) {
    annotateBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
        <polyline points="2,8 6,12 13,4" stroke="currentColor" stroke-width="1.8"
          fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      </svg> Page Annotated`;
    annotateBtn.classList.add('active');
    if (pageStatus) pageStatus.classList.remove('hidden');
  } else {
    annotateBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
        <rect x="1" y="2" width="13" height="11" rx="2" stroke="currentColor" stroke-width="1.4" fill="none"/>
        <line x1="3.5" y1="5.5" x2="11.5" y2="5.5" stroke="currentColor" stroke-width="1.3"/>
        <line x1="3.5" y1="8"   x2="9.5"  y2="8"   stroke="currentColor" stroke-width="1.3"/>
        <line x1="3.5" y1="10.5" x2="7"  y2="10.5" stroke="currentColor" stroke-width="1.3"/>
      </svg> Annotate Page`;
    annotateBtn.classList.remove('active');
    if (pageStatus) pageStatus.classList.add('hidden');
  }
}

if (annotateBtn) {
  annotateBtn.addEventListener('click', async () => {
    const resp = await sendToTab({ type: 'GET_STATE' });
    if (resp && resp.annotated) {
      await sendToTab({ type: 'REMOVE_ANNOTATIONS' });
      setAnnotated(false);
      track('Расш_аннотации_удалены');
    } else {
      const t0 = Date.now();
      track('Расш_аннотация_запрошена', { формат: currentFormat });
      const result = await sendToTab({ type: 'ANNOTATE_PAGE', format: currentFormat });
      if (result) {
        setAnnotated(true);
        track('Расш_аннотация_получена', {
          время_мс:          Date.now() - t0,
          кол_во_иероглифов: result.count  || 0,
          домен:             result.domain || '',
          формат:            currentFormat,
          источник:          'ручная',
        });
        _onAnnotationSuccess(result.count || 0, result.domain || '');
      } else {
        track('Расш_аннотация_ошибка', { тип: 'нет_ответа_от_страницы' });
      }
    }
  });
}

if (removeBtn) {
  removeBtn.addEventListener('click', async () => {
    await sendToTab({ type: 'REMOVE_ANNOTATIONS' });
    setAnnotated(false);
  });
}

// ── Video subtitle annotation ──────────────────────────────────────────────

const VIDEO_ICON = `<svg width="15" height="15" viewBox="0 0 15 15" fill="none">
  <rect x="1" y="3" width="9" height="9" rx="1.5" stroke="currentColor" stroke-width="1.4" fill="none"/>
  <path d="M10 5.8L14 3.5V11.5L10 9.2V5.8Z" stroke="currentColor" stroke-width="1.4"
    fill="none" stroke-linejoin="round"/>
</svg>`;
const CHECK_ICON = `<svg width="15" height="15" viewBox="0 0 15 15" fill="none">
  <polyline points="2,8 6,12 13,4" stroke="currentColor" stroke-width="1.8"
    fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

function setVideoAnnotated(on) {
  if (!videoAnnotateBtn) return;
  if (on) {
    videoAnnotateBtn.innerHTML = `${CHECK_ICON} Video Annotated`;
    videoAnnotateBtn.classList.add('active');
    if (videoStatus) videoStatus.classList.remove('hidden');
  } else {
    videoAnnotateBtn.innerHTML = `${VIDEO_ICON} Annotate Video Subtitles`;
    videoAnnotateBtn.classList.remove('active');
    if (videoStatus) videoStatus.classList.add('hidden');
  }
}

if (videoAnnotateBtn) {
  videoAnnotateBtn.addEventListener('click', async () => {
    const resp = await sendToTab({ type: 'GET_STATE' });
    if (resp && resp.videoAnnotated) {
      await sendToTab({ type: 'REMOVE_VIDEO_ANNOTATIONS' });
      setVideoAnnotated(false);
      track('Расш_аннотация_видео_удалена');
    } else {
      const t0 = Date.now();
      track('Расш_аннотация_видео_запрошена', { формат: currentFormat });
      const result = await sendToTab({ type: 'ANNOTATE_VIDEO_SUBTITLES', format: currentFormat });
      if (result) {
        setVideoAnnotated(true);
        track('Расш_аннотация_видео_получена', {
          время_мс: Date.now() - t0,
          формат:   currentFormat,
        });
      } else {
        track('Расш_аннотация_ошибка', { тип: 'нет_ответа_видео' });
      }
    }
  });
}

if (removeVideoBtn) {
  removeVideoBtn.addEventListener('click', async () => {
    await sendToTab({ type: 'REMOVE_VIDEO_ANNOTATIONS' });
    setVideoAnnotated(false);
  });
}

// ── Settings panel ─────────────────────────────────────────────────────────

if (settingsBtn) {
  settingsBtn.addEventListener('click', () => {
    const open = settingsPanel ? settingsPanel.classList.toggle('hidden') : false;
    settingsBtn.classList.toggle('active', !open);
  });
}

// ── Color picker ───────────────────────────────────────────────────────────

function applyColorSelection(color, label) {
  if (!colorSwatch || !colorLabel) return;
  if (color === 'auto') {
    colorSwatch.className = 'color-swatch auto-swatch';
    colorSwatch.textContent = 'A';
    colorSwatch.removeAttribute('style');
  } else {
    colorSwatch.className = 'color-swatch';
    colorSwatch.textContent = '';
    colorSwatch.style.background = color;
    colorSwatch.style.border = color.toLowerCase() === '#ffffff'
      ? '1px solid #d1d5db' : '';
  }
  colorLabel.textContent = label;
  document.querySelectorAll('.color-opt').forEach(b =>
    b.classList.toggle('active', b.dataset.color === color)
  );
  chrome.storage.sync.set({ pinyinColor: color });
  sendToTab({ type: 'SET_COLOR', color });
}

if (colorTrigger) {
  colorTrigger.addEventListener('click', e => {
    e.stopPropagation();
    if (colorDropdown) colorDropdown.classList.toggle('hidden');
  });
}

if (colorDropdown) {
  colorDropdown.addEventListener('click', e => {
    const opt = e.target.closest('.color-opt');
    if (!opt) return;
    colorDropdown.classList.add('hidden');
    track('Расш_настройка_цвет_изменена', { значение: opt.dataset.color });
    applyColorSelection(opt.dataset.color, opt.dataset.label);
  });
}

document.addEventListener('click', () => { if (colorDropdown) colorDropdown.classList.add('hidden'); });

// ── Auto-annotate ──────────────────────────────────────────────────────────

if (autoToggle) {
  autoToggle.addEventListener('change', async () => {
    const value = autoToggle.checked;
    chrome.storage.sync.set({ autoAnnotate: value });
    track('Расш_настройка_авто_аннотация_изменена', { значение: value });
    ampIdentify({ авто_аннотация_включена: value });
    if (value) {
      await sendToTab({ type: 'ANNOTATE_PAGE', format: currentFormat });
      setAnnotated(true);
    }
  });
}

// ── Translation toggle ─────────────────────────────────────────────────────

// Show translate row only on Chrome 138+ with Translator API
if (translateToggleRow) {
  translateToggleRow.classList.toggle('hidden', !('Translator' in self));
}

if (translateToggle) {
  translateToggle.addEventListener('change', () => {
    const value = translateToggle.checked;
    chrome.storage.sync.set({ translateEnabled: value });
    if (value) {
      track('Расш_перевод_включён', { источник: 'popup' });
    } else {
      track('Расш_перевод_выключен');
    }
    sendToTab({ type: 'SET_TRANSLATE_ENABLED', enabled: value });
  });
}

// ── Star rating ────────────────────────────────────────────────────────────

const FORM_URL    = 'https://forms.gle/9WpsTgVc8vbn2Yrs7';
const starsWidget = document.getElementById('starsWidget');

if (starsWidget) {
  starsWidget.addEventListener('mousemove', e => {
    const star = e.target.closest('.star');
    if (!star) return;
    const n = +star.dataset.n;
    starsWidget.querySelectorAll('.star').forEach(s =>
      s.classList.toggle('lit', +s.dataset.n <= n)
    );
  });

  starsWidget.addEventListener('mouseleave', () => {
    starsWidget.querySelectorAll('.star').forEach(s => s.classList.remove('lit'));
  });

  starsWidget.addEventListener('click', e => {
    const star = e.target.closest('.star');
    if (star) {
      track('Расш_рейтинг_оставлен', { оценка: +star.dataset.n });
      chrome.tabs.create({ url: FORM_URL });
    }
  });
}

// ── Init ───────────────────────────────────────────────────────────────────

chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate', 'pinyinColor', 'translateEnabled'], data => {
  if (data.pinyinFormat) {
    currentFormat = data.pinyinFormat;
    document.querySelectorAll('.format-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.format === currentFormat)
    );
  }
  const savedColor = data.pinyinColor || 'auto';
  const opt = document.querySelector(`.color-opt[data-color="${savedColor}"]`);
  if (opt) applyColorSelection(savedColor, opt.dataset.label);
  if (data.autoAnnotate && autoToggle) autoToggle.checked = true;
  if (data.translateEnabled && translateToggle) translateToggle.checked = true;
});

syncAnnotationState();

// Расш_иконка_нажата — иконка расширения нажата (popup = icon click)
chrome.storage.local.get('ctp_popup_opened', data => {
  chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate'], settings => {
    const первый_раз = !data.ctp_popup_opened;
    track('Расш_иконка_нажата', {
      первый_раз,
      формат_пиньиня: settings.pinyinFormat || 'symbol',
      авто_аннотация: !!settings.autoAnnotate,
    });
    if (первый_раз) chrome.storage.local.set({ ctp_popup_opened: true });
  });
});

// ── Context menu: pre-fill selected text ───────────────────────────────────

chrome.storage.local.get(['pendingText'], data => {
  if (data.pendingText) {
    track('Расш_контекстное_меню_нажато', {
      длина_текста: data.pendingText.length,
      есть_контент: data.pendingText.length > 0,
    });
    if (inputText) inputText.value = data.pendingText;
    chrome.storage.local.remove('pendingText');
    updatePreview();
    if (inputText) inputText.focus();
  }
});
