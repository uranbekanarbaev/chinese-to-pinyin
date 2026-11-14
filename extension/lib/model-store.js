/* CTPModels — the models are data, and they are not in the package: the first time a feature needs one (translation, text in pictures,
   the voice Xiao Ya) it is downloaded and kept on this device (Cache Storage of the extension), and every later use reads it from there.

     await CTPModels.ensure('ocr', { onProgress, signal })    downloads what is missing; resolves when the whole package is here
     CTPModels.has('ocr')                                     all files of the package are kept (true / false)
     await CTPModels.bytes('ocr', 'det.onnx')                 one kept file (ArrayBuffer)
     await CTPModels.remove('ocr')                            deletes a package          CTPModels.list()  what there is and what is kept

   What keeps this inside the rules for extensions (no remote code):
   - all the code stays in the package: the WebAssembly engines, the workers, this file. Only data comes from outside — weights and
     word lists, which are read by the engines in the package and never run by themselves;
   - the package carries models/catalog.json: the name, size and sha256 of every file. A file that does not match is thrown away, so a
     server can only hand over the exact files that were listed in the package that the store reviewed;
   - the addresses are fixed below (not read from anywhere), and nothing is downloaded until the person uses the feature.
   Sources are tried in turn, the one that worked last first: Cloudflare R2 → GitHub → jsDelivr → (for translation) the original of the
   file at Mozilla. When none answers, ensure() rejects with a ModelError and the feature says it could not download. */
