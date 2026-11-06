// Воркер STT, потоковый вариант: sherpa-onnx WASM OnlineRecognizer + x-asr zipformer streaming (transducer).
// init{base,parts:[{blob,files}]} -> ready ; start{sid,endpoint} ; push{sid,samples,sampleRate} -> partial{sid,text} / final{sid,text} ; stop{sid} -> stopped{sid,text,stats}
importScripts('common.js');
const C = self.speechCommon;
let rec = null, Mod = null, ses = null;
function mkConfig(endpoint) {
  return { featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { transducer: { encoder: './encoder.int8.onnx', decoder: './decoder.onnx', joiner: './joiner.int8.onnx' }, paraformer: { encoder: '', decoder: '' }, zipformer2Ctc: { model: '' }, nemoCtc: { model: '' }, toneCtc: { model: '' },
      tokens: './tokens.txt', numThreads: 1, provider: 'cpu', debug: 0, modelType: '', modelingUnit: 'cjkchar', bpeVocab: '' },
    decodingMethod: 'greedy_search', maxActivePaths: 4, enableEndpoint: endpoint ? 1 : 0,
    rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: 0.9, rule3MinUtteranceLength: 20,
    hotwordsFile: '', hotwordsScore: 1.5, ctcFstDecoderConfig: { graph: '', maxActive: 3000 }, ruleFsts: '', ruleFars: '' };
}
function newSession(sid, endpoint) {
  if (ses) try { ses.stream.free(); } catch (e) {}
  ses = { sid, endpoint, stream: rec.createStream(), segs: [], last: '', procMs: 0, audioSec: 0, firstPartialAudioSec: null, decodeCalls: 0 };
}
function drain(s, post) {
  const t0 = C.now();
  while (rec.isReady(s.stream)) { rec.decode(s.stream); s.decodeCalls++; }
  s.procMs += C.now() - t0;
  const text = C.tidy(rec.getResult(s.stream).text);
  if (text !== s.last) { s.last = text; if (text && s.firstPartialAudioSec === null) s.firstPartialAudioSec = s.audioSec; post && self.postMessage({ type: 'partial', sid: s.sid, text }); }
  if (s.endpoint && rec.isEndpoint(s.stream)) {
    if (text) { s.segs.push(text); self.postMessage({ type: 'final', sid: s.sid, text }); }
    rec.reset(s.stream); s.last = '';
  }
}
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const t0 = C.now();
      const { Module, wasmMs } = await C.loadWasm(m.base, 'sherpa-onnx-wasm-main-asr.nodata.js');
      importScripts(m.base + 'sherpa-onnx-asr.js');
      Mod = Module; C.writeParts(Module, m.parts); const tFs = C.now();
      self.__cfgEndpoint = true;
      rec = new OnlineRecognizer(mkConfig(true), Module);
      C.unlinkParts(Module, m.parts);
      self.postMessage({ type: 'ready', wasmMs, fsMs: tFs - t0 - wasmMs, initMs: C.now() - tFs, totalMs: C.now() - t0, heap: C.heapBytes(Module) });
    } else if (m.type === 'start') {
      if (!rec) throw new Error('not initialized');
      newSession(m.sid, m.endpoint !== false);
    } else if (m.type === 'push') {
      if (!ses || ses.sid !== m.sid) return;
      const t0 = C.now(); ses.stream.acceptWaveform(m.sampleRate || 16000, m.samples); ses.procMs += C.now() - t0;
      ses.audioSec += m.samples.length / (m.sampleRate || 16000);
      drain(ses, true);
    } else if (m.type === 'stop') {
      if (!ses || ses.sid !== m.sid) { self.postMessage({ type: 'stopped', sid: m.sid, text: '', stats: {} }); return; }
      const s = ses;
      s.stream.acceptWaveform(16000, new Float32Array(Math.round(0.8 * 16000))); s.stream.inputFinished();
      const t0 = C.now(); while (rec.isReady(s.stream)) { rec.decode(s.stream); s.decodeCalls++; } s.procMs += C.now() - t0;
      const tail = C.tidy(rec.getResult(s.stream).text);
      if (tail) { s.segs.push(tail); self.postMessage({ type: 'final', sid: s.sid, text: tail }); }
      const text = s.segs.join(' ').replace(/\s+/g, ' ').trim();
      self.postMessage({ type: 'stopped', sid: s.sid, text: C.tidy(text), stats: { procMs: s.procMs, audioSec: s.audioSec, rtf: s.procMs / 1000 / Math.max(s.audioSec, 1e-6), firstPartialAudioSec: s.firstPartialAudioSec, decodeCalls: s.decodeCalls, heap: C.heapBytes(Mod) } });
      try { s.stream.free(); } catch (er) {} ses = null;
    } else if (m.type === 'dispose') {
      try { if (ses) ses.stream.free(); if (rec) rec.free(); } catch (er) {}
      rec = null; ses = null; self.postMessage({ type: 'disposed' }); self.close();
    }
  } catch (err) { self.postMessage({ type: 'error', sid: m.sid, stage: m.type, message: C.err(err), log: (self.__wasmLog || []).slice(-8) }); }
};
