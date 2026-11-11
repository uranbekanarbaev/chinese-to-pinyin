import { SpeechEngineError, abortError } from "./errors.js";
async function sha256Hex(buf) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle)
        throw new SpeechEngineError('storage', 'crypto.subtle недоступен (нужен https или localhost)');
    const d = new Uint8Array(await subtle.digest('SHA-256', buf));
    let s = '';
    for (const b of d)
        s += b.toString(16).padStart(2, '0');
    return s;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export class CacheModelProvider {
    o;
    manifest;
    sources;
    good = 0;
    /**
     * Модели лежат на нескольких зеркалах с одинаковой раскладкой (`<base>/manifest.json`, `<base>/<пакет>/<версия>/<кусок>`).
     * Первый источник — главный: по нему же называются записи в кеше, поэтому кусок, скачанный с любого зеркала, потом находится
     * в кеше как свой. Целостность держит sha256 каждого куска из манифеста — зеркалу доверять не нужно.
     * Options: sources [{id,label,base}], stallMs (молчание сети до отказа от источника), connectMs, retries (на источник),
     * onEvent({type:'try'|'failed'|'ok', source, index, total, reason}), getPreferred(): id, setPreferred(id).
     */
    constructor(o) {
        this.o = { cacheName: 'sherpa-speech-models-v1', retries: 2, verifyCached: false, retryDelayMs: 600, stallMs: 15000, connectMs: 12000, ...o };
        const list = o.sources && o.sources.length ? o.sources : [{ id: 'main', label: 'main', base: o.baseUrl ?? o.manifestUrl.replace(/\/[^/]*$/, '') }];
        this.sources = list.map((x) => ({ ...x, base: x.base.replace(/\/+$/, '') }));
        this.o.manifestUrl = o.manifestUrl ?? this.sources[0].base + '/manifest.json';
        let preferred = null;
        try {
            preferred = o.getPreferred?.();
        }
        catch { /* нет хранилища: начинаем с первого */ }
        const at = this.sources.findIndex((x) => x.id === preferred);
        this.good = at > 0 ? at : 0;
    }
    emit(e) {
        try {
            this.o.onEvent?.(e);
        }
        catch { /* уведомление не должно ломать загрузку */ }
    }
    /** Порядок обхода: сначала тот, что работал в прошлый раз, затем остальные по кругу. */
    order() {
        return this.sources.map((_, i) => (this.good + i) % this.sources.length);
    }
    rememberGood(i) {
        this.good = i;
        try {
            this.o.setPreferred?.(this.sources[i].id);
        }
        catch { /* необязательно */ }
    }
    get f() { return this.o.fetchImpl ?? globalThis.fetch.bind(globalThis); }
    async cache() {
        const cs = this.o.cacheStorage ?? globalThis.caches;
        if (!cs)
            return null;
        try {
            return await cs.open(this.o.cacheName);
        }
        catch {
            return null;
        }
    }
    /** Ключ куска в кеше (по главному источнику). */
    chunkUrl(name, pkg, pkgName) {
        return `${this.sources[0].base}/${pkgName}/${pkg.version}/${name}`;
    }
    sourceUrl(i, name, pkg, pkgName) {
        return `${this.sources[i].base}/${pkgName}/${pkg.version}/${name}`;
    }
    /** fetch с отказом, если ответ не начался за connectMs. */
    async fetchWithin(url, init, signal) {
        const ctl = new AbortController();
        const onAbort = () => ctl.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        let late = false;
        const timer = setTimeout(() => { late = true; ctl.abort(); }, this.o.connectMs);
        try {
            return await this.f(url, { ...init, signal: ctl.signal });
        }
        catch (e) {
            if (late && !signal?.aborted)
                throw new SpeechEngineError('network', 'Нет ответа: ' + url, e);
            throw e;
        }
        finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
        }
    }
    async getManifest(signal) {
        if (this.manifest)
            return this.manifest;
        const cache = await this.cache();
        const req = new Request(this.o.manifestUrl);
        let lastError;
        for (const i of this.order()) {
            const url = this.sources[i].base + '/manifest.json';
            try {
                const r = await this.fetchWithin(url, { cache: 'no-cache' }, signal);
                if (!r.ok)
                    throw new Error('HTTP ' + r.status);
                const copy = r.clone();
                const parsed = (await r.json());
                if (parsed.schema !== 1)
                    throw new Error('schema ' + parsed.schema);
                this.manifest = parsed;
                this.rememberGood(i);
                if (cache)
                    cache.put(req, copy).catch(() => { });
                break;
            }
            catch (e) {
                if (e.name === 'AbortError' && signal?.aborted)
                    throw e;
                lastError = e;
                this.emit({ type: 'failed', source: this.sources[i], index: i, total: this.sources.length, reason: String(e.message ?? e) });
            }
        }
        if (!this.manifest) {
            const hit = cache ? await cache.match(req) : undefined; // офлайн или все зеркала недоступны: берём прошлый манифест
            if (!hit)
                throw new SpeechEngineError('manifest', 'Не удалось получить manifest.json ни с одного источника', lastError);
            this.manifest = (await hit.json());
        }
        if (this.manifest.schema !== 1)
            throw new SpeechEngineError('manifest', 'Неизвестная версия манифеста: ' + this.manifest.schema);
        return this.manifest;
    }
    async isCached(pkgName) {
        const cache = await this.cache();
        if (!cache)
            return false;
        const pkg = (await this.getManifest()).packages[pkgName];
        if (!pkg)
            return false;
        for (const c of pkg.chunks)
            if (!(await cache.match(this.chunkUrl(c.name, pkg, pkgName))))
                return false;
        return true;
    }
    /** Удаляет кеш пакетов (кнопка «Удалить скачанные модели»). Возвращает число удалённых кусков. */
    async remove(pkgName) {
        const cache = await this.cache();
        if (!cache)
            return 0;
        let n = 0;
        const man = this.manifest ?? await this.getManifest().catch(() => undefined);
        for (const k of await cache.keys()) {
            const u = k.url;
            if (u === new Request(this.o.manifestUrl).url)
                continue;
            if (pkgName && man && !u.includes(`/${pkgName}/`))
                continue;
            if (await cache.delete(k))
                n++;
        }
        return n;
    }
    async fetchPackage(pkgName, opts = {}) {
        const { signal, onProgress } = opts;
        const man = await this.getManifest(signal);
        const pkg = man.packages[pkgName];
        if (!pkg)
            throw new SpeechEngineError('manifest', `В манифесте нет пакета ${pkgName}`);
        const cache = await this.cache();
        const blob = new Uint8Array(pkg.size);
        let done = 0;
        const report = (extra = 0) => onProgress?.({ loaded: Math.min(done + extra, pkg.size), total: pkg.size });
        let off = 0;
        report();
        for (const c of pkg.chunks) {
            if (signal?.aborted)
                throw abortError();
            const url = this.chunkUrl(c.name, pkg, pkgName);
            const slot = blob.subarray(off, off + c.size);
            const hit = cache ? await cache.match(url) : undefined;
            let ok = false;
            if (hit) {
                const b = new Uint8Array(await hit.arrayBuffer());
                if (b.length === c.size && (!this.o.verifyCached || (await sha256Hex(b)) === c.sha256)) {
                    slot.set(b);
                    ok = true;
                }
                else if (cache)
                    await cache.delete(url); // битый кусок в кеше: перекачать
            }
            if (!ok) {
                await this.fetchChunk(pkgName, pkg, c, slot, (n) => report(n), signal);
                if (cache) {
                    try {
                        await cache.put(url, new Response(slot.slice().buffer, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(c.size) } }));
                    }
                    catch (e) { /* кеш переполнен или запрещён: работаем без него, но модель в памяти есть */ }
                }
            }
            done += c.size;
            off += c.size;
            report();
        }
        return { blob: blob.buffer, files: pkg.files };
    }
    /** Один кусок: источники по очереди, пока не придут байты с верным sha256. */
    async fetchChunk(pkgName, pkg, c, slot, progress, signal) {
        let lastError;
        const total = this.sources.length;
        for (const i of this.order()) {
            const source = this.sources[i];
            this.emit({ type: 'try', source, index: i, total, name: c.name });
            try {
                await this.download(this.sourceUrl(i, c.name, pkg, pkgName), c.size, slot, progress, signal);
                if ((await sha256Hex(slot)) !== c.sha256)
                    throw new SpeechEngineError('checksum', `sha256 не совпал: ${pkgName}/${c.name} (${source.id})`);
                this.rememberGood(i);
                this.emit({ type: 'ok', source, index: i, total });
                return;
            }
            catch (e) {
                if (e.name === 'AbortError' && signal?.aborted)
                    throw e;
                lastError = e;
                this.emit({ type: 'failed', source, index: i, total, reason: String(e.message ?? e) });
            }
        }
        throw lastError instanceof SpeechEngineError ? lastError : new SpeechEngineError('network', 'Не удалось скачать ни с одного источника', lastError);
    }
    /** Качает один кусок в slot; при обрыве докачивает по Range с того же места; молчание сети дольше stallMs — обрыв. */
    async download(url, size, slot, progress, signal) {
        let got = 0, attempt = 0;
        for (;;) {
            if (signal?.aborted)
                throw abortError();
            const ctl = new AbortController();
            const onAbort = () => ctl.abort();
            signal?.addEventListener('abort', onAbort, { once: true });
            let stalled = false, timer;
            const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; ctl.abort(); }, this.o.stallMs); };
            try {
                const headers = got > 0 ? { Range: `bytes=${got}-${size - 1}` } : {};
                arm();
                const r = await this.f(url, { signal: ctl.signal, headers });
                if (!r.ok)
                    throw new SpeechEngineError('network', `HTTP ${r.status} ${url}`);
                if (got > 0 && r.status !== 206)
                    got = 0; // сервер не умеет Range: с начала
                if (!r.body) {
                    const b = new Uint8Array(await r.arrayBuffer());
                    slot.set(b.subarray(0, size), 0);
                    got = Math.min(b.length, size);
                    progress(got);
                }
                else {
                    const rd = r.body.getReader();
                    for (;;) {
                        const { done, value } = await rd.read();
                        if (done)
                            break;
                        arm();
                        if (got + value.length > size)
                            throw new SpeechEngineError('network', 'Кусок длиннее ожидаемого: ' + url);
                        slot.set(value, got);
                        got += value.length;
                        progress(got);
                    }
                }
                if (got === size)
                    return;
                throw new SpeechEngineError('network', `Кусок оборван: ${got}/${size}`);
            }
            catch (e) {
                if (stalled)
                    e = new SpeechEngineError('network', 'Сеть молчит: ' + url, e);
                else if (e.name === 'AbortError')
                    throw e;
                if (++attempt > this.o.retries)
                    throw e instanceof SpeechEngineError ? e : new SpeechEngineError('network', String(e.message ?? e), e);
                await sleep(this.o.retryDelayMs * attempt);
            }
            finally {
                clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
            }
        }
    }
}
