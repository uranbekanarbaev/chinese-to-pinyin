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

const CHINESE_RE     = /[一-鿿㐀-䶿豈-﫿]/;
const PINYIN_CHAR_RE = /[a-züāáǎàōóǒòēéěèīíǐìūúǔùǖǘǚǜ]/i;

let currentFormat = 'symbol';
let conversionDebounceTimer = null;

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

// ── Preview update ─────────────────────────────────────────────────────────

function updatePreview() {
  const text = inputText.value;
  if (!text.trim()) {
    outputArea.classList.add('hidden');
    outputArea.innerHTML = '';
    copyBtns.classList.add('hidden');
    clearTimeout(conversionDebounceTimer);
    return;
  }

  const mode = detectMode(text);

  if (mode === 'chinese') {
    outputArea.innerHTML = toAnnotatedHTML(text, currentFormat);
    copyBtns.classList.remove('hidden');
    clearTimeout(conversionDebounceTimer);
    conversionDebounceTimer = setTimeout(() => {
      const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
      if (count > 0) {
        ampTrack('Расш_конвертация_текста', { кол_во_иероглифов: count, формат: currentFormat });
      }
    }, 1500);
  } else {
    outputArea.innerHTML = pinyinToChineseHTML(text);
    copyBtns.classList.add('hidden');
  }

  outputArea.classList.remove('hidden');
}

inputText.addEventListener('input', updatePreview);

// ── Paste fix ──────────────────────────────────────────────────────────────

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

// ── Clear ──────────────────────────────────────────────────────────────────

clearBtn.addEventListener('click', () => {
  ampTrack('Расш_текст_очищен');
  clearTimeout(conversionDebounceTimer);
  inputText.value = '';
  outputArea.innerHTML = '';
  outputArea.classList.add('hidden');
  copyBtns.classList.add('hidden');
  inputText.focus();
});

// ── Copy buttons ───────────────────────────────────────────────────────────

function flashBtn(btn, original) {
  btn.textContent = 'Copied ✓';
  btn.classList.add('copied');
  setTimeout(() => { btn.textContent = original; btn.classList.remove('copied'); }, 1200);
}

copyPinyinBtn.addEventListener('click', () => {
  const text = inputText.value.trim();
  const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
  ampTrack('Расш_результат_скопирован', { вид: 'пиньинь', кол_во_иероглифов: count });
  const py = pinyin(text, { toneType: 'symbol', separator: ' ' });
  navigator.clipboard.writeText(py);
  flashBtn(copyPinyinBtn, 'Copy Pīnyīn');
});

copyCnBtn.addEventListener('click', () => {
  const text = inputText.value.trim();
  const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
  ampTrack('Расш_результат_скопирован', { вид: 'иероглифы', кол_во_иероглифов: count });
  navigator.clipboard.writeText(text);
  flashBtn(copyCnBtn, 'Copy 汉字');
});

copyBothBtn.addEventListener('click', () => {
  const text = inputText.value.trim();
  const count = Array.from(text).filter(c => CHINESE_RE.test(c)).length;
  ampTrack('Расш_результат_скопирован', { вид: 'оба', кол_во_иероглифов: count });
  const py = pinyin(text, { toneType: 'symbol', separator: ' ' });
  navigator.clipboard.writeText(`${text}\n${py}`);
  flashBtn(copyBothBtn, 'Copy Both');
});

// ── Format selector ────────────────────────────────────────────────────────

formatSelector.addEventListener('click', e => {
  const btn = e.target.closest('.format-btn');
  if (!btn) return;
  currentFormat = btn.dataset.format;
  document.querySelectorAll('.format-btn').forEach(b =>
    b.classList.toggle('active', b === btn)
  );
  chrome.storage.sync.set({ pinyinFormat: currentFormat });
  ampTrack('Расш_настройка_формат_изменена', { значение: currentFormat });
  ampIdentify({ любимый_формат: currentFormat });
  updatePreview();
  sendToTab({ type: 'SET_FORMAT', format: currentFormat });
});

// ── Tab messaging ──────────────────────────────────────────────────────────

