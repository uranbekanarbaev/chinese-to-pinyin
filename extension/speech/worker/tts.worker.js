// Воркер TTS: sherpa-onnx WASM (OfflineTts). Melo zh_en (vits) и Matcha baker.
// Протокол: init{base,model,parts:[{blob,files}]} -> ready|error ; synth{id,text,speed,sid} -> audio{id}|error{id} ; dispose
let tts = null, files = [], Mod = null, engine = '', known = null;
importScripts('common.js');
const C = self.speechCommon;
// The wrapper's generate() sends text only; this one sends phonemes (the generation config of the engine takes them since sherpa-onnx 2.0).
function generateFromPhonemes(text, sid, speed) {
  const codes = self.CTPEnglish.phonemes(text, known);
  if (!codes.length) throw new Error('nothing to say');
  const M = Mod, config = initSherpaOnnxGenerationConfig({ sid, speed, phonemeCodepoints: [codes] }, M);
  const textPtr = M._malloc(2); M.stringToUTF8('x', textPtr, 2);
  const h = M._SherpaOnnxOfflineTtsGenerateWithConfig(tts.handle, textPtr, config.ptr, 0, 0);
  freeSherpaOnnxGenerationConfig(config, M); M._free(textPtr);
  if (!h) throw new Error('TTS generation failed');
  const base = h / 4, samplesPtr = M.HEAPU32[base], count = M.HEAP32[base + 1], sampleRate = M.HEAP32[base + 2];
  const samples = new Float32Array(M.HEAPF32.subarray(samplesPtr / 4, samplesPtr / 4 + count));
  M._SherpaOnnxDestroyOfflineTtsGeneratedAudio(h);
  return { samples, sampleRate };
}
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const t0 = C.now();
      const { Module, wasmMs } = await C.loadWasm(m.base, 'sherpa-onnx-wasm-main-tts.nodata.js');
      importScripts(m.base + 'sherpa-onnx-tts.js');
      Mod = Module; engine = m.model;
      if (m.model === 'piper-en') {
        // The English voice has no espeak-ng here: its words are turned into phonemes by en-g2p.js from the CMU dictionary that comes with the model.
        importScripts('en-g2p.js');
        const decode = (name) => { for (const part of m.parts) { const f = part.files.find((x) => x.path === name); if (f) return new TextDecoder().decode(new Uint8Array(part.blob, f.offset, f.size)); } return ''; };
        self.CTPEnglish.load(decode('cmudict.txt'));
        known = new Set();
        for (const line of decode('tokens.txt').split('\n')) { const mm = /^(.) (\d+)$/u.exec(line.replace(/\r$/, '')); if (mm) known.add(mm[1].codePointAt(0)); }
        for (const part of m.parts) part.files = part.files.filter((f) => f.path !== 'cmudict.txt');
      }
      C.writeParts(Module, m.parts);
      const tFs = C.now();
      let cfg;
      if (m.model === 'piper-zh') {
        // Chinese VITS voice (lexicon: character → initial/final + tone), numbers, dates and phone numbers are read by rules
        cfg = { offlineTtsModelConfig: { offlineTtsVitsModelConfig: { model: './model.onnx', lexicon: './lexicon.txt', tokens: './tokens.txt', dataDir: '', dictDir: '', noiseScale: 0.667, noiseScaleW: 0.8, lengthScale: 1.0 },
          numThreads: m.numThreads || 1, debug: 0, provider: 'cpu' },
          ruleFsts: './date.fst,./phone.fst,./number.fst', ruleFars: '', maxNumSentences: 1 };
      } else if (m.model === 'piper-en') {
        // English VITS voice; phonemes come from en-g2p.js (see below)
        cfg = { offlineTtsModelConfig: { offlineTtsVitsModelConfig: { model: './model.onnx', lexicon: '', tokens: './tokens.txt', dataDir: '', dictDir: '', noiseScale: 0.667, noiseScaleW: 0.8, lengthScale: 1.0 },
          numThreads: m.numThreads || 1, debug: 0, provider: 'cpu' },
          ruleFsts: '', ruleFars: '', maxNumSentences: 1 };
      } else if (m.model === 'melo') {
        cfg = { offlineTtsModelConfig: { offlineTtsVitsModelConfig: { model: './model.onnx', lexicon: './lexicon.txt', tokens: './tokens.txt', dictDir: './dict', noiseScale: 0.667, noiseScaleW: 0.8, lengthScale: 1.0 },
          numThreads: m.numThreads || 1, debug: 0, provider: 'cpu' },
          ruleFsts: './date.fst,./new_heteronym.fst,./number.fst,./phone.fst', ruleFars: '', maxNumSentences: 1 };
      } else {
        cfg = { offlineTtsModelConfig: { offlineTtsMatchaModelConfig: { acousticModel: './model-steps-3.onnx', vocoder: './hifigan_v2.onnx', lexicon: './lexicon.txt', tokens: './tokens.txt', dictDir: '', noiseScale: 1.0, lengthScale: 1.0 },
          numThreads: m.numThreads || 1, debug: 0, provider: 'cpu' },
          ruleFsts: './date.fst,./phone.fst,./number.fst', ruleFars: '', maxNumSentences: 1 };
      }
      tts = createOfflineTts(Module, cfg);
      C.unlinkParts(Module, m.parts);           // исходные байты больше не нужны: освобождаем JS-копию
      self.postMessage({ type: 'ready', sampleRate: tts.sampleRate, numSpeakers: tts.numSpeakers, wasmMs, fsMs: tFs - t0 - wasmMs, initMs: C.now() - tFs, totalMs: C.now() - t0, heap: C.heapBytes(Module) });
    } else if (m.type === 'synth') {
      if (!tts) throw new Error('not initialized');
      const t0 = C.now();
      const a = engine === 'piper-en' ? generateFromPhonemes(m.text, m.sid || 0, m.speed || 1.0) : tts.generate({ text: m.text, sid: m.sid || 0, speed: m.speed || 1.0 });
      const genMs = C.now() - t0;
      if (!a.samples || !a.samples.length) throw new Error('empty audio');
      self.postMessage({ type: 'audio', id: m.id, samples: a.samples, sampleRate: a.sampleRate, genMs, heap: C.heapBytes(Mod) }, [a.samples.buffer]);
    } else if (m.type === 'dispose') {
      try { if (tts) tts.free(); } catch (e2) {}
      tts = null; self.postMessage({ type: 'disposed' }); self.close();
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, stage: m.type, message: C.err(err), log: (self.__wasmLog || []).slice(-8) });
  }
};
