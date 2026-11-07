/* CTPLines — pinyin written over lines of recognised text (shared by the OCR frame on web pages and by the reader page).
     CTPLines.fill(container, lines, width, height, read)
   `lines`: [{text, x, y, w, h}] in the pixels of the picture they were read from (width × height); `container` is an element that
   lies exactly over the picture; `read(text)` gives the syllables of a line. The pinyin of each line is written above it, inside the free
   space between it and the line before it, so no character is covered; syllables that would touch go on a second row. */
(() => {
  const HANZI = /[\u3400-\u9fff\uf900-\ufaff]/;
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
  // `room` is the free space above the line (down from the line before it): the pinyin is kept inside it, so it does not cover characters
  function lineElement(line, scaleX, scaleY, room, read) {
    const box = document.createElement('div');
    const x = line.x * scaleX, y = line.y * scaleY, w = Math.max(8, line.w * scaleX), h = Math.max(8, line.h * scaleY);
    box.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;`;
    const syllables = read(line.text), parts = weights(line.text);
    if (!syllables) return box;
    const padding = h * 0.08;                                  // the box that was found is padded: the strip may use the padding
    const free = Math.max(0, room) + padding;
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
    // the largest size that fits one row; a second row only when the room allows it and the syllables would touch
    let font = Math.max(6, Math.min(14, h * 0.36)), placed = place(font);
    while (font > 6 && (1.3 * font + 2 > free || (placed.some(p => p.row === 1) && font > 10))) { font -= 0.5; placed = place(font); }
    let rows = placed.some(p => p.row === 1) ? 2 : 1;
    if (rows === 2 && 2 * 1.3 * font + 2 > free) { placed = placed.map(p => ({ ...p, row: 0 })); rows = 1; }
    const rowHeight = font * 1.3, stripHeight = rows * rowHeight + 2;
    const strip = document.createElement('div');
    const above = free >= stripHeight || y >= stripHeight;
    strip.style.cssText = `position:absolute;left:-2px;right:-2px;height:${stripHeight}px;${above ? `bottom:calc(100% - ${padding}px);` : `top:calc(100% - ${padding}px);`}background:rgba(255,255,255,.94);border-radius:3px;box-shadow:0 0 0 1px rgba(36,88,214,.28);`;
    for (const p of placed) {
      const span = document.createElement('span');
      span.textContent = p.text;
      span.style.cssText = `position:absolute;left:${p.center + 2}px;top:${p.row === 1 ? 1 : 1 + (rows - 1) * rowHeight}px;transform:translateX(-50%);font:700 ${font}px/${rowHeight}px system-ui,-apple-system,Arial,sans-serif;color:#1d4ed8;white-space:nowrap;`;
      strip.appendChild(span);
    }
    box.appendChild(strip);
    return box;
  }

  function fill(container, lines, width, height, read) {
    container.replaceChildren();
    const rect = container.getBoundingClientRect();
    const sx = (rect.width || width) / width, sy = (rect.height || height) / height;
    const sorted = lines.slice().sort((a, b) => a.y - b.y);
    for (const line of lines) {
      const above = sorted.filter(o => o !== line && o.y + o.h <= line.y + line.h * 0.5 && o.x < line.x + line.w && o.x + o.w > line.x).map(o => o.y + o.h);
      const top = above.length ? Math.max(...above) : 0;
      container.appendChild(lineElement(line, sx, sy, (line.y - top) * sy, read));
    }
  }
  window.CTPLines = { fill, lineElement, weights };
})();
