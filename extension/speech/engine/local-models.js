import { SpeechEngineError, abortError } from "./errors.js";
/**
 * Модели лежат в самом расширении (speech/models/<пакет>/…, список файлов — speech/models/files.json (not manifest.json: the store reads one manifest per package)), а не на сервере:
 * ничего не скачивается, работает офлайн и в любом браузере. Интерфейс тот же, что был у загрузчика: fetchPackage(имя) →
 * { blob, files:[{path, offset, size}] } — файлы одним ArrayBuffer и таблица смещений для воркера.
 */
export class LocalModelProvider {
    o;
    manifest = null;
    constructor(o = {}) {
        this.o = { baseUrl: typeof chrome !== 'undefined' && chrome.runtime?.getURL ? chrome.runtime.getURL('speech/models/') : 'models/', ...o };
    }
    get f() { return this.o.fetchImpl ?? globalThis.fetch.bind(globalThis); }
    async getManifest(signal) {
        if (this.manifest)
            return this.manifest;
        const r = await this.f(this.o.baseUrl + 'files.json', { signal });
        if (!r.ok)
            throw new SpeechEngineError('manifest', 'Нет списка моделей в расширении: HTTP ' + r.status);
        const m = (await r.json());
        if (m.schema !== 2)
            throw new SpeechEngineError('manifest', 'Неизвестная версия списка моделей: ' + m.schema);
        return (this.manifest = m);
    }
    async isCached() { return true; }
    async fetchPackage(pkgName, opts = {}) {
        const { signal, onProgress } = opts;
        const pkg = (await this.getManifest(signal)).packages[pkgName];
        if (!pkg)
            throw new SpeechEngineError('manifest', `В расширении нет модели ${pkgName}`);
        const blob = new Uint8Array(pkg.size), files = [];
        let off = 0;
        onProgress?.({ loaded: 0, total: pkg.size });
        for (const file of pkg.files) {
            if (signal?.aborted)
                throw abortError();
            const r = await this.f(this.o.baseUrl + pkgName + '/' + file.path, { signal });
            if (!r.ok)
                throw new SpeechEngineError('network', `Файл модели не найден: ${pkgName}/${file.path}`);
            const bytes = new Uint8Array(await r.arrayBuffer());
            if (bytes.length !== file.size)
                throw new SpeechEngineError('checksum', `Размер файла не совпал: ${pkgName}/${file.path}`);
            blob.set(bytes, off);
            files.push({ path: file.path, offset: off, size: file.size });
            off += file.size;
            onProgress?.({ loaded: off, total: pkg.size });
        }
        return { blob: blob.buffer, files };
    }
    async remove() { return 0; }
}