function sendToTab(message) {
  return new Promise(resolve => {
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      if (!tabs[0]) return resolve(null);
      chrome.tabs.sendMessage(tabs[0].id, message, resp => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(resp);
      });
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
  pageBanner.className = `page-banner ${type}`;
  bannerIcon.textContent = type === 'warn' ? '!' : 'i';
  bannerTitle.textContent = title;
  bannerDesc.textContent = desc;
  bannerRefresh.classList.toggle('hidden', !withRefresh);
  annotateBtn.style.cssText      = 'opacity:0.4;pointer-events:none';
  videoAnnotateBtn.style.cssText = 'opacity:0.4;pointer-events:none';
  ampTrack('Расш_баннер_показан', { тип: type, заголовок: title });
}

function hideBanner() {
  pageBanner.classList.add('hidden');
  annotateBtn.style.cssText      = '';
  videoAnnotateBtn.style.cssText = '';
}

bannerRefresh.addEventListener('click', () => {
  ampTrack('Расш_обновить_страницу');
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    if (tabs[0]) chrome.tabs.reload(tabs[0].id);
  });
});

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
      ampTrack('Расш_пользователь_активирован', {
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
  const tab = tabs && tabs[0];
  if (!tab) return;

  if (isRestrictedUrl(tab.url)) {
    showBanner('warn',
      'Not available on this page',
      'Extensions cannot run on browser internal pages or the Chrome Web Store.',
      false);
    return;
  }

  const resp = await sendToTab({ type: 'GET_STATE' });

  if (!resp) {
    showBanner('info',
      'Page refresh required',
      'This tab was opened before the extension was activated. Refresh to enable pinyin.',
      true);
    return;
  }

  hideBanner();
  setAnnotated(resp.annotated);
  setVideoAnnotated(resp.videoAnnotated);
}

function setAnnotated(on) {
  if (on) {
    annotateBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
        <polyline points="2,8 6,12 13,4" stroke="currentColor" stroke-width="1.8"
          fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      </svg> Page Annotated`;
    annotateBtn.classList.add('active');
    pageStatus.classList.remove('hidden');
  } else {
    annotateBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
        <rect x="1" y="2" width="13" height="11" rx="2" stroke="currentColor" stroke-width="1.4" fill="none"/>
        <line x1="3.5" y1="5.5" x2="11.5" y2="5.5" stroke="currentColor" stroke-width="1.3"/>
        <line x1="3.5" y1="8"   x2="9.5"  y2="8"   stroke="currentColor" stroke-width="1.3"/>
        <line x1="3.5" y1="10.5" x2="7"  y2="10.5" stroke="currentColor" stroke-width="1.3"/>
      </svg> Annotate Page`;
    annotateBtn.classList.remove('active');
    pageStatus.classList.add('hidden');
  }
}

annotateBtn.addEventListener('click', async () => {
  const resp = await sendToTab({ type: 'GET_STATE' });
  if (resp && resp.annotated) {
    await sendToTab({ type: 'REMOVE_ANNOTATIONS' });
    setAnnotated(false);
    ampTrack('Расш_аннотации_удалены');
  } else {
    const t0 = Date.now();
    ampTrack('Расш_аннотация_запрошена', { формат: currentFormat });
    const result = await sendToTab({ type: 'ANNOTATE_PAGE', format: currentFormat });
    if (result) {
      setAnnotated(true);
      ampTrack('Расш_аннотация_получена', {
        время_мс:          Date.now() - t0,
        кол_во_иероглифов: result.count  || 0,
        домен:             result.domain || '',
        формат:            currentFormat,
        источник:          'ручная',
      });
      _onAnnotationSuccess(result.count || 0, result.domain || '');
    } else {
      ampTrack('Расш_аннотация_ошибка', { тип: 'нет_ответа_от_страницы' });
    }
  }
});

removeBtn.addEventListener('click', async () => {
  await sendToTab({ type: 'REMOVE_ANNOTATIONS' });
  setAnnotated(false);
});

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
  if (on) {
    videoAnnotateBtn.innerHTML = `${CHECK_ICON} Video Annotated`;
    videoAnnotateBtn.classList.add('active');
    videoStatus.classList.remove('hidden');
  } else {
    videoAnnotateBtn.innerHTML = `${VIDEO_ICON} Annotate Video Subtitles`;
    videoAnnotateBtn.classList.remove('active');
    videoStatus.classList.add('hidden');
  }
}

