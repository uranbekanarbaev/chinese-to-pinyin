import { SpeechEngineError, abortError } from "./errors.js";
export const defaultWorkerFactory = (url) => new Worker(url);
/** Тонкий RPC поверх postMessage: ждём сообщение нужного типа/идентификатора, ошибки воркера превращаем в исключения. */
export class WorkerClient {
    w;
    handlers = new Set();
    dead = null;
    constructor(url, factory = defaultWorkerFactory) {
        this.w = factory(url);
        this.w.onmessage = (e) => { for (const h of [...this.handlers])
            h(e.data); };
        this.w.onerror = (e) => this.fail(new SpeechEngineError('init-failed', 'Ошибка воркера: ' + (e.message ?? 'unknown')));
    }
    get alive() { return !!this.w && !this.dead; }
    post(msg, transfer = []) {
        if (!this.w || this.dead)
            throw this.dead ?? new SpeechEngineError('disposed', 'Воркер остановлен');
        this.w.postMessage(msg, transfer);
    }
    on(h) { this.handlers.add(h); return () => this.handlers.delete(h); }
    /** Ждёт первое сообщение, для которого match вернул true. Сообщение type:'error' с тем же ключом отклоняет промис. */
    waitFor(match, opts = {}) {
        return new Promise((resolve, reject) => {
            if (this.dead)
                return reject(this.dead);
            if (opts.signal?.aborted)
                return reject(abortError());
            const cleanup = () => { this.handlers.delete(h); this.failers.delete(f); opts.signal?.removeEventListener('abort', onAbort); };
            const h = (m) => {
                if (m.type === 'error' && (!opts.errorMatch || opts.errorMatch(m))) {
                    cleanup();
                    reject(opts.map ? opts.map(m) : new SpeechEngineError('init-failed', m.message, m));
                }
                else if (match(m)) {
                    cleanup();
                    resolve(m);
                }
            };
            const f = (e) => { cleanup(); reject(e); };
            const onAbort = () => { cleanup(); reject(abortError()); };
            this.handlers.add(h);
            this.failers.add(f);
            opts.signal?.addEventListener('abort', onAbort, { once: true });
        });
    }
    failers = new Set();
    fail(e) { this.dead = e; for (const f of [...this.failers])
        f(e); }
    terminate() {
        if (this.w) {
            try {
                this.w.terminate();
            }
            catch { /* ignore */ }
        }
        this.w = null;
        this.dead = this.dead ?? new SpeechEngineError('disposed', 'Движок освобождён');
        for (const f of [...this.failers])
            f(this.dead);
        this.handlers.clear();
    }
}
