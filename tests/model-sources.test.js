/** The model download (extension/speech/engine/model-store.js): several sources in turn, checked pieces, silent networks given up on. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const source = fs.readFileSync(path.join(__dirname, '..', 'extension', 'speech', 'engine', 'model-store.js'), 'utf8')
  .replace(/^import .*$/gm, '').replace(/export class/, 'class');
class SpeechEngineError extends Error { constructor(code, message, detail) { super(message); this.code = code; this.detail = detail; } }
const abortError = () => { const e = new Error('Aborted'); e.name = 'AbortError'; return e; };
if (!globalThis.crypto || !globalThis.crypto.subtle) Object.defineProperty(globalThis, 'crypto', { value: crypto.webcrypto, configurable: true });
class Request { constructor(url) { this.url = url; } }
class Response { constructor(buffer) { this.buffer = buffer; } async arrayBuffer() { return this.buffer; } }
const CacheModelProvider = new Function('SpeechEngineError', 'abortError', 'Request', 'Response', source + '; return CacheModelProvider;')(SpeechEngineError, abortError, Request, Response);

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const DATA = Buffer.from('0123456789abcdefghij');
const MANIFEST = { schema: 1, packages: { pkg: { version: '1', size: DATA.length, files: [{ path: 'a.bin', offset: 0, size: DATA.length, sha256: sha(DATA) }], chunks: [{ name: '000.bin', size: DATA.length, sha256: sha(DATA) }] } } };

const respond = body => ({ ok: true, status: 200, body: null, json: async () => JSON.parse(body.toString()), clone() { return this; }, arrayBuffer: async () => new Uint8Array(body).buffer });
const fail = status => ({ ok: false, status });
const memoryCache = () => { const m = new Map(); return { open: async () => ({ match: async r => m.get(r.url || r), put: async (r, v) => { m.set(r.url || r, v); }, delete: async r => m.delete(r.url || r), keys: async () => [...m.keys()].map(url => ({ url })) }) }; };
const make = (routes, extra = {}) => {
  const calls = [];
  const events = [];
  const provider = new CacheModelProvider({
    sources: [{ id: 'a', label: 'A', base: 'https://a.test/models' }, { id: 'b', label: 'B', base: 'https://b.test/models' }, { id: 'c', label: 'C', base: 'https://c.test/models' }],
    fetchImpl: async url => { calls.push(url); const route = routes[new URL(url).host]; if (!route) throw new Error('network down'); return route(url); },
    cacheStorage: memoryCache(), retryDelayMs: 1, retries: 1, onEvent: e => events.push(e), ...extra,
  });
  return { provider, calls, events };
};
const good = url => respond(url.endsWith('manifest.json') ? Buffer.from(JSON.stringify(MANIFEST)) : DATA);

test('the first source that answers is used and remembered', async () => {
  let kept = null;
  const { provider, calls } = make({ 'a.test': good }, { setPreferred: id => { kept = id; } });
  const result = await provider.fetchPackage('pkg');
  expect(Buffer.from(result.blob).toString()).toBe(DATA.toString());
  expect(calls.every(url => url.startsWith('https://a.test'))).toBe(true);
  expect(kept).toBe('a');
});

test('an unreachable or blocked source is skipped for the next one, for the manifest and for the pieces', async () => {
  const { provider, calls, events } = make({ 'b.test': good });      // a.test: network down
  const result = await provider.fetchPackage('pkg');
  expect(Buffer.from(result.blob).toString()).toBe(DATA.toString());
  expect(calls.some(url => url.startsWith('https://a.test'))).toBe(true);
  expect(calls.filter(url => url.startsWith('https://b.test')).length).toBeGreaterThan(0);
  expect(events.some(e => e.type === 'failed' && e.source.id === 'a')).toBe(true);
  expect(events.some(e => e.type === 'ok' && e.source.id === 'b')).toBe(true);
});

test('a source that sends wrong bytes is not trusted: the sha256 of the piece decides and the next source is tried', async () => {
  const bad = url => (url.endsWith('manifest.json') ? good(url) : respond(Buffer.from('XXXXXXXXXXXXXXXXXXXX')));
  const { provider, events } = make({ 'a.test': bad, 'c.test': good });
  const result = await provider.fetchPackage('pkg');
  expect(Buffer.from(result.blob).toString()).toBe(DATA.toString());
  expect(events.find(e => e.type === 'failed' && e.source.id === 'a').reason).toMatch(/sha256/);
  expect(events.some(e => e.type === 'ok' && e.source.id === 'c')).toBe(true);
});

test('a piece fetched from a mirror is found in the cache afterwards under the main name, with no network', async () => {
  const { provider } = make({ 'b.test': good });
  await provider.fetchPackage('pkg');
  provider.manifest = null;
  const offline = new CacheModelProvider({ sources: provider.sources, fetchImpl: async () => { throw new Error('offline'); }, cacheStorage: provider.o.cacheStorage, retries: 0, retryDelayMs: 1 });
  const again = await offline.fetchPackage('pkg');
  expect(Buffer.from(again.blob).toString()).toBe(DATA.toString());
});

test('with every source failing, the error says so', async () => {
  const { provider } = make({ 'a.test': () => fail(503), 'b.test': () => fail(404), 'c.test': () => fail(403) });
  await expect(provider.fetchPackage('pkg')).rejects.toThrow(/manifest/i);
});

test('a network that goes silent is given up on after the stall time, and the next source takes over', async () => {
  const hang = (url, init) => new Promise((resolve, reject) => init && init.signal && init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }));
  const calls = [];
  const provider = new CacheModelProvider({
    sources: [{ id: 'a', label: 'A', base: 'https://a.test/models' }, { id: 'b', label: 'B', base: 'https://b.test/models' }],
    fetchImpl: (url, init) => { calls.push(url); return new URL(url).host === 'a.test' ? hang(url, init) : Promise.resolve(good(url)); },
    cacheStorage: memoryCache(), retries: 0, retryDelayMs: 1, connectMs: 60, stallMs: 60,
  });
  const result = await provider.fetchPackage('pkg');
  expect(Buffer.from(result.blob).toString()).toBe(DATA.toString());
  expect(calls[0]).toContain('a.test');
});

test('the source that worked last time is tried first', async () => {
  const { provider } = make({ 'b.test': good }, { getPreferred: () => 'b' });
  expect(provider.order()[0]).toBe(1);
});
