/* The selection icon: a small 拼 button that appears next to selected Chinese text and opens the
   toolbar popup with that text. The popup is the only window this extension has — besides pinyin
   annotations, this button is all it puts on a page. */
(() => {
  if (window.top !== window) return;

  // Chrome does not replace a content script that is already running when the extension is reloaded
  // or updated: an old copy stays in every open tab, cut off from the extension ("Extension context
  // invalidated") but with its interface still on the page — including the in-page panel that older
  // versions had. Whatever an older copy left behind is removed here and this copy takes over, so a
  // page never shows two of anything (and never an old panel).
  document.getElementById('ctp-panel-root')?.remove();
  const previous = document.getElementById('ctp-v2-root');
  if (previous) { previous.dispatchEvent(new Event('ctp-replaced')); previous.remove(); }

  const CHINESE = /[\u3400-\u9fff\uf900-\ufaff]/u;
  const SIZE = 29;
  const stop = new AbortController();
  const root = document.createElement('div');
  root.id = 'ctp-v2-root';
  const style = document.createElement('style');
  style.textContent = '#ctp-v2-root{all:initial}#ctp-v2-root *{box-sizing:border-box}.ctp2-hidden{display:none!important}' +
    `.ctp2-select{position:fixed;z-index:2147483641;width:${SIZE}px;height:${SIZE}px;padding:0;border:1px solid #8eb0ff;border-radius:8px;background:#2458d6;color:#fff;box-shadow:0 4px 13px rgba(36,88,214,.3);font:750 15px "PingFang SC",sans-serif;cursor:pointer}` +
    '.ctp2-hint{position:fixed;z-index:2147483641;max-width:230px;padding:8px 10px;border-radius:8px;background:#172033;color:#fff;font:12px/1.35 Inter,system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.25)}';
  const button = document.createElement('button');
  button.className = 'ctp2-select ctp2-hidden';
  button.textContent = '拼';
  button.setAttribute('aria-label', 'Open Chinese to Pinyin');
  const hint = document.createElement('div');
  hint.className = 'ctp2-hint ctp2-hidden';
  hint.setAttribute('role', 'status');
  root.append(style, button, hint);

  // The words on the page are in the language of the person: asked of the extension (background.js), English until they arrive.
  const WORDS_KEYS = ['Open Chinese to Pinyin', 'Click the extension icon in the toolbar to see the pinyin.'];
  let words = {};
  const S = key => words[key] || key;
  function refreshWords() {
    try { chrome.runtime.sendMessage({ type: 'I18N', keys: WORDS_KEYS }, r => { void chrome.runtime.lastError; if (r && r.strings) { words = r.strings; button.setAttribute('aria-label', S('Open Chinese to Pinyin')); } }); } catch (e) { /* English */ }
  }
  let selected = '', enabled = true, hintTimer = null, stopped = false;
  const alive = () => { try { return !!chrome.runtime?.id; } catch (e) { return false; } };
  const hide = () => button.classList.add('ctp2-hidden');
  const metric = (event, props = {}) => { try { chrome.runtime.sendMessage({ type: 'AMP_TRACK', event, props: { ...props, surface: 'selection_icon' } }, () => void chrome.runtime.lastError); } catch (e) { /* analytics never matters here */ } };
  const onSettings = (changes, area) => {
    if (area !== 'sync') return;
    if (changes.uiLang) refreshWords();
    if (changes.selectionIcon) {
      enabled = changes.selectionIcon.newValue !== false;
      if (!enabled) hide();
    }
  };
  // A copy that lost its extension (reload/update) removes itself instead of throwing on the page.
  function teardown() {
    stopped = true;
    stop.abort();
    clearTimeout(hintTimer);
    try { chrome.storage.onChanged.removeListener(onSettings); } catch (e) { /* already cut off */ }
    root.remove();
  }
  root.addEventListener('ctp-replaced', teardown);
  const guard = handler => (...args) => {
    if (stopped || !alive()) { teardown(); return undefined; }
    try { return handler(...args); } catch (e) { if (!alive()) teardown(); return undefined; }
  };

  function selectedTextWithoutRuby() {
    const selection = getSelection();
    if (!selection || !selection.rangeCount) return '';
    try {
      const fragment = selection.getRangeAt(0).cloneContents();
      fragment.querySelectorAll?.('rt').forEach(node => node.remove());
      return (fragment.textContent || '').trim();
    } catch (e) { return selection.toString().trim(); }
  }

  function showHint(message) {
    hint.textContent = message;
    hint.style.left = button.style.left;
    hint.style.top = `${Math.min(innerHeight - 60, parseFloat(button.style.top) + SIZE + 6)}px`;
    hint.classList.remove('ctp2-hidden');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => hint.classList.add('ctp2-hidden'), 5000);
  }

  // Whenever the user has just selected Chinese text, show the icon beside the selection.
  document.addEventListener('mouseup', guard(event => {
    if (!enabled || root.contains(event.target)) return;
    setTimeout(guard(() => {
      selected = selectedTextWithoutRuby();
      if (!selected || !CHINESE.test(selected)) { hide(); return; }
      const rect = getSelection().getRangeAt(0).getBoundingClientRect();
      button.style.left = `${Math.min(innerWidth - SIZE - 6, Math.max(4, rect.right + 5))}px`;
      button.style.top = `${Math.min(innerHeight - SIZE - 6, Math.max(4, rect.bottom + 5))}px`;
      button.classList.remove('ctp2-hidden');
      hint.classList.add('ctp2-hidden');
      metric('selection_icon_shown', { length: selected.length });
    }), 0);
  }), { capture: true, signal: stop.signal });
  document.addEventListener('mousedown', event => { if (!root.contains(event.target)) hide(); }, { capture: true, signal: stop.signal });

  // The icon asks the background to open the toolbar popup with the selected text. If Chrome
  // refuses (its window is not focused, another popup is open…) the text waits in the popup and
  // the toolbar icon is flagged — there is no second window to fall back to, only this hint.
  button.addEventListener('click', guard(() => {
    hide();
    metric('selection_popup_requested', { length: selected.length });
    chrome.runtime.sendMessage({ type: 'OPEN_POPUP', text: selected }, response => {
      void chrome.runtime.lastError;
      if (!response || !response.opened) showHint(S('Click the extension icon in the toolbar to see the pinyin.'));
    });
  }), { signal: stop.signal });

  try {
    chrome.storage.sync.get(['selectionIcon'], data => {
      void chrome.runtime.lastError;
      enabled = !data || data.selectionIcon !== false;
    });
    chrome.storage.onChanged.addListener(onSettings);
    refreshWords();
  } catch (e) { return; }
  document.documentElement.append(root);
})();