(() => {
  'use strict';
  const SOURCES = [
    { id: 'cloudflare', label: 'Cloudflare', base: 'https://models.pinyinconvert.com' },
    { id: 'github', label: 'GitHub', base: 'https://raw.githubusercontent.com/uranbekanarbaev/chinese-to-pinyin-models/main' },
    { id: 'jsdelivr', label: 'jsDelivr', base: 'https://cdn.jsdelivr.net/gh/uranbekanarbaev/chinese-to-pinyin-models@main', maxSize: 20 * 1048576 },   // jsDelivr does not serve files above 20 MB
  ];
  const CACHE_NAME = 'ctp-models-v1';
  const ORIGIN_HOSTS = ['firefox-settings-attachments.cdn.mozilla.net'];   // the only hosts a file's `upstream` address may point to

  class ModelError extends Error {
    constructor(code, message, cause) { super(message); this.name = 'ModelError'; this.code = code; this.cause = cause; }
  }
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const abortError = () => { const e = new Error('Aborted'); e.name = 'AbortError'; return e; };
  const hex = buffer => { let s = ''; for (const b of new Uint8Array(buffer)) s += b.toString(16).padStart(2, '0'); return s; };

  function create(options = {}) {
    const o = { sources: SOURCES, retries: 1, retryDelayMs: 500, stallMs: 20000, connectMs: 15000, ...options };
    const fetchImpl = (...a) => (o.fetchImpl || self.fetch.bind(self))(...a);
    const sha256 = async bytes => hex(await (o.digest ? o.digest(bytes) : self.crypto.subtle.digest('SHA-256', bytes)));
    let catalogPromise = null;
    const catalog = () => (catalogPromise ||= (async () => {
      if (o.catalog) return o.catalog;
      const url = o.catalogUrl || self.chrome.runtime.getURL('models/catalog.json');
      const response = await fetchImpl(url);
      if (!response.ok) throw new ModelError('catalog', 'The list of models is missing from the extension.');
      const data = await response.json();
      if (data.schema !== 1) throw new ModelError('catalog', 'Unknown list of models.');
      return data;
    })());
    const pkgOf = async id => { const p = (await catalog()).packages[id]; if (!p) throw new ModelError('catalog', 'No such model: ' + id); return p; };
    const cacheOpen = async () => { const storage = o.cacheStorage || self.caches; if (!storage) throw new ModelError('storage', 'This browser cannot keep the model.'); return storage.open(CACHE_NAME); };
    const key = (id, p, file) => `https://models.invalid/${id}/${p.version}/${file.path}`;

    // which source worked last (a region that cannot reach one host usually reaches another)
    const getPreferred = async () => { try { return o.preferred ? o.preferred.get() : (await self.chrome.storage.local.get('modelSource')).modelSource; } catch (_) { return null; } };
    const setPreferred = async id => { try { if (o.preferred) o.preferred.set(id); else await self.chrome.storage.local.set({ modelSource: id }); } catch (_) { /* optional */ } };
    async function sourcesFor(id, p, file) {
      const list = o.sources.filter(s => !s.maxSize || file.size <= s.maxSize).map(s => ({ ...s, url: `${s.base.replace(/\/+$/, '')}/${id}/${p.version}/${file.path}` }));
      const preferred = await getPreferred();
      const at = list.findIndex(s => s.id === preferred);
      if (at > 0) list.unshift(...list.splice(at, 1));
      if (file.upstream) { try { if (ORIGIN_HOSTS.includes(new URL(file.upstream).hostname)) list.push({ id: 'origin', label: 'Mozilla', url: file.upstream }); } catch (_) { /* not an address */ } }
      return list;
    }

    async function has(id) {
      let p, cache;
      try { p = await pkgOf(id); cache = await cacheOpen(); } catch (_) { return false; }
      for (const file of p.files) {
        const hit = await cache.match(key(id, p, file));
        if (!hit) return false;
        const length = Number(hit.headers.get('content-length'));
        if (length && length !== file.size) return false;
      }
      return true;
    }
    async function bytes(id, path) {
      const p = await pkgOf(id), file = p.files.find(f => f.path === path);
      if (!file) throw new ModelError('catalog', 'No such file: ' + id + '/' + path);
      const hit = await (await cacheOpen()).match(key(id, p, file));
      if (!hit) throw new ModelError('missing', 'The model is not downloaded: ' + id + '/' + path);
      const buffer = await hit.arrayBuffer();
      if (buffer.byteLength !== file.size) throw new ModelError('checksum', 'The kept file is damaged: ' + id + '/' + path);
      return buffer;
    }

    // one source, one file: stall timeout, a broken transfer continues from the same place (Range)
    async function download(url, size, slot, progress, signal) {
      let got = 0, attempt = 0;
      for (;;) {
        if (signal && signal.aborted) throw abortError();
        const control = new AbortController();
        const onAbort = () => control.abort();
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        let stalled = false, timer;
        const arm = ms => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; control.abort(); }, ms); };
        try {
          arm(o.connectMs);
          const response = await fetchImpl(url, { signal: control.signal, cache: 'no-store', headers: got > 0 ? { Range: `bytes=${got}-${size - 1}` } : {} });
          if (!response.ok) throw new ModelError('network', `HTTP ${response.status}`);
          if (got > 0 && response.status !== 206) got = 0;
          arm(o.stallMs);
          if (!response.body) {
            const whole = new Uint8Array(await response.arrayBuffer());
            if (whole.length > size) throw new ModelError('network', 'Longer than expected');
            slot.set(whole, 0); got = whole.length; progress(got);
          } else {
            const reader = response.body.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              arm(o.stallMs);
              if (got + value.length > size) throw new ModelError('network', 'Longer than expected');
              slot.set(value, got); got += value.length; progress(got);
            }
          }
          if (got === size) return;
          throw new ModelError('network', `Broken at ${got}/${size}`);
        } catch (e) {
          if (stalled) e = new ModelError('network', 'No data for a while', e);
          else if (e && e.name === 'AbortError') throw e;
          if (++attempt > o.retries) throw e instanceof ModelError ? e : new ModelError('network', String(e && e.message || e), e);
          await sleep(o.retryDelayMs * attempt);
        } finally {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
      }
    }

    async function fetchFile(id, p, file, report, signal, failed) {
      const sources = await sourcesFor(id, p, file);
      let last;
      for (const source of sources) {
        const slot = new Uint8Array(file.size);
        try {
          await download(source.url, file.size, slot, n => report(n, source), signal);
          if (await sha256(slot) !== file.sha256) throw new ModelError('checksum', `Not the expected file (${source.id})`);
          await setPreferred(source.id === 'origin' ? null : source.id);
          return slot;
        } catch (e) {
          if (e && e.name === 'AbortError' && signal && signal.aborted) throw e;
          last = e;
          failed.push({ source: source.id, reason: String(e && e.message || e) });
          report(0, source, true);
        }
      }
      throw last instanceof ModelError ? last : new ModelError('network', 'Could not download from any source', last);
    }

    // What the pages show while a model comes: storage.local.modelProgress = {id, label, loaded, total, state: 'downloading' | 'failed'}.
    // The panel, the reader and the page overlay all draw from it, wherever the download runs (a worker cannot reach storage, so they do not publish).
    let lastPublished = 0;
    async function publish(state, extra) {
      try {
        if (o.noPublish || !self.chrome || !self.chrome.storage || !self.chrome.storage.local) return;
        if (state === 'done') { await self.chrome.storage.local.remove('modelProgress'); return; }
        await self.chrome.storage.local.set({ modelProgress: { state, ts: Date.now(), ...extra } });
      } catch (_) { /* the progress line is a courtesy */ }
    }
    const running = new Map();
    function ensure(id, opts = {}) {
      // one download of a package at a time, in this page and across the extension's pages (Web Locks)
      if (running.has(id)) return running.get(id).then(() => {});
      const work = (async () => {
        const p = await pkgOf(id);
        const run = async () => {
          if (await has(id)) { if (opts.onProgress) opts.onProgress({ id, loaded: p.size, total: p.size, done: true }); return; }
          const cache = await cacheOpen();
          let done = 0, current = 0, source = null;
          const failed = [];
          const emit = () => {
            const event = { id, loaded: Math.min(done + current, p.size), total: p.size, source: source && source.id, label: source && source.label, failed: failed.length };
            try { if (opts.onProgress) opts.onProgress(event); } catch (_) { /* a listener never stops the download */ }
            if (Date.now() - lastPublished > 250) { lastPublished = Date.now(); publish('downloading', { id, name: p.label, loaded: event.loaded, total: p.size }); }
          };
          emit();
          for (const file of p.files) {
            const hit = await cache.match(key(id, p, file));
            if (hit && Number(hit.headers.get('content-length')) === file.size) { done += file.size; emit(); continue; }
            const slot = await fetchFile(id, p, file, (n, s, failedNow) => { current = failedNow ? 0 : n; source = s; emit(); }, opts.signal, failed);
            await cache.put(key(id, p, file), new (o.ResponseImpl || self.Response)(slot, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(file.size) } }));
            done += file.size; current = 0; emit();
          }
          if (opts.onProgress) opts.onProgress({ id, loaded: p.size, total: p.size, done: true });
          await publish('done');
        };
        const locks = self.navigator && self.navigator.locks;
        try {
          if (locks && !o.noLocks) await locks.request('ctp-model-' + id, run); else await run();
        } catch (e) {
          if (!(e && e.name === 'AbortError')) await publish('failed', { id, name: p.label });
          else await publish('done');
          throw e;
        }
      })();
      running.set(id, work);
      const clear = () => running.delete(id);
      work.then(clear, clear);
      return work;
    }
    async function remove(id) {
      const p = await pkgOf(id), cache = await cacheOpen();
      let n = 0;
      for (const file of p.files) if (await cache.delete(key(id, p, file))) n++;
      return n;
    }
    async function list() {
      const c = await catalog(), out = [];
      for (const [id, p] of Object.entries(c.packages)) out.push({ id, label: p.label, size: p.size, kept: await has(id) });
      return out;
    }
    return { ensure, has, bytes, remove, list, catalog, sources: o.sources, ModelError };
  }

  self.CTPModelsCreate = create;
  self.CTPModels = create();
  self.CTPModelError = ModelError;
})();
