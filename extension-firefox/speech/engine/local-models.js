import { SpeechEngineError, abortError } from "./errors.js";
/**
 * Модель голоса — данные, а не часть пакета: она скачивается один раз, когда человек выбрал голос Xiao Ya (или прослушал им), и лежит
 * на устройстве (lib/model-store.js: Cloudflare → GitHub → jsDelivr, каждый файл проверяется по sha256 из models/catalog.json в пакете).
 * Интерфейс прежний: fetchPackage(имя) → { blob, files:[{path, offset, size}] } — файлы одним ArrayBuffer и таблица смещений для воркера.
 */
const PACKAGES = { 'tts-zh': 'voice-xiaoya' };   // имя пакета в движке → пакет в каталоге моделей
export class LocalModelProvider {
    o;
    constructor(o = {}) { this.o = o; }
    get store() {
        const store = this.o.store ?? globalThis.CTPModels;
        if (!store)
            throw new SpeechEngineError('manifest', 'Нет хранилища моделей (lib/model-store.js не подключён)');
        return store;
    }
    async isCached(pkgName) { return this.store.has(PACKAGES[pkgName] ?? pkgName); }
    async fetchPackage(pkgName, opts = {}) {
        const { signal, onProgress } = opts;
        const id = PACKAGES[pkgName] ?? pkgName;
        try {
            await this.store.ensure(id, { signal, onProgress: p => onProgress?.({ loaded: p.loaded, total: p.total }) });
        }
        catch (e) {
            if (e?.name === 'AbortError')
                throw abortError();
            throw new SpeechEngineError('network', 'Не удалось скачать модель голоса: ' + (e?.message ?? e), e);
        }
        const catalog = await this.store.catalog();
        const pkg = catalog.packages[id];
        const blob = new Uint8Array(pkg.size), files = [];
        let off = 0;
        for (const file of [...pkg.files].sort((a, b) => a.path.localeCompare(b.path))) {
            if (signal?.aborted)
                throw abortError();
            blob.set(new Uint8Array(await this.store.bytes(id, file.path)), off);
            files.push({ path: file.path, offset: off, size: file.size });
            off += file.size;
        }
        return { blob: blob.buffer, files };
    }
    async remove(pkgName) { return this.store.remove(PACKAGES[pkgName] ?? pkgName); }
}
