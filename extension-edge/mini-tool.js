/* The mini tool: a small bar on the page for people who find the big panel too much. It is turned on with the "collapse"
   button of the panel (chrome.storage.local.miniTool) and can be dragged anywhere; its place is remembered.
     拼  pinyin over the Chinese of the page, on / off
     EN  English under each sentence, on / off (the browser's translator or our server; nothing is downloaded)
     🔊  reads aloud sentence by sentence (the selection, or the page from the first Chinese on the screen), the sentence being
         read is marked yellow; the same button (⏹) or Esc stops it
     ⤢   opens the full panel with the selected text
     –   folds the bar into one small round button; ×  hides the mini tool (the panel turns it on again)
   It lives in a closed shadow root, so the page's styles cannot touch it and it cannot touch the page. */
(() => {
  if (window.top !== window || window.__ctpMiniTool) return;
  window.__ctpMiniTool = true;
  const area = chrome.storage.local;
  const CHINESE = /[㐀-鿿豈-﫿]/;
  const metric = (action, props = {}) => { try { chrome.runtime.sendMessage({ type: 'AMP_TRACK', event: 'mini_tool_action', props: { action, ...props, surface: 'mini_tool' } }, () => void chrome.runtime.lastError); } catch (_) { /* analytics never matters */ } };
  const page = () => window.__ctpPage;
  const say = key => { try { return chrome.i18n.getMessage(key) || ''; } catch (_) { return ''; } };
  const T = { pinyin: say('miniPinyin') || 'Pinyin on the page', english: say('miniEnglish') || 'English under each sentence', listen: say('miniListen') || 'Read aloud: the selection, or the page from here (Esc stops)', stop: say('miniStop') || 'Stop reading', panel: say('miniPanel') || 'Open the full panel', fold: say('miniFold') || 'Make it smaller', open: say('miniOpen') || 'Pinyin tools', close: say('miniClose') || 'Hide the mini tool (turn it on again from the panel)', move: say('miniMove') || 'Drag to move' };

  let host = null, root = null, bar = null, watcher = null, state = { on: false, folded: false, x: null, y: null };

  const css = `
    :host{all:initial}
    .bar{position:fixed;z-index:2147483646;display:flex;align-items:center;gap:2px;padding:4px;border-radius:14px;background:#fff;
      box-shadow:0 6px 24px rgba(15,23,42,.18),0 0 0 1px rgba(36,88,214,.18);font:600 13px/1 Inter,system-ui,sans-serif;color:#1f2937;user-select:none}
    .grip{width:10px;align-self:stretch;cursor:grab;border-radius:8px;background:radial-gradient(#9aa7c4 1.2px,transparent 1.3px) 0 0/5px 5px;opacity:.7;margin-right:2px}
    .grip:active{cursor:grabbing}
    button{all:unset;box-sizing:border-box;min-width:32px;height:32px;padding:0 8px;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;color:#1f2937}
    button:hover{background:#eef3ff}
    button:focus-visible{outline:2px solid #2458d6;outline-offset:1px}
    button.on{background:#2458d6;color:#fff}
    .zh{font:600 16px "PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif}
    .sep{width:1px;height:20px;background:#e5e7eb;margin:0 2px}
    .x{color:#6b7280;min-width:26px;padding:0 4px}
    .dot{width:40px;height:40px;padding:0;border-radius:50%;background:#2458d6;color:#fff;box-shadow:0 6px 18px rgba(36,88,214,.35)}
    .dot:hover{background:#1d4ab8}
    .busy{opacity:.55;pointer-events:none}
    @media (prefers-color-scheme:dark){.bar{background:#1f2937;color:#e5e7eb;box-shadow:0 6px 24px rgba(0,0,0,.5),0 0 0 1px rgba(148,163,184,.25)}button{color:#e5e7eb}button:hover{background:#334155}.sep{background:#475569}}
  `;

  function button(label, title, onClick, cls = '') {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
    b.addEventListener('click', e => { e.stopPropagation(); onClick(b); });
    return b;
  }

  function place() {
    if (!bar) return;
    const w = bar.offsetWidth || 220, h = bar.offsetHeight || 40;
    const x = state.x === null ? innerWidth - w - 24 : state.x, y = state.y === null ? innerHeight - h - 96 : state.y;
    bar.style.left = Math.max(6, Math.min(innerWidth - w - 6, x)) + 'px';
    bar.style.top = Math.max(6, Math.min(innerHeight - h - 6, y)) + 'px';
  }

  function drag(handle) {
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const start = { x: e.clientX, y: e.clientY, left: bar.offsetLeft, top: bar.offsetTop };
      let moved = false;
      const move = ev => {
        const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
        if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        moved = true; state.x = start.left + dx; state.y = start.top + dy; place();
      };
      const up = () => {
        removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true);
        if (moved) { area.set({ miniToolPos: { x: state.x, y: state.y } }).catch(() => {}); handle.dataset.dragged = '1'; setTimeout(() => delete handle.dataset.dragged, 0); }
      };
      addEventListener('pointermove', move, true); addEventListener('pointerup', up, true);
    });
  }

  async function togglePinyin(b) {
    const p = page(); if (!p) return;
    b.classList.add('busy');
    try {
      if (p.annotated()) { await p.ask({ type: 'REMOVE_ANNOTATIONS' }); if (p.translating()) await p.ask({ type: 'SET_TRANSLATE_ENABLED', on: false }); metric('pinyin_off'); }
      else { const r = await p.ask({ type: 'ANNOTATE_PAGE' }); metric('pinyin_on', { count: (r && r.count) || 0 }); }
    } finally { b.classList.remove('busy'); refresh(); }
  }
  async function toggleEnglish(b) {
    const p = page(); if (!p) return;
    b.classList.add('busy');
    try {
      const on = !p.translating();
      await p.ask({ type: 'SET_TRANSLATE_ENABLED', on });
      if (on && !p.annotated()) await p.ask({ type: 'ANNOTATE_PAGE' });
      metric(on ? 'english_on' : 'english_off');
    } finally { b.classList.remove('busy'); refresh(); }
  }
  // ── reading aloud: sentence by sentence, the sentence being read is marked yellow on the page, ⏹ (or Esc) stops it at once ──
  // What is read: the selection, or else the Chinese of the page starting from the first one visible on the screen.
  const SKIP = 'script,style,noscript,textarea,input,rt,rp,ctp-mini-tool,[data-pinyin-ext="gloss-en"]';
  let reading = null;                                   // { stop() } while reading
  let listenBtn = null;
  function textNodes(scope) {
    const out = [], walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, { acceptNode: n => (CHINESE.test(n.textContent) && !n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    let node; while ((node = walker.nextNode())) out.push(node);
    return out;
  }
  // the Chinese text as sentences, each with the page ranges it covers (a sentence may run over several text nodes, e.g. ruby)
  function sentences() {
    const sel = getSelection(), picked = sel && !sel.isCollapsed && CHINESE.test(String(sel)) ? sel.getRangeAt(0) : null;
    let nodes = textNodes(picked ? picked.commonAncestorContainer.nodeType === 1 ? picked.commonAncestorContainer : picked.commonAncestorContainer.parentNode : document.body);
    if (picked) nodes = nodes.filter(n => picked.intersectsNode(n));
    else {                                              // start at the first Chinese that can be seen
      const first = nodes.findIndex(n => { const r = n.parentElement.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0; });
      if (first > 0) nodes = nodes.slice(first);
    }
    const out = []; let cur = null, lastBlock = null;
    const flush = () => { if (cur && CHINESE.test(cur.text)) out.push(cur); cur = null; };
    for (const node of nodes) {
      const block = node.parentElement.closest('p,div,li,h1,h2,h3,h4,h5,h6,td,dd,blockquote,section,article');
      if (block !== lastBlock) { if (cur) flush(); lastBlock = block; }   // a new paragraph is a new sentence
      const t = node.textContent;
      let from = picked && node === picked.startContainer ? picked.startOffset : 0;
      const to = picked && node === picked.endContainer ? picked.endOffset : t.length;
      for (let i = from; i < to; i++) {
        if (!cur) { if (/\s/.test(t[i])) { from = i + 1; continue; } cur = { text: '', parts: [] }; from = i; }
        cur.text += t[i];
        if (/[。！？!?；;\n]/.test(t[i]) || cur.text.length >= 120) { cur.parts.push([node, from, i + 1]); flush(); from = i + 1; }
      }
      if (cur && from < to) cur.parts.push([node, from, to]);
    }
    flush();
    return out.slice(0, 400);
  }
  // the yellow mark: the CSS Custom Highlight API (no change to the page's markup); a style for it is added once
  function mark(sentence) {
    try {
      if (!CSS.highlights) return;
      if (!document.getElementById('ctp-reading-style')) { const st = document.createElement('style'); st.id = 'ctp-reading-style'; st.textContent = '::highlight(ctp-reading){background-color:#fde047;color:inherit}'; (document.head || document.documentElement).appendChild(st); }
      if (!sentence) { CSS.highlights.delete('ctp-reading'); return; }
      const ranges = sentence.parts.filter(([n]) => n.isConnected).map(([n, a, b]) => { const r = document.createRange(); r.setStart(n, Math.min(a, n.length)); r.setEnd(n, Math.min(b, n.length)); return r; });
      CSS.highlights.set('ctp-reading', new Highlight(...ranges));
      const box = ranges[0] && ranges[0].getBoundingClientRect();
      if (box && (box.top < 60 || box.bottom > innerHeight - 60)) scrollBy({ top: box.top - innerHeight / 3, behavior: 'smooth' });
    } catch (_) { /* no highlight in this browser: the reading still works */ }
  }
  function setListening(on) {
    if (!listenBtn) return;
    listenBtn.textContent = on ? '⏹' : '🔊';
    listenBtn.classList.toggle('on', on);
    listenBtn.title = on ? T.stop : T.listen; listenBtn.setAttribute('aria-label', listenBtn.title);
  }
  function stopReading(why) {
    if (!reading) return;
    const r = reading; reading = null; r.stopped = true;
    try { speechSynthesis.cancel(); } catch (_) { /* none */ }
    mark(null); setListening(false);
    metric('listen_stopped', { reason: why, read: r.index, total: r.list.length });
  }
  function listen() {
    if (reading) { stopReading('button'); return; }
    if (typeof speechSynthesis === 'undefined') { metric('listen', { result: 'no_voice' }); return; }
    const list = sentences();
    if (!list.length) { metric('listen', { result: 'nothing' }); return; }
    const r = reading = { list, index: 0, stopped: false };
    setListening(true);
    metric('listen', { result: 'started', sentences: list.length, selected: !(getSelection() || {}).isCollapsed });
    speechSynthesis.cancel();
    const next = () => {
      if (r.stopped) return;
      if (r.index >= list.length) { reading = null; mark(null); setListening(false); metric('listen_finished', { total: list.length }); return; }
      const s = list[r.index];
      mark(s);
      const u = new SpeechSynthesisUtterance(s.text); u.lang = 'zh-CN';
      u.onend = () => { r.index++; next(); };
      u.onerror = e => { if (r.stopped || e.error === 'canceled' || e.error === 'interrupted') return; metric('listen', { result: 'error', reason: e.error }); r.index++; next(); };
      speechSynthesis.speak(u);
    };
    next();
  }
  addEventListener('keydown', e => { if (e.key === 'Escape' && reading) stopReading('escape'); }, true);
  addEventListener('pagehide', () => stopReading('page_left'));
  function openPanel() {
    const text = String(getSelection() || '').trim().slice(0, 5000);
    try { chrome.runtime.sendMessage({ type: 'OPEN_POPUP', text }, () => void chrome.runtime.lastError); } catch (_) { /* reloaded */ }
    metric('open_panel', { with_text: !!text });
  }

  let pinyinBtn = null, englishBtn = null;
  function refresh() {
    const p = page();
    if (pinyinBtn && p) pinyinBtn.classList.toggle('on', p.annotated());
    if (englishBtn && p) englishBtn.classList.toggle('on', p.translating());
    if (pinyinBtn) pinyinBtn.setAttribute('aria-pressed', String(pinyinBtn.classList.contains('on')));
    if (englishBtn) englishBtn.setAttribute('aria-pressed', String(englishBtn.classList.contains('on')));
  }

  function draw() {
    if (!state.on) { stopReading('closed'); if (host) { if (watcher) watcher.disconnect(); host.remove(); host = root = bar = watcher = null; } return; }
    if (!host) {
      host = document.createElement('ctp-mini-tool');
      root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style'); style.textContent = css; root.appendChild(style);
      (document.body || document.documentElement).appendChild(host);
      addEventListener('resize', place);
      // the panel changed the pinyin of the page: the buttons follow (watched only while the tool is shown)
      watcher = new MutationObserver(() => { clearTimeout(refresh.t); refresh.t = setTimeout(refresh, 400); });
      watcher.observe(document.body || document.documentElement, { childList: true, subtree: true });
    }
    if (bar) bar.remove();
    bar = document.createElement('div');
    bar.className = 'bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', T.open);
    if (state.folded) {
      const dot = button('拼', T.open, b => { if (b.dataset.dragged) return; state.folded = false; area.set({ miniToolFolded: false }).catch(() => {}); metric('unfold'); draw(); }, 'dot zh');
      bar.style.padding = '0'; bar.style.background = 'transparent'; bar.style.boxShadow = 'none';
      bar.appendChild(dot); drag(dot);
    } else {
      const grip = document.createElement('div'); grip.className = 'grip'; grip.title = T.move; bar.appendChild(grip); drag(grip);
      pinyinBtn = button('拼', T.pinyin, togglePinyin, 'zh');
      englishBtn = button('EN', T.english, toggleEnglish);
      listenBtn = button(reading ? '⏹' : '🔊', reading ? T.stop : T.listen, listen); if (reading) listenBtn.classList.add('on');
      bar.append(pinyinBtn, englishBtn, listenBtn, button('⤢', T.panel, openPanel));
      const sep = document.createElement('span'); sep.className = 'sep'; bar.appendChild(sep);
      bar.append(
        button('–', T.fold, () => { state.folded = true; area.set({ miniToolFolded: true }).catch(() => {}); metric('fold'); draw(); }, 'x'),
        button('×', T.close, () => { stopReading('closed'); area.set({ miniTool: false }).catch(() => {}); metric('close'); }, 'x'),
      );
      refresh();
    }
    root.appendChild(bar);
    place();
  }

  area.get(['miniTool', 'miniToolFolded', 'miniToolPos']).then(saved => {
    state.on = saved.miniTool === true; state.folded = saved.miniToolFolded === true;
    if (saved.miniToolPos) { state.x = saved.miniToolPos.x; state.y = saved.miniToolPos.y; }
    const start = () => draw();
    if (document.body) start(); else addEventListener('DOMContentLoaded', start, { once: true });
  }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, name) => {
    if (name !== 'local') return;
    if (changes.miniTool) { state.on = changes.miniTool.newValue === true; if (state.on) metric('shown'); draw(); }
    if (changes.miniToolFolded && state.on) { state.folded = changes.miniToolFolded.newValue === true; draw(); }
  });
})();
