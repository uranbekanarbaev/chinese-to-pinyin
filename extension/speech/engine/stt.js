import { SpeechEngineError, abortError } from "./errors.js";
import { WorkerClient, defaultWorkerFactory } from "./worker-client.js";
import { detectCapabilities, canRunStt } from "./capabilities.js";
/** Линейный ресемплинг в 16 кГц (для речи с микрофона 44,1/48 кГц этого достаточно; kit может ресемплировать сам и передать 16000). */
export function resampleTo16k(x, rate) {
    if (rate === 16000)
        return x;
    const ratio = rate / 16000, n = Math.floor(x.length / ratio), out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const p = i * ratio, i0 = Math.floor(p), i1 = Math.min(i0 + 1, x.length - 1), fr = p - i0;
        out[i] = x[i0] * (1 - fr) + x[i1] * fr;
    }
    return out;
}
export class SherpaSttEngine {
    id;
    ready = false;
    loading = null;
    client = null;
    sid = 0;
    active = null;
    info = null;
    o;
    constructor(o) { this.o = o; this.id = o.package ?? 'xasr-stream-480'; }
    isReady() { return this.ready; }
    load(opts = {}) {
        if (this.ready)
            return Promise.resolve();
        this.loading ??= this.doLoad(opts).catch((e) => { this.loading = null; throw e; });
        return this.loading;
    }
    async doLoad({ onProgress, signal }) {
        const caps = detectCapabilities();
        if (!canRunStt(caps))
            throw new SpeechEngineError('unsupported', 'WebAssembly SIMD, Worker или память не подходят');
        if (caps.deviceMemoryGB !== null && caps.deviceMemoryGB < (this.o.minDeviceMemoryGB ?? 2))
            throw new SpeechEngineError('insufficient-memory', 'Мало памяти');
        const part = await this.o.provider.fetchPackage(this.o.package ?? 'xasr-stream-480', { signal, onProgress });
        if (signal?.aborted)
            throw abortError();
        const workerUrl = this.o.workerBaseUrl + 'stt-online.worker.js';
        const client = new WorkerClient(workerUrl, this.o.workerFactory ?? defaultWorkerFactory);
        this.client = client;
        try {
            const wait = client.waitFor((m) => m.type === 'ready', { signal, errorMatch: (m) => m.stage === 'init', map: (m) => new SpeechEngineError('init-failed', 'Инициализация STT: ' + m.message, m) });
            client.post({ type: 'init', base: this.o.vendorBaseUrl + 'asr/', parts: [part] }, [part.blob]);
            const r = await wait;
            this.info = { totalMs: r.totalMs, wasmMs: r.wasmMs, initMs: r.initMs, heapBytes: r.heap };
            this.ready = true;
        }
        catch (e) {
            client.terminate();
            this.client = null;
            throw e;
        }
    }
    start(_opts) {
        if (!this.ready || !this.client)
            throw new SpeechEngineError('not-ready', 'Модель не загружена');
        this.active?.abandon(); // одна живая сессия на воркер
        const s = new SherpaSession(this.client, ++this.sid);
        this.active = s;
        return s;
    }
    dispose() {
        this.ready = false;
        this.loading = null;
        this.active?.abandon();
        this.active = null;
        if (this.client) {
            try {
                this.client.post({ type: 'dispose' });
            }
            catch { /* ignore */ }
            const c = this.client;
            setTimeout(() => c.terminate(), 50);
            this.client = null;
        }
    }
}
class SherpaSession {
    partial = [];
    final = [];
    off;
    stopped = false;
    abandoned = false;
    /** Статистика, которую воркер присылает при остановке (RTF, число декодирований и т. п.). */
    stats = {};
    c;
    sid;
    constructor(c, sid) {
        this.c = c;
        this.sid = sid;
        this.off = c.on((m) => {
            if (m.sid !== this.sid)
                return;
            if (m.type === 'partial')
                this.partial.forEach((f) => f(m.text));
            else if (m.type === 'final')
                this.final.forEach((f) => f(m.text));
        });
        c.post({ type: 'start', sid, endpoint: true });
    }
    push(samples, sampleRate) {
        if (this.stopped || this.abandoned || !this.c.alive)
            return;
        const x = sampleRate === 16000 ? samples.slice() : resampleTo16k(samples, sampleRate); // копия: буфер уйдёт в воркер
        this.c.post({ type: 'push', sid: this.sid, samples: x, sampleRate: 16000 }, [x.buffer]);
    }
    onPartial(cb) { this.partial.push(cb); }
    /** Вызывается для каждого завершённого фрагмента (пауза в речи или stop), не один раз за сессию. */
    onFinal(cb) { this.final.push(cb); }
    async stop() {
        if (this.stopped || this.abandoned)
            return '';
        this.stopped = true;
        try {
            const wait = this.c.waitFor((m) => m.type === 'stopped' && m.sid === this.sid, { errorMatch: (m) => m.sid === this.sid, map: (m) => new SpeechEngineError('stt-failed', m.message, m) });
            this.c.post({ type: 'stop', sid: this.sid });
            const r = await wait;
            this.stats = r.stats ?? {};
            return r.text;
        }
        finally {
            this.off();
        }
    }
    abandon() { this.abandoned = true; this.off(); }
}
