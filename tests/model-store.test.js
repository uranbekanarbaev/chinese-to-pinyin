/** lib/model-store.js: the models are data, downloaded once on first use from the first source that answers, every file checked against the
    size and sha256 of the catalog that is inside the package; nothing is kept that does not match. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const digest = async bytes => crypto.createHash('sha256').update(Buffer.from(bytes)).digest();   // jsdom has no crypto.subtle

const A = Buffer.from('model-a-'.repeat(50)), B = Buffer.from('lexicon-b'.repeat(30));
const catalog = { schema: 1, packages: { demo: { label: 'Demo model', version: 1, size: A.length + B.length, files: [
  { path: 'a.bin', size: A.length, sha256: sha(A), upstream: 'https://firefox-settings-attachments.cdn.mozilla.net/x/a.bin' },
  { path: 'b.txt', size: B.length, sha256: sha(B) } ] } } };

class FakeResponse { constructor(body, init = {}) { this.body = body; this.status = init.status || 200; const h = init.headers || {}; this.headers = { get: k => h[k.toLowerCase()] ?? h[k] ?? null }; } async arrayBuffer() { return (this.body.buffer || this.body).slice(this.body.byteOffset || 0, (this.body.byteOffset || 0) + this.body.length); } }
function fakeCache() {
  const map = new Map();
  return { map, storage: { open: async () => ({ match: async k => map.get(k), put: async (k, r) => { map.set(k, r); }, delete: async k => map.delete(k) }) } };
}
// a file served in pieces; `breakAt`: the connection drops after that many bytes (a later request with Range continues)
function reply(buffer, { status = 200, breakAt } = {}) {
  const ok = status >= 200 && status < 300;
  const bytes = new Uint8Array(buffer);
  return { ok, status, body: ok ? { getReader() { let i = 0, dropped = false; return { read: async () => {
    const end = breakAt != null && !dropped ? Math.min(breakAt, bytes.length) : bytes.length;
    if (i >= end) { if (breakAt != null && !dropped && i < bytes.length) { dropped = true; return { done: true }; } return { done: true }; }
    const piece = bytes.slice(i, Math.min(i + 64, end)); i += piece.length; return { done: false, value: piece };
  } }; } } : null };
}
function setup(routes, extra = {}) {
  const cache = fakeCache(), calls = [], published = {};
  global.self.chrome = { storage: { local: { set: async o => Object.assign(published, o), remove: async k => { delete published[k]; }, get: async () => ({}) } } };
  const store = self.CTPModelsCreate({ catalog, cacheStorage: cache.storage, ResponseImpl: FakeResponse, digest, noLocks: true, retryDelayMs: 1, stallMs: 500, connectMs: 500,
    sources: [{ id: 'one', label: 'One', base: 'https://one.test' }, { id: 'two', label: 'Two', base: 'https://two.test' }, { id: 'three', label: 'Three', base: 'https://three.test', maxSize: 100 }],
    fetchImpl: async (url, init = {}) => { calls.push({ url, range: init.headers && init.headers.Range }); return routes(url, init); },
    preferred: { value: null, get() { return this.value; }, set(v) { this.value = v; } }, ...extra });
  return { store, calls, published, cache };
}
beforeAll(() => { jest.resetModules(); require('../extension/lib/model-store.js'); });
afterEach(() => { delete self.chrome; });

const serve = (map) => (url, init) => { const key = Object.keys(map).find(k => url.endsWith(k)); if (!key) return reply(Buffer.alloc(0), { status: 404 }); const value = map[key]; return typeof value === 'function' ? value(url, init) : reply(value); };

describe('downloading', () => {
  test('first use downloads every file of the package from the first source, keeps them, and later uses need nothing', async () => {
    const { store, calls } = setup(serve({ 'one.test/demo/1/a.bin': A, 'one.test/demo/1/b.txt': B }));
    expect(await store.has('demo')).toBe(false);
    const progress = [];
    await store.ensure('demo', { onProgress: p => progress.push(p) });
    expect(await store.has('demo')).toBe(true);
    expect(Buffer.from(await store.bytes('demo', 'a.bin')).equals(A)).toBe(true);
    expect(calls.map(c => c.url)).toEqual(['https://one.test/demo/1/a.bin', 'https://one.test/demo/1/b.txt']);
    expect(progress[progress.length - 1]).toMatchObject({ done: true, loaded: A.length + B.length, total: A.length + B.length });
    const before = calls.length;
    await store.ensure('demo');
    expect(calls.length).toBe(before);
  });
  test('a source that fails (HTTP 500, not found) is skipped for the next, and the one that worked is tried first the next time', async () => {
    const { store, calls } = setup(serve({ 'two.test/demo/1/a.bin': A, 'two.test/demo/1/b.txt': B, 'one.test/demo/1/a.bin': () => reply(Buffer.alloc(0), { status: 500 }) }));
    await store.ensure('demo');
    expect(calls.some(c => c.url.startsWith('https://two.test/demo/1/a.bin'))).toBe(true);
    const { store: next, calls: calls2 } = setup(serve({ 'two.test/demo/1/a.bin': A, 'two.test/demo/1/b.txt': B }), { preferred: { get: () => 'two', set() {} } });
    await next.ensure('demo');
    expect(calls2[0].url).toBe('https://two.test/demo/1/a.bin');
  });
  test('bytes that are not the listed file (a server that was changed, a captive page) are never kept: the next source is used', async () => {
    const evil = Buffer.alloc(A.length, 1);
    const { store, cache } = setup(serve({ 'one.test/demo/1/a.bin': evil, 'two.test/demo/1/a.bin': A, 'one.test/demo/1/b.txt': B }));
    await store.ensure('demo');
    expect(Buffer.from(await store.bytes('demo', 'a.bin')).equals(A)).toBe(true);
    expect([...cache.map.values()].some(r => Buffer.from(r.body).equals(evil))).toBe(false);
  });
  test('a connection that drops is continued from the same place with Range', async () => {
    let first = true;
    const { store, calls } = setup(serve({
      'one.test/demo/1/a.bin': (url, init) => { if (first) { first = false; return reply(A, { breakAt: 100 }); } const from = Number(/bytes=(\d+)-/.exec(init.headers.Range)[1]); return { ...reply(A.subarray(from)), status: 206 }; },
      'one.test/demo/1/b.txt': B }));
    await store.ensure('demo');
    expect(calls.filter(c => c.range).map(c => c.range)).toEqual([`bytes=100-${A.length - 1}`]);
    expect(Buffer.from(await store.bytes('demo', 'a.bin')).equals(A)).toBe(true);
  });
  test('when no source answers it rejects, says so in storage.local.modelProgress, and keeps nothing half done', async () => {
    const { store, published } = setup(serve({}));
    await expect(store.ensure('demo')).rejects.toMatchObject({ name: 'ModelError', code: 'network' });
    expect(published.modelProgress).toMatchObject({ state: 'failed', id: 'demo', name: 'Demo model' });
    expect(await store.has('demo')).toBe(false);
  });
  test('the progress line is published while it runs and removed when it is done', async () => {
    const { store, published } = setup(serve({ 'one.test/demo/1/a.bin': A, 'one.test/demo/1/b.txt': B }));
    const seen = [];
    const original = global.self.chrome.storage.local.set;
    global.self.chrome.storage.local.set = async o => { seen.push(o.modelProgress && o.modelProgress.state); return original(o); };
    await store.ensure('demo');
    expect(seen).toContain('downloading');
    expect(published.modelProgress).toBeUndefined();
  });
  test('two requests for the same package are one download', async () => {
    const { store, calls } = setup(serve({ 'one.test/demo/1/a.bin': A, 'one.test/demo/1/b.txt': B }));
    await Promise.all([store.ensure('demo'), store.ensure('demo'), store.ensure('demo')]);
    expect(calls.filter(c => c.url.endsWith('a.bin'))).toHaveLength(1);
  });
  test('a file kept earlier is not fetched again when the package is finished later', async () => {
    const { store, calls } = setup(serve({ 'one.test/demo/1/a.bin': A, 'one.test/demo/1/b.txt': () => reply(Buffer.alloc(0), { status: 500 }), 'two.test/demo/1/b.txt': () => reply(Buffer.alloc(0), { status: 500 }) }));
    await expect(store.ensure('demo')).rejects.toBeTruthy();
    const n = calls.filter(c => c.url.endsWith('a.bin')).length;
    expect(n).toBe(1);
  });
  test('remove() deletes the package', async () => {
    const { store } = setup(serve({ 'one.test/demo/1/a.bin': A, 'one.test/demo/1/b.txt': B }));
    await store.ensure('demo');
    expect(await store.remove('demo')).toBe(2);
    expect(await store.has('demo')).toBe(false);
    await expect(store.bytes('demo', 'a.bin')).rejects.toMatchObject({ code: 'missing' });
  });
  test('an unknown package is an error, not a download', async () => {
    const { store } = setup(serve({}));
    await expect(store.ensure('nope')).rejects.toMatchObject({ code: 'catalog' });
  });
  test('list() tells what there is and what is kept', async () => {
    const { store } = setup(serve({ 'one.test/demo/1/a.bin': A, 'one.test/demo/1/b.txt': B }));
    expect(await store.list()).toEqual([{ id: 'demo', label: 'Demo model', size: A.length + B.length, kept: false }]);
    await store.ensure('demo');
    expect((await store.list())[0].kept).toBe(true);
  });
});

describe('where the files may come from', () => {
  test('a source with a size limit (jsDelivr: 20 MB) is not asked for bigger files; the original at Mozilla is the last resort, other hosts never', async () => {
    const calls = [];
    const big = { schema: 1, packages: { p: { label: 'P', version: 2, size: 10, files: [{ path: 'm.bin', size: 10, sha256: 'x'.repeat(64), upstream: 'https://firefox-settings-attachments.cdn.mozilla.net/m.bin' }, { path: 'e.bin', size: 10, sha256: 'y'.repeat(64), upstream: 'https://evil.example/e.bin' }] } } };
    global.self.chrome = { storage: { local: { set: async () => {}, remove: async () => {} } } };
    const c = fakeCache();
    const store = self.CTPModelsCreate({ catalog: big, cacheStorage: c.storage, ResponseImpl: FakeResponse, digest, noLocks: true, retries: 0, preferred: { get: () => null, set() {} },
      sources: [{ id: 'one', base: 'https://one.test' }, { id: 'cdn', base: 'https://cdn.test', maxSize: 5 }], fetchImpl: async url => { calls.push(url); return reply(Buffer.alloc(0), { status: 404 }); } });
    await expect(store.ensure('p')).rejects.toBeTruthy();
    expect(calls).toEqual(['https://one.test/p/2/m.bin', 'https://firefox-settings-attachments.cdn.mozilla.net/m.bin']);
  });
  test('the real sources: Cloudflare (own domain), GitHub, jsDelivr — in that order, with the layout <package>/<version>/<file>', () => {
    const code = read('extension/lib/model-store.js');
    const hosts = [...code.matchAll(/base: '(https:\/\/[^']+)'/g)].map(m => m[1]);
    expect(hosts).toEqual(['https://models.pinyinconvert.com', 'https://raw.githubusercontent.com/uranbekanarbaev/chinese-to-pinyin-models/main', 'https://cdn.jsdelivr.net/gh/uranbekanarbaev/chinese-to-pinyin-models@main']);
  });
});

describe('the package and its catalog', () => {
  const real = JSON.parse(read('extension/models/catalog.json'));
  test('the catalog lists translation (both ways), text in pictures and the voice, every file with size and sha256', () => {
    expect(Object.keys(real.packages).sort()).toEqual(['ocr', 'translate-enzh', 'translate-zhen', 'voice-xiaoya']);
    for (const [id, p] of Object.entries(real.packages)) {
      expect(p.version).toBeGreaterThanOrEqual(1);
      expect(p.size).toBe(p.files.reduce((a, f) => a + f.size, 0));
      for (const f of p.files) { expect(f.sha256).toMatch(/^[0-9a-f]{64}$/); expect(f.size).toBeGreaterThan(0); }
    }
  });
  test('no model is inside the package (only the engines are)', () => {
    for (const dir of ['extension', 'extension-edge', 'extension-firefox']) for (const heavy of ['translate/models', 'ocr/models', 'speech/models']) expect(fs.existsSync(path.join(root, dir, heavy))).toBe(false);
    const size = d => fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
    expect(size(path.join(root, 'extension'))).toBeLessThan(60 * 1048576);
  });
  test('the models of the mirror on this computer (models-src/, when it is there) are the listed ones', () => {
    for (const [id, p] of Object.entries(real.packages)) for (const f of p.files) {
      const file = path.join(root, 'models-src', id, f.path);
      if (fs.existsSync(file)) { expect(fs.statSync(file).size).toBe(f.size); expect(sha(fs.readFileSync(file))).toBe(f.sha256); }
    }
  });
  test('every page and worker that reads a model has the store (and the engines are packaged, not downloaded)', () => {
    for (const f of ['popup-v2.html', 'reader.html', 'ocr/host.html']) expect(read('extension/' + f)).toContain('model-store.js');
    expect(read('extension/translate/worker.js')).toContain("importScripts('bergamot.js', '../lib/model-store.js')");
    expect(read('extension/ocr/ocr.worker.js')).toContain('../lib/model-store.js');
    for (const f of ['translate/bergamot.wasm', 'ocr/vendor/ort-wasm-simd-threaded.wasm', 'speech/vendor/tts/sherpa-onnx-wasm-main-tts.wasm']) expect(fs.existsSync(path.join(root, 'extension', f))).toBe(true);
  });
  test('the downloader never runs what it downloads (no eval, no Function, no script injection, no importScripts of a model)', () => {
    const code = read('extension/lib/model-store.js').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/\beval\s*\(|new Function|importScripts|createElement\(['"]script|\.src\s*=/);
  });
});
