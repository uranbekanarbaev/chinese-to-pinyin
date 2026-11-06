(function () {
  'use strict';
  if (document.getElementById('ctp-panel-root')) return; // prevent double injection

  const CHINESE_RE = /[一-鿿㐀-䶿豈-﫿]/;

  // ── Saved state ──────────────────────────────────────────────────────────
  let panelVisible = true;
  let showText = true;
  let showPinyin = true;
  let showTranslation = false;
  let translateAbort = null;

  // Icons (stroke SVGs)
  const EYE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a19.7 19.7 0 0 1 4.22-5.94M9.9 4.24A9.9 9.9 0 0 1 12 4c7 0 11 8 11 8a19.7 19.7 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
  const CLOSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  // ── CSS ──────────────────────────────────────────────────────────────────
  const STYLE = `
    #ctp-panel-root {
      position: fixed;
      z-index: 2147483640;
      right: 16px;
      bottom: 16px;
      width: 280px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
      line-height: 1.5;
      user-select: none;
    }
    #ctp-panel-root * { box-sizing: border-box; margin: 0; padding: 0; }

    /* Launcher pill (shown when panel is closed) */
    #ctp-launcher {
      width: 36px; height: 36px;
      background: #1d4ed8;
      color: #fff;
      border: none;
      border-radius: 50%;
      cursor: pointer;
      font-size: 16px;
      font-weight: bold;
      display: none;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 8px rgba(0,0,0,.3);
      float: right;
    }
    #ctp-launcher.visible { display: flex; }

    /* Main panel */
    #ctp-panel {
      background: #18181b;
      color: #f4f4f5;
      border-radius: 12px;
      box-shadow: 0 8px 32px rgba(0,0,0,.45);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    #ctp-panel.hidden { display: none; }

    /* Header / drag grip */
    #ctp-header {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 10px 8px 12px;
      cursor: grab;
      background: #27272a;
      border-bottom: 1px solid #3f3f46;
    }
    #ctp-header:active { cursor: grabbing; }
    #ctp-logo {
      font-size: 18px; font-weight: 700; color: #60a5fa;
      line-height: 1; flex-shrink: 0;
    }
    #ctp-title {
      flex: 1; font-size: 12px; font-weight: 600;
      letter-spacing: .3px; color: #a1a1aa;
    }
    #ctp-close {
      background: none; border: none; cursor: pointer;
      color: #71717a; padding: 2px; border-radius: 4px;
      display: flex; align-items: center; justify-content: center;
    }
    #ctp-close:hover { color: #f4f4f5; background: #3f3f46; }

    /* Fields */
    .ctp-field {
      border-bottom: 1px solid #3f3f46;
      padding: 0;
    }
    .ctp-field:last-child { border-bottom: none; }
    .ctp-field-bar {
      display: flex; align-items: center;
      padding: 5px 10px 5px 12px;
    }
    .ctp-field-label {
      flex: 1; font-size: 10px; font-weight: 700;
      letter-spacing: .8px; text-transform: uppercase;
      color: #71717a;
    }
    .ctp-eye-btn {
      background: none; border: none; cursor: pointer;
      color: #52525b; padding: 2px; border-radius: 3px;
      display: flex; align-items: center;
    }
    .ctp-eye-btn:hover { color: #a1a1aa; }
    .ctp-eye-btn.active { color: #60a5fa; }
    .ctp-field-body {
      padding: 0 12px 8px;
      color: #f4f4f5;
      word-break: break-word;
    }
    .ctp-field-body[hidden] { display: none; }
    .ctp-field-body.empty { color: #52525b; font-style: italic; font-size: 12px; }

    /* Text field */
    #ctp-text-body { font-size: 16px; line-height: 1.6; }
    /* Pinyin field */
    #ctp-pinyin-body { font-size: 13px; color: #93c5fd; letter-spacing: .5px; }
    /* Translation field */
    #ctp-translation-body { font-size: 12px; color: #d4d4d8; font-style: italic; }

    /* Controls section */
    #ctp-controls {
      background: #27272a;
      border-top: 1px solid #3f3f46;
      padding: 8px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    #ctp-annotate-btn {
      background: #1d4ed8; color: #fff;
      border: none; border-radius: 6px;
      padding: 6px 10px; cursor: pointer;
      font-size: 12px; font-weight: 600;
      width: 100%; text-align: left;
      display: flex; align-items: center; gap: 6px;
    }
    #ctp-annotate-btn:hover { background: #1e40af; }
    #ctp-annotate-btn.active { background: #166534; }
    #ctp-auto-row {
      display: flex; align-items: center; gap: 6px;
    }
    #ctp-auto-label { flex: 1; font-size: 11px; color: #a1a1aa; }
    .ctp-toggle { position: relative; display: inline-block; width: 28px; height: 16px; }
    .ctp-toggle input { opacity: 0; width: 0; height: 0; }
    .ctp-toggle-slider {
      position: absolute; inset: 0; background: #3f3f46;
      border-radius: 8px; cursor: pointer; transition: background .2s;
    }
    .ctp-toggle-slider::before {
      content: ''; position: absolute;
      width: 12px; height: 12px;
      left: 2px; top: 2px;
      background: #fff; border-radius: 50%;
      transition: transform .2s;
    }
    .ctp-toggle input:checked + .ctp-toggle-slider { background: #1d4ed8; }
    .ctp-toggle input:checked + .ctp-toggle-slider::before { transform: translateX(12px); }
  `;

  // ── Build DOM ─────────────────────────────────────────────────────────────

  function buildPanel() {
    const styleEl = document.createElement('style');
    styleEl.textContent = STYLE;
    document.head.appendChild(styleEl);

    const root = document.createElement('div');
    root.id = 'ctp-panel-root';
    root.innerHTML = `
      <button id="ctp-launcher" title="Open Chinese to Pinyin panel">拼</button>
      <div id="ctp-panel">
        <div id="ctp-header">
          <span id="ctp-logo">拼</span>
          <span id="ctp-title">Chinese to Pinyin</span>
          <button id="ctp-close" title="Hide">${CLOSE}</button>
        </div>
        <div id="ctp-reading">
          <div class="ctp-field">
            <div class="ctp-field-bar">
              <span class="ctp-field-label">Text</span>
              <button class="ctp-eye-btn active" id="ctp-eye-text" title="Toggle Chinese text">${EYE}</button>
            </div>
            <div class="ctp-field-body" id="ctp-text-body">
              <span class="empty">Select Chinese text on the page…</span>
            </div>
          </div>
          <div class="ctp-field">
            <div class="ctp-field-bar">
              <span class="ctp-field-label">Pinyin</span>
              <button class="ctp-eye-btn active" id="ctp-eye-pinyin" title="Toggle pinyin">${EYE}</button>
            </div>
            <div class="ctp-field-body" id="ctp-pinyin-body"></div>
          </div>
          <div class="ctp-field">
            <div class="ctp-field-bar">
              <span class="ctp-field-label">Translation</span>
              <button class="ctp-eye-btn" id="ctp-eye-translation" title="Show translation">${EYE_OFF}</button>
            </div>
            <div class="ctp-field-body" id="ctp-translation-body" hidden></div>
          </div>
        </div>
        <div id="ctp-controls">
          <button id="ctp-annotate-btn">
            <svg width="13" height="13" viewBox="0 0 15 15" fill="none">
              <rect x="1" y="2" width="13" height="11" rx="2" stroke="currentColor" stroke-width="1.4" fill="none"/>
              <line x1="3.5" y1="5.5" x2="11.5" y2="5.5" stroke="currentColor" stroke-width="1.3"/>
              <line x1="3.5" y1="8" x2="9.5" y2="8" stroke="currentColor" stroke-width="1.3"/>
            </svg>
            Annotate Page
          </button>
          <div id="ctp-auto-row">
            <span id="ctp-auto-label">Auto-annotate all pages</span>
            <label class="ctp-toggle">
              <input type="checkbox" id="ctp-auto-toggle">
              <span class="ctp-toggle-slider"></span>
            </label>
          </div>
        </div>
      </div>
    `;
    document.documentElement.appendChild(root);
    return root;
  }

  // ── Drag ─────────────────────────────────────────────────────────────────
  // Pointer Events pattern — same as TTS sibling extension

  function initDrag(handle, root) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button,input,select,a')) return;
      const startX = e.clientX, startY = e.clientY;
      const rect = root.getBoundingClientRect();
      const startLeft = rect.left, startTop = rect.top;
      handle.setPointerCapture(e.pointerId);

      function onMove(ev) {
        const maxX = Math.max(0, window.innerWidth - root.offsetWidth);
        const maxY = Math.max(0, window.innerHeight - root.offsetHeight);
        root.style.left = Math.min(Math.max(0, startLeft + ev.clientX - startX), maxX) + 'px';
        root.style.top  = Math.min(Math.max(0, startTop  + ev.clientY - startY), maxY) + 'px';
        root.style.right = 'auto';
        root.style.bottom = 'auto';
      }
      function onUp() {
        handle.releasePointerCapture(e.pointerId);
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        const r = root.getBoundingClientRect();
        try { chrome.storage.local.set({ ctpPanelPos: { x: r.left, y: r.top } }); } catch (_) {}
      }
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
    });
  }

  // ── Selection → panel update ──────────────────────────────────────────────

  let currentChinese = '';

  function computePinyin(text) {
    if (!window.PinyinPro) return '';
    try {
      return Array.from(text).map(ch =>
        CHINESE_RE.test(ch) ? window.PinyinPro.pinyin(ch, { toneType: 'symbol' }) : ch
      ).join(' ');
    } catch (_) { return ''; }
  }

  async function updateTranslation(text, bodyEl) {
    if (translateAbort) { translateAbort.abort(); translateAbort = null; }
    if (!showTranslation || !text) { bodyEl.hidden = true; return; }
    translateAbort = new AbortController();
    const signal = translateAbort.signal;
    bodyEl.hidden = false;
    bodyEl.textContent = 'Translating…';
    bodyEl.classList.remove('empty');

    try {
      // 1. Local dict for short text
      const chinese = Array.from(text).filter(c => CHINESE_RE.test(c)).join('');
      if (chinese.length <= 8 && window.CDICT && window.segmentChinese) {
        const parts = window.segmentChinese(chinese).map(s => window.CDICT[s]).filter(Boolean);
        if (parts.length) { if (!signal.aborted) { bodyEl.textContent = parts.join(' · '); } return; }
      }

      // 2. Chrome AI Translator (defined in content.js as ensureTranslator)
      if (typeof ensureTranslator === 'function') { // eslint-disable-line no-undef
        const t = await ensureTranslator((pct) => { // eslint-disable-line no-undef
          if (!signal.aborted) bodyEl.textContent = pct != null
            ? `Downloading model… ${pct}%` : 'Downloading model…';
        });
        if (t && !signal.aborted) {
          const out = await Promise.race([
            t.translate(text),
            new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 8000)),
          ]);
          if (!signal.aborted) { bodyEl.textContent = out; return; }
        }
      }

      // 3. MyMemory fallback
      if (!signal.aborted) {
        const resp = await fetch(
          `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 500))}&langpair=zh|en`,
          { signal }
        );
        const data = await resp.json();
        if (!signal.aborted && data && data.responseStatus === 200) {
          bodyEl.textContent = data.responseData.translatedText;
        }
      }
    } catch (err) {
      if (!signal || !signal.aborted) {
        bodyEl.textContent = 'Translation unavailable';
        bodyEl.classList.add('empty');
      }
    }
  }

  function updatePanel(text) {
    currentChinese = text;
    const textEl = document.getElementById('ctp-text-body');
    const pinyinEl = document.getElementById('ctp-pinyin-body');
    const translEl = document.getElementById('ctp-translation-body');
    if (!textEl) return;

    if (!text || !CHINESE_RE.test(text)) {
      textEl.innerHTML = '<span class="empty">Select Chinese text on the page…</span>';
      pinyinEl.textContent = '';
      if (translEl) { translEl.hidden = true; translEl.textContent = ''; }
      return;
    }

    textEl.textContent = text;
    textEl.classList.remove('empty');
    pinyinEl.textContent = computePinyin(text);

    if (translEl) updateTranslation(text, translEl);
  }

  // ── Show / hide helpers ───────────────────────────────────────────────────

  function applyPanelVisibility(panelEl, launcherEl) {
    panelEl.classList.toggle('hidden', !panelVisible);
    launcherEl.classList.toggle('visible', !panelVisible);
    try { chrome.storage.local.set({ ctpPanelVisible: panelVisible }); } catch (_) {}
  }

  function applyFieldVis() {
    const textBody  = document.getElementById('ctp-text-body');
    const pinyinBody = document.getElementById('ctp-pinyin-body');
    const translBody = document.getElementById('ctp-translation-body');
    const eyeText   = document.getElementById('ctp-eye-text');
    const eyePinyin = document.getElementById('ctp-eye-pinyin');
    const eyeTransl = document.getElementById('ctp-eye-translation');

    if (textBody) {
      textBody.hidden = !showText;
      if (eyeText) { eyeText.classList.toggle('active', showText); eyeText.innerHTML = showText ? EYE : EYE_OFF; }
    }
    if (pinyinBody) {
      pinyinBody.hidden = !showPinyin;
      if (eyePinyin) { eyePinyin.classList.toggle('active', showPinyin); eyePinyin.innerHTML = showPinyin ? EYE : EYE_OFF; }
    }
    if (translBody) {
      translBody.hidden = !showTranslation;
      if (eyeTransl) { eyeTransl.classList.toggle('active', showTranslation); eyeTransl.innerHTML = showTranslation ? EYE : EYE_OFF; }
      if (showTranslation && currentChinese) updateTranslation(currentChinese, translBody);
    }
  }

  // ── Wire up controls ──────────────────────────────────────────────────────

  function wireControls(root) {
    const panelEl  = document.getElementById('ctp-panel');
    const launcher = document.getElementById('ctp-launcher');

    // Close
    document.getElementById('ctp-close').addEventListener('click', () => {
      panelVisible = false;
      applyPanelVisibility(panelEl, launcher);
    });

    // Launcher pill
    launcher.addEventListener('click', () => {
      panelVisible = true;
      applyPanelVisibility(panelEl, launcher);
    });

    // Eye toggles
    document.getElementById('ctp-eye-text').addEventListener('click', () => {
      showText = !showText; applyFieldVis();
    });
    document.getElementById('ctp-eye-pinyin').addEventListener('click', () => {
      showPinyin = !showPinyin; applyFieldVis();
    });
    document.getElementById('ctp-eye-translation').addEventListener('click', () => {
      showTranslation = !showTranslation; applyFieldVis();
    });

    // Annotate Page button
    const annotateBtn = document.getElementById('ctp-annotate-btn');
    annotateBtn.addEventListener('click', () => {
      try {
        chrome.runtime.sendMessage({ type: 'PANEL_ANNOTATE' }, () => { void chrome.runtime.lastError; });
      } catch (_) {}
      // Direct call if annotatePage is available (same-document, content.js loaded first)
      if (typeof annotatePage === 'function') { // eslint-disable-line no-undef
        annotatePage(); // eslint-disable-line no-undef
        annotateBtn.textContent = 'Page annotated ✓';
        annotateBtn.classList.add('active');
        setTimeout(() => {
          annotateBtn.textContent = 'Annotate Page';
          annotateBtn.classList.remove('active');
        }, 2000);
      }
    });

    // Auto-annotate toggle
    const autoToggle = document.getElementById('ctp-auto-toggle');
    try {
      chrome.storage.sync.get(['autoAnnotate'], (data) => {
        autoToggle.checked = !!(data && data.autoAnnotate);
      });
    } catch (_) {}
    autoToggle.addEventListener('change', () => {
      try { chrome.storage.sync.set({ autoAnnotate: autoToggle.checked }); } catch (_) {}
    });

    // Selection listener
    document.addEventListener('mouseup', (e) => {
      if (root.contains(e.target)) return;
      const sel = window.getSelection();
      const text = sel && sel.toString() && sel.toString().trim();
      if (text && CHINESE_RE.test(text)) updatePanel(text);
    });
  }

  // ── Init ──────────────────────────────────────────────────────────────────

  function init() {
    if (!document.body && !document.documentElement) return;

    const root     = buildPanel();
    const panelEl  = document.getElementById('ctp-panel');
    const launcher = document.getElementById('ctp-launcher');
    const header   = document.getElementById('ctp-header');

    initDrag(header, root);
    wireControls(root);

    // Restore position + visibility from storage
    try {
      chrome.storage.local.get(['ctpPanelPos', 'ctpPanelVisible'], (data) => {
        if (data && data.ctpPanelPos) {
          root.style.left   = `${data.ctpPanelPos.x}px`;
          root.style.top    = `${data.ctpPanelPos.y}px`;
          root.style.right  = 'auto';
          root.style.bottom = 'auto';
        }
        if (data && data.ctpPanelVisible === false) {
          panelVisible = false;
          applyPanelVisibility(panelEl, launcher);
        }
      });
    } catch (_) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
