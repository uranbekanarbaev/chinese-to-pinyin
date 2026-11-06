// Общие куски для воркеров sherpa-onnx WASM. Подключается через importScripts.
// Файлы модели приходят как один ArrayBuffer + таблица {path, offset, size}; пишутся в виртуальную ФС Emscripten
// через Module.FS_createPath / FS_createDataFile (canOwn=true: без копии, MEMFS держит view на буфер).
self.speechCommon = {
  now: () => (self.performance ? performance.now() : Date.now()),
  writeFiles(Module, blob, files) {
    const u8 = new Uint8Array(blob), made = new Set();
    for (const f of files) {
      const parts = f.path.split('/'); let dir = '/';
      for (let i = 0; i < parts.length - 1; i++) {
        const next = dir + (dir === '/' ? '' : '/') + parts[i];
        if (!made.has(next)) { try { Module.FS_createPath(dir, parts[i], true, true); } catch (e) {} made.add(next); }
        dir = next;
      }
      Module.FS_createDataFile(dir, parts[parts.length - 1], u8.subarray(f.offset, f.offset + f.size), true, false, true);
    }
  },
  writeParts(Module, parts) { for (const p of parts) this.writeFiles(Module, p.blob, p.files); },
  unlinkParts(Module, parts) { for (const p of parts) this.unlinkFiles(Module, p.files); },
  unlinkFiles(Module, files) { for (const f of files) { try { Module.FS_unlink('/' + f.path); } catch (e) {} } },
  heapBytes(Module) { try { return Module.HEAPU8.length; } catch (e) { return 0; } },
  err(e) { return e instanceof Error ? (e.message || String(e)) : String(e); },
  // Запускает glue-скрипт emscripten (классический, не модульный) и ждёт onRuntimeInitialized
  loadWasm(base, glue, extra) {
    return new Promise((resolve, reject) => {
      const t0 = performance.now();
      self.Module = Object.assign({
        locateFile: (p) => base + p,
        mainScriptUrlOrBlob: base + glue,   // нужно сборкам с pthreads (vad-asr): пул потоков стартует тем же скриптом
        getPreloadedPackage: () => new ArrayBuffer(0),   // .data не нужен: glue пропатчен (tools/patch_glue.py)
        print: () => {}, printErr: (s) => { (self.__wasmLog = self.__wasmLog || []).push(String(s)); },
        onRuntimeInitialized: () => resolve({ Module: self.Module, wasmMs: performance.now() - t0 }),
        onAbort: (w) => reject(new Error('wasm abort: ' + w)),
      }, extra || {});
      try { importScripts(base + glue); } catch (e) { reject(e); }
    });
  },
};
// Убирает пробелы, которые BPE-модель ставит между китайскими символами и после китайской пунктуации; латиницу не трогает.
self.speechCommon.tidy = function (t) {
  const CJK = '\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F';
  return (t || '').replace(new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, 'g'), '').replace(/\s+/g, ' ').trim();
};
