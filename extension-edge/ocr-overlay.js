/* CTPOverlay — the "OCR" tool: pinyin over Chinese text that is a PICTURE (an image, a paused video frame, a scan, a screenshot).
   Page text (HTML) is annotated by content.js; this file only works when asked.

     CTPOverlay.startTool()      a frame appears over the page: move it, resize it over the text, press "Read the text".
                                 The part inside the frame is read on this device and the pinyin is written over it, between the
                                 lines, without covering the characters. "Copy text" and "✕" sit at the corner of the result.
     CTPOverlay.configure({ options })   how the readings are made (the engine options of the page)
     CTPOverlay.stopAll()

   The text recognition runs in the offscreen page of the extension (ocr/host.js, started by background.js): the page is not slowed
   down, and nothing leaves the device. */
(() => {
  // The words on the page are in the language of the person: asked of the extension (background.js), English until they arrive.
  const WORDS_KEYS = ['Read the text', 'Copy text', 'Move the frame and pull its corners over the text', 'Close', 'Reading…', 'Copied', 'Could not copy', 'No Chinese text found in this part', 'Again', 'Downloading {name}… {percent}%', 'Could not download {name}. Check the connection and try again.', 'Text in pictures'];
  let words = {};
  const S = key => words[key] || key;
  function refreshWords() { try { chrome.runtime.sendMessage({ type: 'I18N', keys: WORDS_KEYS }, r => { void chrome.runtime.lastError; if (r && r.strings) words = r.strings; }); } catch (e) { /* English */ } }
  refreshWords();
  try { chrome.storage.onChanged.addListener((changes, area) => { if (area === 'sync' && changes.uiLang) refreshWords(); }); } catch (e) { /* no storage events */ }
  try { if (window.CTPOverlay) window.CTPOverlay.stopAll(); } catch (e) { /* an older copy */ }

  const HANZI = /[㐀-鿿豈-﫿]/;
  const config = { options: () => ({ toneType: 'symbol' }) };
  const alive = () => { try { return !!chrome.runtime?.id; } catch (e) { return false; } };
  const ask = message => new Promise(resolve => {
    try { chrome.runtime.sendMessage(message, response => { void chrome.runtime.lastError; resolve(response || null); }); } catch (e) { resolve(null); }
  });

  // ---- the layer the result is drawn on -------------------------------------------------------------------------------
  let layer = null;
  const groups = new Map();            // key → { el, rect: () => viewport rect | null, lines, srcW, srcH, size }
  function ensureLayer() {
    if (layer && layer.isConnected) return layer;
    layer = document.createElement('div');
    layer.id = 'ctp-ocr-layer';
    layer.style.cssText = 'all:initial;position:absolute;left:0;top:0;width:0;height:0;overflow:visible;z-index:2147483640;pointer-events:none;';
    (document.fullscreenElement || document.documentElement).appendChild(layer);
    return layer;
  }
  const inFullscreen = () => !!document.fullscreenElement && layer && layer.parentNode === document.fullscreenElement;
  document.addEventListener('fullscreenchange', () => { if (layer) { (document.fullscreenElement || document.documentElement).appendChild(layer); syncAll(true); } });

  const readLine = text => { try { return window.CTPReadings ? window.CTPReadings.syllables(text, config.options()) : null; } catch (e) { return null; } };
  function coordinates(rect) {            // viewport rect → where to put an element of the layer
    return inFullscreen() ? { left: rect.left, top: rect.top } : { left: rect.left + window.scrollX, top: rect.top + window.scrollY };
  }
  function paint(group) {
    const rect = group.rect();
    if (!rect || rect.width < 4 || rect.height < 4) { group.el.style.display = 'none'; return; }
    group.el.style.display = '';
    const at = coordinates(rect);
    Object.assign(group.el.style, { left: at.left + 'px', top: at.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
    const size = Math.round(rect.width) + 'x' + Math.round(rect.height);
    if (group.lines && group.size !== size) {
      group.size = size;
      window.CTPLines.fill(group.el, group.lines, group.srcW, group.srcH, readLine);
    }
  }
  function add(key, el, rectFn, lines, srcW, srcH) {
    clear(key);
    ensureLayer().appendChild(el);
    el.dataset.ctpOcr = key;
    const group = { el, rect: rectFn, lines, srcW, srcH, size: '' };
    groups.set(key, group);
    paint(group);
    return group;
  }
  function clear(key) { const g = groups.get(key); if (g) { g.el.remove(); groups.delete(key); } }
  function syncAll(force) { for (const g of groups.values()) { if (force) g.size = ''; paint(g); } }
  setInterval(() => { if (alive() && groups.size) syncAll(false); else if (!alive()) stopAll(); }, 400);
  window.addEventListener('resize', () => syncAll(false), { passive: true });

  const onAnnotatedText = (cx, cy) => [...document.querySelectorAll('[data-pinyin-ext="wrapper"]')].some(w => { const r = w.getBoundingClientRect(); return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom; });

  // ---- the frame ------------------------------------------------------------------------------------------------------
  const CSS = `
    :host{all:initial}
    .dim{position:fixed;background:rgba(15,23,42,.5);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px)}
    .frame{position:fixed;box-sizing:border-box;border:2px solid #2458d6;box-shadow:0 0 0 1px #fff;cursor:move;touch-action:none}
    .h{position:absolute;width:12px;height:12px;background:#fff;border:2px solid #2458d6;border-radius:3px;box-sizing:border-box}
    .nw{left:-7px;top:-7px;cursor:nwse-resize}.ne{right:-7px;top:-7px;cursor:nesw-resize}.sw{left:-7px;bottom:-7px;cursor:nesw-resize}.se{right:-7px;bottom:-7px;cursor:nwse-resize}
    .n{left:calc(50% - 6px);top:-7px;cursor:ns-resize}.s{left:calc(50% - 6px);bottom:-7px;cursor:ns-resize}.w{left:-7px;top:calc(50% - 6px);cursor:ew-resize}.e{right:-7px;top:calc(50% - 6px);cursor:ew-resize}
    .bar{position:absolute;left:0;top:calc(100% + 12px);display:flex;gap:8px;align-items:center;white-space:nowrap;font:13px/1.2 system-ui,-apple-system,sans-serif;cursor:default}
    .bar.up{top:auto;bottom:calc(100% + 12px)}
    .go{height:34px;padding:0 16px;border:0;border-radius:9px;background:#2458d6;color:#fff;font:700 13px system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(36,88,214,.4)}
    .go:disabled{opacity:.7;cursor:wait}
    .x{height:34px;width:34px;border:0;border-radius:9px;background:#fff;color:#172033;font:700 15px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25)}
    .tip{padding:7px 11px;border-radius:8px;background:#172033;color:#fff}`;
  let tool = null;
  function startTool() {
    if (tool) return true;
    if (!document.documentElement) return false;
    clear('result'); clear('result-bar');
    const host = document.createElement('div');
    host.id = 'ctp-ocr-tool';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style'); style.textContent = CSS;
    const dims = [0, 1, 2, 3].map(() => { const d = document.createElement('div'); d.className = 'dim'; return d; });
    const frame = document.createElement('div'); frame.className = 'frame';
    for (const side of ['nw', 'ne', 'sw', 'se', 'n', 's', 'w', 'e']) { const h = document.createElement('div'); h.className = 'h ' + side; h.dataset.side = side; frame.appendChild(h); }
    const bar = document.createElement('div'); bar.className = 'bar';
    const tip = document.createElement('span'); tip.className = 'tip'; tip.textContent = S('Move the frame and pull its corners over the text');
    const go = document.createElement('button'); go.className = 'go'; go.textContent = S('Read the text');
    const close = document.createElement('button'); close.className = 'x'; close.textContent = '✕'; close.title = S('Close'); close.setAttribute('aria-label', S('Close'));
    bar.append(go, close, tip); frame.appendChild(bar);
    root.append(style, ...dims, frame);
    const W = () => window.innerWidth, H = () => window.innerHeight;
    const box = { x: W() * 0.2, y: H() * 0.3, w: W() * 0.6, h: H() * 0.3 };
    const apply = () => {
      box.w = Math.max(60, Math.min(box.w, W())); box.h = Math.max(40, Math.min(box.h, H()));
      box.x = Math.max(0, Math.min(box.x, W() - box.w)); box.y = Math.max(0, Math.min(box.y, H() - box.h));
      Object.assign(frame.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
      const set = (d, l, t, w, h) => Object.assign(d.style, { left: l + 'px', top: t + 'px', width: Math.max(0, w) + 'px', height: Math.max(0, h) + 'px' });
      set(dims[0], 0, 0, W(), box.y); set(dims[1], 0, box.y + box.h, W(), H() - box.y - box.h);
      set(dims[2], 0, box.y, box.x, box.h); set(dims[3], box.x + box.w, box.y, W() - box.x - box.w, box.h);
      bar.classList.toggle('up', box.y + box.h + 70 > H());
    };
    let drag = null;
    frame.addEventListener('pointerdown', event => {
      if (event.target.closest && event.target.closest('.bar')) return;
      event.preventDefault(); frame.setPointerCapture(event.pointerId);
      const side = (event.composedPath()[0] && event.composedPath()[0].dataset && event.composedPath()[0].dataset.side) || 'move';
      drag = { side, sx: event.clientX, sy: event.clientY, x: box.x, y: box.y, w: box.w, h: box.h };
    });
    frame.addEventListener('pointermove', event => {
      if (!drag) return;
      const dx = event.clientX - drag.sx, dy = event.clientY - drag.sy, s = drag.side;
      if (s === 'move') { box.x = drag.x + dx; box.y = drag.y + dy; }
      else {
        let { x, y, w, h } = drag;
        if (s.includes('e')) w = drag.w + dx;
        if (s.includes('s')) h = drag.h + dy;
        if (s.includes('w')) { x = drag.x + dx; w = drag.w - dx; }
        if (s.includes('n')) { y = drag.y + dy; h = drag.h - dy; }
        if (w >= 60 && h >= 40) Object.assign(box, { x, y, w, h });
      }
      apply();
    });
    frame.addEventListener('pointerup', () => { drag = null; });
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); stopTool(); } };
    const onResize = () => apply();
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    close.onclick = () => stopTool();
    go.onclick = async () => {
      go.disabled = true; go.textContent = S('Reading…');
      // the first time: the recognition model is downloaded (once); the button says how far it is
      const fill = (key, vars) => S(key).replace(/\{(\w+)\}/g, (m, name) => (name in vars ? vars[name] : m));
      const onProgress = (changes, area) => {
        const p = area === 'local' && changes.modelProgress && changes.modelProgress.newValue;
        if (p && p.state === 'downloading' && p.total) go.textContent = fill('Downloading {name}… {percent}%', { name: S('Text in pictures'), percent: Math.min(99, Math.floor(100 * p.loaded / p.total)) });
      };
      try { chrome.storage.onChanged.addListener(onProgress); } catch (e) { /* no storage events */ }
      const prepared = await ask({ type: 'OCR_PREPARE' });
      try { chrome.storage.onChanged.removeListener(onProgress); } catch (e) { /* gone */ }
      if (!prepared || !prepared.ok) { go.textContent = fill('Could not download {name}. Check the connection and try again.', { name: S('Text in pictures') }); setTimeout(() => { go.disabled = false; go.textContent = S('Read the text'); }, 3500); return; }
      go.textContent = S('Reading…');
      const rect = { x: box.x, y: box.y, w: box.w, h: box.h };
      host.style.visibility = 'hidden';                       // the screenshot must not contain the frame
      await new Promise(resolve => setTimeout(resolve, 150));
      const answer = await ask({ type: 'OCR_REGION', rect, viewport: { w: W(), h: H() } });
      stopTool();
      showResult(rect, answer);
    };
    tool = { host, onKey, onResize };
    document.documentElement.appendChild(host);
    apply();
    return true;
  }
  function stopTool() {
    if (!tool) return;
    document.removeEventListener('keydown', tool.onKey, true);
    window.removeEventListener('resize', tool.onResize);
    tool.host.remove(); tool = null;
  }

  // ---- the result -----------------------------------------------------------------------------------------------------------
  function showResult(rect, answer) {
    const originX = window.scrollX, originY = window.scrollY;
    const fixedRect = () => ({ left: originX - window.scrollX + rect.x, top: originY - window.scrollY + rect.y, width: rect.w, height: rect.h });
    const lines = answer && answer.ok ? (answer.lines || []).filter(l => HANZI.test(l.text)) : [];
    const sx = answer && answer.width ? rect.w / answer.width : 1, sy = answer && answer.height ? rect.h / answer.height : 1;
    // text that is page text already annotated (HTML) is left to content.js
    const kept = lines.filter(l => !onAnnotatedText(rect.x + (l.x + l.w / 2) * sx, rect.y + (l.y + l.h / 2) * sy));
    const text = kept.map(l => l.text).join('\n');
    const el = document.createElement('div');
    el.style.cssText = 'position:absolute;pointer-events:none;overflow:visible;';
    add('result', el, fixedRect, kept, (answer && answer.width) || rect.w, (answer && answer.height) || rect.h);
    // a small bar above the corner of the result: copy the text, read again, remove
    const bar = document.createElement('div');
    bar.style.cssText = 'position:absolute;pointer-events:auto;display:flex;gap:6px;align-items:center;justify-content:flex-start;font:12px/1 system-ui,-apple-system,sans-serif;';
    const button = (caption, onclick) => { const b = document.createElement('button'); b.textContent = caption; b.onclick = onclick; b.style.cssText = 'all:initial;height:28px;padding:0 11px;border-radius:7px;background:#2458d6;color:#fff;font:700 12px/28px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3);'; return b; };
    if (kept.length) {
      const copy = button(S('Copy text'), async () => { try { await navigator.clipboard.writeText(text); copy.textContent = S('Copied'); } catch (e) { copy.textContent = S('Could not copy'); } setTimeout(() => { copy.textContent = S('Copy text'); }, 1500); });
      bar.appendChild(copy);
    } else {
      const note = document.createElement('span'); note.textContent = S('No Chinese text found in this part');
      note.style.cssText = 'padding:7px 10px;border-radius:7px;background:#172033;color:#fff;';
      bar.appendChild(note);
    }
    bar.append(button(S('Again'), () => { clear('result'); clear('result-bar'); startTool(); }), button('✕', () => { clear('result'); clear('result-bar'); }));
    add('result-bar', bar, () => { const r = fixedRect(); return { left: r.left, top: Math.max(0, r.top - 34), width: r.width, height: 30 }; }, null, 1, 1);
    return { ok: true, count: kept.length, text };
  }

  function stopAll() { stopTool(); for (const key of [...groups.keys()]) clear(key); if (layer) { layer.remove(); layer = null; } groups.clear(); }
  window.CTPOverlay = { configure(next) { Object.assign(config, next || {}); }, startTool, stopAll };
})();