videoAnnotateBtn.addEventListener('click', async () => {
  const resp = await sendToTab({ type: 'GET_STATE' });
  if (resp && resp.videoAnnotated) {
    await sendToTab({ type: 'REMOVE_VIDEO_ANNOTATIONS' });
    setVideoAnnotated(false);
    ampTrack('Расш_аннотация_видео_удалена');
  } else {
    const t0 = Date.now();
    ampTrack('Расш_аннотация_видео_запрошена', { формат: currentFormat });
    const result = await sendToTab({ type: 'ANNOTATE_VIDEO_SUBTITLES', format: currentFormat });
    if (result) {
      setVideoAnnotated(true);
      ampTrack('Расш_аннотация_видео_получена', {
        время_мс: Date.now() - t0,
        формат:   currentFormat,
      });
    } else {
      ampTrack('Расш_аннотация_ошибка', { тип: 'нет_ответа_видео' });
    }
  }
});

removeVideoBtn.addEventListener('click', async () => {
  await sendToTab({ type: 'REMOVE_VIDEO_ANNOTATIONS' });
  setVideoAnnotated(false);
});

// ── Settings panel ─────────────────────────────────────────────────────────

settingsBtn.addEventListener('click', () => {
  const open = settingsPanel.classList.toggle('hidden');
  settingsBtn.classList.toggle('active', !open);
});

// ── Color picker ───────────────────────────────────────────────────────────

function applyColorSelection(color, label) {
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

colorTrigger.addEventListener('click', e => {
  e.stopPropagation();
  colorDropdown.classList.toggle('hidden');
});

colorDropdown.addEventListener('click', e => {
  const opt = e.target.closest('.color-opt');
  if (!opt) return;
  colorDropdown.classList.add('hidden');
  ampTrack('Расш_настройка_цвет_изменена', { значение: opt.dataset.color });
  applyColorSelection(opt.dataset.color, opt.dataset.label);
});

document.addEventListener('click', () => colorDropdown.classList.add('hidden'));

// ── Auto-annotate ──────────────────────────────────────────────────────────

autoToggle.addEventListener('change', async () => {
  const value = autoToggle.checked;
  chrome.storage.sync.set({ autoAnnotate: value });
  ampTrack('Расш_настройка_авто_аннотация_изменена', { значение: value });
  ampIdentify({ авто_аннотация_включена: value });
  if (value) {
    await sendToTab({ type: 'ANNOTATE_PAGE', format: currentFormat });
    setAnnotated(true);
  }
});

// ── Star rating ────────────────────────────────────────────────────────────

const FORM_URL    = 'https://forms.gle/9WpsTgVc8vbn2Yrs7';
const starsWidget = document.getElementById('starsWidget');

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
    ampTrack('Расш_рейтинг_оставлен', { оценка: +star.dataset.n });
    chrome.tabs.create({ url: FORM_URL });
  }
});

// ── Init ───────────────────────────────────────────────────────────────────

chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate', 'pinyinColor'], data => {
  if (data.pinyinFormat) {
    currentFormat = data.pinyinFormat;
    document.querySelectorAll('.format-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.format === currentFormat)
    );
  }
  const savedColor = data.pinyinColor || 'auto';
  const opt = document.querySelector(`.color-opt[data-color="${savedColor}"]`);
  if (opt) applyColorSelection(savedColor, opt.dataset.label);
  if (data.autoAnnotate) autoToggle.checked = true;
});

syncAnnotationState();

// Расш_иконка_нажата — иконка расширения нажата (popup = icon click)
chrome.storage.local.get('ctp_popup_opened', data => {
  chrome.storage.sync.get(['pinyinFormat', 'autoAnnotate'], settings => {
    const первый_раз = !data.ctp_popup_opened;
    ampTrack('Расш_иконка_нажата', {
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
    ampTrack('Расш_контекстное_меню_нажато', {
      длина_текста: data.pendingText.length,
      есть_контент: data.pendingText.length > 0,
    });
    inputText.value = data.pendingText;
    chrome.storage.local.remove('pendingText');
    updatePreview();
    inputText.focus();
  }
});
