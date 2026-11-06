/** Wasm SIMD: минимальный модуль с v128.const (то, что нужно сборкам simd). */
function wasmSimd() {
    try {
        return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    }
    catch {
        return false;
    }
}
export function detectCapabilities() {
    const nav = (typeof navigator !== 'undefined' ? navigator : {});
    return {
        wasm: typeof WebAssembly === 'object', worker: typeof Worker !== 'undefined',
        deviceMemoryGB: nav.deviceMemory ?? null, cores: nav.hardwareConcurrency ?? null,
        crossOriginIsolated: !!globalThis.crossOriginIsolated, simd: typeof WebAssembly === 'object' && wasmSimd(),
    };
}
/**
 * Выбор уровня озвучки по железу. Пороги основаны на замерах в Chrome 156 (Mac, 8 ядер, 16 ГБ), см. FEASIBILITY.md:
 * Melo в WASM на одной нити идёт заметно медленнее реального времени (RTF 2,7–3,7), поэтому по умолчанию премиум = Matcha;
 * Melo выбирается только если вызывающий явно разрешил (allowMelo) и устройство не слабое.
 */
export function pickTtsTier(c, opts = {}) {
    if (!c.wasm || !c.worker || !c.simd)
        return 'none';
    if (c.deviceMemoryGB !== null && c.deviceMemoryGB < 2)
        return 'none';
    if (opts.allowMelo && (c.deviceMemoryGB === null || c.deviceMemoryGB >= 8) && (c.cores ?? 4) >= 8)
        return 'melo';
    return 'matcha';
}
export function canRunStt(c) {
    return c.wasm && c.worker && c.simd && (c.deviceMemoryGB === null || c.deviceMemoryGB >= 2);
}
