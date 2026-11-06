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
    constructor(o) {
        this.o = { cacheName: 'sherpa-speech-models-v1', retries: 4, verifyCached: false, retryDelayMs: 600, ...o };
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
    chunkUrl(name, pkg, pkgName) {
        const base = this.o.baseUrl ?? this.o.manifestUrl.replace(/\/[^/]*$/, '');
        return `${base}/${pkgName}/${pkg.version}/${name}`;
    }
    async getManifest(signal) {
        if (this.manifest)
            return this.manifest;
        const cache = await this.cache();
        const req = new Request(this.o.manifestUrl);
        try {
            const r = await this.f(this.o.manifestUrl, { signal, cache: 'no-cache' });
            if (!r.ok)
                throw new Error('HTTP ' + r.status);
            const copy = r.clone();
            this.manifest = (await r.json());
            if (cache)
                cache.put(req, copy).catch(() => { });
        }
        catch (e) {
            if (e.name === 'AbortError')
                throw e;
            const hit = cache ? await cache.match(req) : undefined; // офлайн: берём прошлый манифест
            if (!hit)
                throw new SpeechEngineError('manifest', 'Не удалось получить manifest.json', e);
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
                await this.download(url, c.size, slot, (n) => report(n), signal);
                if ((await sha256Hex(slot)) !== c.sha256) {
                    await this.download(url, c.size, slot, (n) => report(n), signal); // один повтор с нуля
                    if ((await sha256Hex(slot)) !== c.sha256)
                        throw new SpeechEngineError('checksum', `sha256 не совпал: ${pkgName}/${c.name}`);
                }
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
    /** Качает один кусок в slot; при обрыве докачивает по Range с того же места. */
    async download(url, size, slot, progress, signal) {
        let got = 0, attempt = 0;
        for (;;) {
            if (signal?.aborted)
                throw abortError();
            try {
                const headers = got > 0 ? { Range: `bytes=${got}-${size - 1}` } : {};
                const r = await this.f(url, { signal, headers });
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
                if (e.name === 'AbortError')
                    throw e;
                if (++attempt > this.o.retries)
                    throw e instanceof SpeechEngineError ? e : new SpeechEngineError('network', String(e.message ?? e), e);
                await sleep(this.o.retryDelayMs * attempt);
            }
        }
    }
}
