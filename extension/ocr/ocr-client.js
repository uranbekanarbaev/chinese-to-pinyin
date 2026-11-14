/* CTPOcr.recognize(image) — text in a picture, on this device (see ocr.worker.js).
   `image` is a Blob/File, an ImageBitmap or a canvas. Resolves {text, lines, ms}; rejects with an Error that says what failed. */
(() => {
  let worker = null, seq = 0;
  const waiting = new Map();
  function start() {
    if (worker) return worker;
    worker = new Worker(chrome.runtime.getURL('ocr/ocr.worker.js'));
    worker.onmessage = event => {
      const m = event.data, pending = waiting.get(m.id);
      if (!pending) return;
      waiting.delete(m.id);
      if (m.type === 'result') pending.resolve(m); else pending.reject(new Error(m.message || 'Text recognition failed'));
    };
    worker.onerror = event => {
      for (const pending of waiting.values()) pending.reject(new Error(event.message || 'Text recognition could not start'));
      waiting.clear(); worker.terminate(); worker = null;
    };
    return worker;
  }
  // The browser's own text recognition (Shape Detection API, TextDetector) comes first when this browser has it and reads
  // Chinese from the picture; otherwise the recognition of the extension (ocr.worker.js, with the models downloaded once) does the work.
  const HANZI = /[\u3400-\u9fff\uf900-\ufaff]/;
  async function nativeRecognize(bitmap) {
    if (typeof self.TextDetector !== 'function') return null;
    try {
      const found = await new self.TextDetector().detect(bitmap);
      const lines = found.filter(item => item.rawValue && item.rawValue.trim()).map(item => {
        const box = item.boundingBox || {};
        return { text: item.rawValue.trim(), x: box.x || 0, y: box.y || 0, w: box.width || 0, h: box.height || 0, conf: 1 };
      });
      if (!lines.some(line => HANZI.test(line.text))) return null;
      const rows = [];
      for (const line of lines.sort((a, b) => a.y - b.y)) {
        const row = rows.find(r => Math.abs((r.y + r.h / 2) - (line.y + line.h / 2)) < Math.min(r.h, line.h) * 0.5);
        if (row) { row.items.push(line); row.h = Math.max(row.h, line.h); } else rows.push({ y: line.y, h: line.h, items: [line] });
      }
      return rows.flatMap(r => r.items.sort((a, b) => a.x - b.x));
    } catch (error) { return null; }
  }
  async function recognize(image) {
    const bitmap = image instanceof ImageBitmap ? image : await createImageBitmap(image);
    const native = await nativeRecognize(bitmap);
    if (native) { bitmap.close && bitmap.close(); return { lines: native, ms: 0, text: native.map(line => line.text).join('\n'), engine: 'browser' }; }
    // the recognition models are data, downloaded the first time (once; the panel / the page show the progress), then kept
    try { if (self.CTPModels) await self.CTPModels.ensure('ocr'); } catch (error) { bitmap.close && bitmap.close(); const e = new Error('The text recognition model could not be downloaded.'); e.code = 'model'; throw e; }
    return new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve: m => resolve({ lines: m.lines, ms: m.ms, text: m.lines.map(line => line.text).join('\n'), engine: 'bundled' }), reject });
      start().postMessage({ type: 'run', id, bitmap }, [bitmap]);
    });
  }
  self.CTPOcr = { recognize };
})();
