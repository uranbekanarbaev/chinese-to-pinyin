import { SpeechEngineError, abortError } from "./errors.js";
import { WorkerClient, defaultWorkerFactory } from "./worker-client.js";
import { detectCapabilities } from "./capabilities.js";
const PKG = { melo: 'melo-zh_en', matcha: 'matcha-baker', 'piper-zh': 'tts-zh', 'piper-en': 'tts-en' };
export class SherpaTtsEngine {
    id;
    ready = false;
    loading = null;
    client = null;
    seq = 0;
    chain = Promise.resolve();
    disposed = false;
    /** Данные последней инициализации (время старта, куча WASM) для диагностики и аналитики. */
    info = null;
    o;
    constructor(o) { this.o = o; this.id = o.model; }
    isReady() { return this.ready; }
    load(opts = {}) {
        if (this.ready)
            return Promise.resolve();
        if (this.disposed)
            return Promise.reject(new SpeechEngineError('disposed', 'Движок освобождён'));
        // повторный load во время загрузки разделяет один промис (прогресс второго вызова получает только первый)
        this.loading ??= this.doLoad(opts).catch((e) => { this.loading = null; throw e; });
        return this.loading;
    }
    async doLoad({ onProgress, signal }) {
        const caps = detectCapabilities();
        if (!caps.wasm || !caps.worker)
            throw new SpeechEngineError('unsupported', 'Нет WebAssembly или Web Worker');
        const need = this.o.minDeviceMemoryGB ?? (this.o.model === 'melo' ? 8 : this.o.model.startsWith('piper') ? 1 : 2);
        if (caps.deviceMemoryGB !== null && caps.deviceMemoryGB < need)
            throw new SpeechEngineError('insufficient-memory', `deviceMemory ${caps.deviceMemoryGB} ГБ < ${need} ГБ`);
        const part = await this.o.provider.fetchPackage(PKG[this.o.model], { onProgress, signal });
        if (signal?.aborted)
            throw abortError();
        const client = new WorkerClient(this.o.workerUrl, this.o.workerFactory ?? defaultWorkerFactory);
        this.client = client;
        try {
            const wait = client.waitFor((m) => m.type === 'ready', { signal, errorMatch: (m) => m.stage === 'init', map: (m) => new SpeechEngineError('init-failed', 'Инициализация TTS: ' + m.message, m) });
            client.post({ type: 'init', base: this.o.wasmBaseUrl, model: this.o.model, parts: [part] }, [part.blob]);
            const r = await wait;
            this.info = { sampleRate: r.sampleRate, totalMs: r.totalMs, wasmMs: r.wasmMs, initMs: r.initMs, heapBytes: r.heap };
            this.ready = true;
        }
        catch (e) {
            client.terminate();
            this.client = null;
            throw e;
        }
    }
    synthesize(text, opts = {}) {
        if (!this.ready || !this.client)
            return Promise.reject(new SpeechEngineError('not-ready', 'Модель не загружена'));
        const { signal } = opts;
        const speed = opts.speed ?? 1;
        // WASM-синтез синхронный и не прерывается: задачи идут по очереди, отменённая в очереди не стартует, отменённая на ходу выбрасывается по готовности
        const run = async () => {
            if (signal?.aborted)
                throw abortError();
            const client = this.client;
            if (!client)
                throw new SpeechEngineError('disposed', 'Движок освобождён');
            const id = ++this.seq;
            const wait = client.waitFor((m) => m.type === 'audio' && m.id === id, { signal, errorMatch: (m) => m.id === id, map: (m) => new SpeechEngineError('synth-failed', m.message, m) });
            client.post({ type: 'synth', id, text, speed });
            const a = await wait;
            return { samples: a.samples, sampleRate: a.sampleRate };
        };
        const p = this.chain.then(run, run);
        this.chain = p.catch(() => { });
        return p;
    }
    dispose() {
        this.disposed = true;
        this.ready = false;
        this.loading = null;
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
