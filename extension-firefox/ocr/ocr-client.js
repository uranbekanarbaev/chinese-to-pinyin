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
  async function recognize(image) {
    const bitmap = image instanceof ImageBitmap ? image : await createImageBitmap(image);
    return new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve: m => resolve({ lines: m.lines, ms: m.ms, text: m.lines.map(line => line.text).join('\n') }), reject });
      start().postMessage({ type: 'run', id, bitmap }, [bitmap]);
    });
  }
  self.CTPOcr = { recognize };
})();
