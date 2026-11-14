/* Local translation (Chinese ↔ English) for extension pages: a worker that runs the Bergamot engine (packaged in translate/) on the
   two models, which are downloaded the first time a direction is used and kept on the device (lib/model-store.js; the panel shows the
   progress from storage.local.modelProgress). CTPLocalMT.translate(text, 'zh', 'en') → Promise<string>; rejects when it cannot translate.
   CTPLocalMT.ready('zh', 'en') says whether that direction needs no download any more. */
(() => {
  let worker = null, seq = 0, idleTimer = null;
  const IDLE_MS = 45000;   // the engine holds the models in memory: after this long without a request it is closed (the next request starts it again)
  const waiting = new Map();
  const url = path => (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL ? chrome.runtime.getURL(path) : path);
  const available = () => typeof Worker === 'function' && typeof WebAssembly === 'object';
  function fail(message) {
    for (const [, entry] of waiting) { clearTimeout(entry.timer); entry.reject(new Error(message)); }
    waiting.clear();
    if (worker) { try { worker.terminate(); } catch (e) { /* gone already */ } worker = null; }
  }
  function release() {
    idleTimer = null;
    if (worker && !waiting.size) { try { worker.terminate(); } catch (e) { /* gone already */ } worker = null; }
  }
  function start() {
    clearTimeout(idleTimer);
    if (worker) return worker;
    worker = new Worker(url('translate/worker.js'));
    worker.onmessage = event => {
      const entry = waiting.get(event.data.id);
      if (!entry) return;
      waiting.delete(event.data.id); clearTimeout(entry.timer);
      if (!waiting.size) { clearTimeout(idleTimer); idleTimer = setTimeout(release, IDLE_MS); }
      if (event.data.type === 'result') entry.resolve(event.data.text); else entry.reject(new Error(event.data.message || 'Translation failed'));
    };
    worker.onerror = () => fail('The translation engine stopped.');
    return worker;
  }
  const PACKAGE = { 'zh-en': 'translate-zhen', 'en-zh': 'translate-enzh' };
  const ready = (from, to) => (PACKAGE[from + '-' + to] && self.CTPModels ? self.CTPModels.has(PACKAGE[from + '-' + to]) : Promise.resolve(false));
  async function translate(text, from, to) {
    if (!available()) throw new Error('Local translation is not available here.');
    const value = String(text || '').trim();
    if (!value) return '';
    const pkg = PACKAGE[from + '-' + to];
    if (!pkg || !self.CTPModels) throw new Error('Unsupported direction');
    await self.CTPModels.ensure(pkg);                 // the first time: downloads the model (once), with the progress in the panel
    return new Promise((resolve, reject) => {
      const id = ++seq;
      // the first call starts the engine and reads the model, so it may take a few seconds
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error('Translation timed out')); }, 60000);
      waiting.set(id, { resolve, reject, timer });
      try { start().postMessage({ type: 'translate', id, from, to, text: value }); } catch (error) { waiting.delete(id); clearTimeout(timer); reject(error); }
    });
  }
  self.CTPLocalMT = { translate, available, ready, release: () => { clearTimeout(idleTimer); release(); }, isRunning: () => !!worker };
})();
