/* CTPOverlay — pinyin over Chinese text that is a PICTURE: images on the page, video frames, the whole screen.
   Page text (HTML) is annotated by content.js; this file takes care of what content.js cannot see. It never touches text that
   content.js has already annotated (a line that lies on such text is skipped).

     CTPOverlay.configure({ options, domSubtitlesVisible })  how to read (the engine options of the page) and whether the page has
                                                             real subtitle text of its own (then the video is not read as a picture)
     CTPOverlay.startImages() / stopImages()                 images with text, read while they are on the screen
     CTPOverlay.scanScreen()  → Promise<{ ok, count, text }> the whole visible screen, once
     CTPOverlay.startVideo() / stopVideo()                   text in the picture of a playing video, in real time, never faster than the
                                                             recognition can follow, replaced / removed as the text changes

   The recognition runs in the offscreen page of the extension (ocr/host.html, started by background.js), so the page and the
   video are not slowed by it. Nothing leaves the device. */
(() => {
  try { if (window.CTPOverlay) window.CTPOverlay.stopAll(); } catch (e) { /* an older copy */ }

  const HANZI = /[㐀-鿿豈-﫿]/;
  const config = { options: () => ({ toneType: 'symbol' }), domSubtitlesVisible: () => false };
  const alive = () => { try { return !!chrome.runtime?.id; } catch (e) { return false; } };
  const ask = message => new Promise(resolve => {
    try { chrome.runtime.sendMessage(message, response => { void chrome.runtime.lastError; resolve(response || null); }); } catch (e) { resolve(null); }
  });

  // ---- the layer everything is drawn on -----------------------------------------------------------------------------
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

  // x positions of the syllables over a line: every character as wide as the browser draws it in a plain sans font (a Chinese
  // character is a square, Latin letters and digits are narrower), scaled to the width of the line
  let measure = null;
  const widthOf = ch => {
    if (HANZI.test(ch) || /[　-〿＀-￯]/.test(ch)) return 100;
    if (!measure) { const c = document.createElement('canvas').getContext('2d'); c.font = '100px system-ui, -apple-system, Arial, sans-serif'; measure = c; }
    return measure.measureText(ch).width || 55;
  };
  function weights(text) {
    const chars = Array.from(text), w = chars.map(widthOf), total = w.reduce((a, b) => a + b, 0) || 1;
    let at = 0;
    return chars.map((ch, i) => { const c = (at + w[i] / 2) / total; at += w[i]; return { ch, center: c, hanzi: HANZI.test(ch) }; });
  }
  function readLine(text) {
    try { return window.CTPReadings ? window.CTPReadings.syllables(text, config.options()) : null; } catch (e) { return null; }
  }
  function lineElement(line, scaleX, scaleY) {
    const box = document.createElement('div');
    const x = line.x * scaleX, y = line.y * scaleY, w = Math.max(8, line.w * scaleX), h = Math.max(8, line.h * scaleY);
    box.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;`;
    const syllables = readLine(line.text), parts = weights(line.text);
    if (!syllables) return box;
    // the largest size at which the syllables fit in one row; if even the smallest does not fit, a second row takes the ones that would touch
    const place = font => {
      const out = [], right = [-1e9, -1e9];
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (!p.hanzi || !syllables[i]) continue;
        const text = String(syllables[i]), half = text.length * font * 0.3, center = p.center * w, left = center - half;
        const row = left >= right[0] + 1 ? 0 : left >= right[1] + 1 ? 1 : 0;
        right[row] = center + half;
        out.push({ text, center, row });
      }
      return out;
    };
    const start = Math.max(7, Math.min(14, h * 0.36)); let font = start, placed = place(font);
    while (font > Math.min(10, start) && placed.some(p => p.row === 1)) { font -= 1; placed = place(font); }
    const rows = placed.some(p => p.row === 1) ? 2 : 1, rowHeight = font * 1.25, stripHeight = rows * rowHeight + 2;
    const strip = document.createElement('div');
    const above = y >= stripHeight * 0.8;
    // the box that was found is padded: the pinyin may sit over the padding, so it stays close to the characters
    strip.style.cssText = `position:absolute;left:-2px;right:-2px;height:${stripHeight}px;${above ? `bottom:calc(100% - ${h * 0.2}px);` : `top:calc(100% - ${h * 0.2}px);`}background:rgba(255,255,255,.93);border-radius:3px;box-shadow:0 0 0 1px rgba(36,88,214,.28);`;
    for (const p of placed) {
      const span = document.createElement('span');
      span.textContent = p.text;
      span.style.cssText = `position:absolute;left:${p.center + 2}px;top:${p.row === 1 ? 1 : 1 + (rows - 1) * rowHeight}px;transform:translateX(-50%);font:700 ${font}px/${rowHeight}px system-ui,-apple-system,Arial,sans-serif;color:#1d4ed8;white-space:nowrap;`;
      strip.appendChild(span);
    }
    box.appendChild(strip);
    return box;
  }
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
    if (group.size !== size) {            // the picture was resized: place the lines again
      group.size = size;
      group.el.replaceChildren();
      const sx = rect.width / group.srcW, sy = rect.height / group.srcH;
      for (const line of group.lines) group.el.appendChild(lineElement(line, sx, sy));
    }
  }
  function show(key, rectFn, lines, srcW, srcH) {
    clear(key);
    if (!lines.length) return;
    const el = document.createElement('div');
    el.style.cssText = 'position:absolute;pointer-events:none;overflow:visible;';
    el.dataset.ctpOcr = key;
    ensureLayer().appendChild(el);
    const group = { el, rect: rectFn, lines, srcW, srcH, size: '' };
    groups.set(key, group);
    paint(group);
  }
  function clear(key) { const g = groups.get(key); if (g) { g.el.remove(); groups.delete(key); } }
  function syncAll(force) { for (const g of groups.values()) { if (force) g.size = ''; paint(g); } }
  setInterval(() => { if (alive() && groups.size) syncAll(false); else if (!alive()) stopAll(); }, 400);
  window.addEventListener('resize', () => syncAll(false), { passive: true });

  const chineseLines = lines => (lines || []).filter(line => line && HANZI.test(line.text));
  const onAnnotatedText = (cx, cy) => [...document.querySelectorAll('[data-pinyin-ext="wrapper"]')].some(w => { const r = w.getBoundingClientRect(); return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom; });

  // ---- images on the page ---------------------------------------------------------------------------------------------
  const seen = new WeakSet();
  const queue = [];
  let imagesOn = false, busy = false, io = null, imageCount = 0;
  const MAX_IMAGES = 40;
  const eligible = img => {
    if (img.closest && img.closest('[data-pinyin-ext],#ctp-ocr-layer')) return false;
    const r = img.getBoundingClientRect();
    return r.width >= 60 && r.height >= 24 && (img.naturalWidth || 0) >= 80 && (img.naturalHeight || 0) >= 30 && !/\.svg(\?|$)/i.test(img.currentSrc || img.src || '');
  };
  function consider(img) {
    if (!imagesOn || seen.has(img) || imageCount >= MAX_IMAGES) return;
    if (!img.complete) { img.addEventListener('load', () => consider(img), { once: true }); return; }
    if (!eligible(img)) return;
    io.observe(img);
  }
  async function pump() {
    if (busy || !imagesOn) return;
    busy = true;
    try {
      while (queue.length && imagesOn && alive()) {
        const img = queue.shift();
        if (!img.isConnected) continue;
        const src = img.currentSrc || img.src;
        const answer = /^data:/.test(src) ? await ask({ type: 'OCR_DATA', dataUrl: src }) : await ask({ type: 'OCR_URL', url: src });
        if (!answer || !answer.ok || !imagesOn) continue;
        const lines = chineseLines(answer.lines);
        if (lines.length) show('img:' + imageCount++, () => (img.isConnected ? img.getBoundingClientRect() : null), lines, answer.width || img.naturalWidth, answer.height || img.naturalHeight);
      }
    } finally { busy = false; }
  }
  function scanImages(root = document) { for (const img of root.querySelectorAll ? root.querySelectorAll('img') : []) consider(img); }
  let imageTimer = null;
  function startImages() {
    if (imagesOn) { scanImages(); return; }
    imagesOn = true; imageCount = 0;
    io = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting && !seen.has(entry.target)) { seen.add(entry.target); io.unobserve(entry.target); queue.push(entry.target); }
      pump();
    }, { rootMargin: '200px' });
    scanImages();
    imageTimer = setInterval(() => scanImages(), 2500);      // pictures added later
  }
  function stopImages() {
    imagesOn = false; queue.length = 0; clearInterval(imageTimer);
    if (io) { io.disconnect(); io = null; }
    for (const key of [...groups.keys()]) if (key.startsWith('img:')) clear(key);
  }

  // ---- the whole screen, once -----------------------------------------------------------------------------------------
  async function scanScreen() {
    clear('screen');
    const hidden = layer ? layer.style.visibility : '';
    if (layer) layer.style.visibility = 'hidden';
    await new Promise(resolve => setTimeout(resolve, 80));
    const answer = await ask({ type: 'OCR_SCREEN' });
    if (layer) layer.style.visibility = hidden;
    if (!answer || !answer.ok) return { ok: false, count: 0, text: '' };
    const scale = answer.width / window.innerWidth, originX = window.scrollX, originY = window.scrollY;
    // only what is not already annotated as page text, and not inside a picture that was read on its own
    const lines = chineseLines(answer.lines).map(l => ({ ...l, x: l.x / scale, y: l.y / scale, w: l.w / scale, h: l.h / scale }))
      .filter(l => !onAnnotatedText(l.x + l.w / 2, l.y + l.h / 2) && ![...groups.keys()].some(k => { const g = groups.get(k); const r = g && g.rect(); return r && k.startsWith('img:') && l.x + l.w / 2 >= r.left && l.x + l.w / 2 <= r.right && l.y + l.h / 2 >= r.top && l.y + l.h / 2 <= r.bottom; }));
    show('screen', () => ({ left: originX - window.scrollX, top: originY - window.scrollY, width: window.innerWidth, height: window.innerHeight }), lines, window.innerWidth, window.innerHeight);
    return { ok: true, count: lines.length, text: lines.map(l => l.text).join('\n') };
  }

  // ---- video: text in the picture, in real time -----------------------------------------------------------------------
  let videoOn = false, videoTimer = null, lastThumb = null, lastSignature = '', empty = 0, lastMs = 600, working = false;
  const largestPlayingVideo = () => [...document.querySelectorAll('video')].map(v => ({ v, r: v.getBoundingClientRect() }))
    .filter(({ v, r }) => r.width >= 200 && r.height >= 110 && r.bottom > 0 && r.top < window.innerHeight && !v.paused && !v.ended && v.readyState >= 2 && v.videoWidth)
    .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0] || null;
  // where the picture lies inside the element (object-fit: contain) and the lower part of it, where subtitles are
  function pictureRect(v) {
    const r = v.getBoundingClientRect(), scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const w = v.videoWidth * scale, h = v.videoHeight * scale;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h };
  }
  const SUBTITLE_PART = 0.4;
  function frameFor(v) {
    const sy = v.videoHeight * (1 - SUBTITLE_PART), sh = v.videoHeight * SUBTITLE_PART, sw = v.videoWidth;
    const cw = Math.min(1024, sw), ch = Math.max(8, Math.round(sh * cw / sw));
    const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(v, 0, sy, sw, sh, 0, 0, cw, ch);
    // a cheap look at the frame: unchanged text is not read again
    const small = document.createElement('canvas'); small.width = 48; small.height = 12;
    const sc = small.getContext('2d', { willReadFrequently: true }); sc.drawImage(canvas, 0, 0, 48, 12);
    const thumb = sc.getImageData(0, 0, 48, 12).data;
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.82), width: cw, height: ch, thumb };
  }
  function changed(thumb) {
    if (!lastThumb) return true;
    let sum = 0; for (let i = 0; i < thumb.length; i += 4) sum += Math.abs(thumb[i] - lastThumb[i]) + Math.abs(thumb[i + 1] - lastThumb[i + 1]) + Math.abs(thumb[i + 2] - lastThumb[i + 2]);
    return sum / (thumb.length / 4 * 3) > 2.5;
  }
  async function videoPass() {
    if (document.hidden) return;
    if (config.domSubtitlesVisible()) { clear('video'); lastSignature = ''; return; }          // the page has real subtitle text: content.js handles it
    const found = largestPlayingVideo();
    if (!found) { clear('video'); lastSignature = ''; lastThumb = null; return; }
    const { v } = found;
    let frame = null, viaScreen = false;
    try { frame = frameFor(v); } catch (e) { viaScreen = true; }                              // a video of another site cannot be read from the page
    if (frame && !changed(frame.thumb) && groups.has('video')) {
      if (empty > 0 && ++empty >= 2) { clear('video'); lastSignature = ''; }                // the text went: the picture is steady, so no new look is needed
      return;
    }
    if (frame) lastThumb = frame.thumb;
    const started = performance.now();
    let answer;
    if (!viaScreen) answer = await ask({ type: 'OCR_DATA', dataUrl: frame.dataUrl });
    else {
      const pic = pictureRect(v), region = { x: pic.left, y: pic.top + pic.height * (1 - SUBTITLE_PART), w: pic.width, h: pic.height * SUBTITLE_PART };
      if (layer) layer.style.visibility = 'hidden';
      answer = await ask({ type: 'OCR_REGION', rect: region, viewport: { w: window.innerWidth, h: window.innerHeight } });
      if (layer) layer.style.visibility = '';
    }
    lastMs = performance.now() - started;
    if (!videoOn) return;
    const lines = answer && answer.ok ? chineseLines(answer.lines) : [];
    if (!lines.length) { if (++empty >= 2) { clear('video'); lastSignature = ''; } return; }
    empty = 0;
    const signature = lines.map(l => l.text).join('|');
    if (signature === lastSignature && groups.has('video')) return;
    lastSignature = signature;
    show('video', () => { const pic = v.isConnected ? pictureRect(v) : null; return pic && { left: pic.left, top: pic.top + pic.height * (1 - SUBTITLE_PART), width: pic.width, height: pic.height * SUBTITLE_PART }; }, lines, answer.width || (frame && frame.width), answer.height || (frame && frame.height));
  }
  async function videoLoop() {
    if (!videoOn || !alive()) return;
    if (!working) { working = true; try { await videoPass(); } catch (e) { /* one missed frame is nothing */ } finally { working = false; } }
    videoTimer = setTimeout(videoLoop, lastMs > 1200 ? 600 : 150);        // one picture at a time, so never faster than the recognition follows; a slow machine gets a longer rest
  }
  function startVideo() { if (videoOn) return; videoOn = true; empty = 0; lastSignature = ''; lastThumb = null; videoLoop(); }
  function stopVideo() { videoOn = false; clearTimeout(videoTimer); clear('video'); lastSignature = ''; lastThumb = null; }

  function stopAll() { stopImages(); stopVideo(); clear('screen'); if (layer) { layer.remove(); layer = null; } groups.clear(); }
  window.CTPOverlay = {
    configure(next) { Object.assign(config, next || {}); },
    startImages, stopImages, scanScreen, startVideo, stopVideo, clearScreen: () => clear('screen'), stopAll, _weights: weights,
  };
})();
