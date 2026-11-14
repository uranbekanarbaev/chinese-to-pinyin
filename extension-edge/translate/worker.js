/* Local translation, Chinese ↔ English: Bergamot (the Marian translation engine compiled to WebAssembly, the one inside Firefox
   Translations) with its small "base-memory" models. The engine is a file of this extension; the models are data that client.js had
   downloaded and kept (lib/model-store.js) before this worker was asked for anything. Nothing is sent anywhere.
   Messages:  {type:'translate', id, from:'zh'|'en', to:'en'|'zh', text}  →  {type:'result', id, text} | {type:'error', id, message}
   The engine and each direction start on first use. */
importScripts('bergamot.js', '../lib/model-store.js');
const store = self.CTPModelsCreate({ catalogUrl: new URL('../models/catalog.json', self.location.href).href, noPublish: true });

const BASE = new URL('.', self.location.href).href;
const ALIGN = { model: 256, lex: 64, vocab: 64, srcvocab: 64, trgvocab: 64 };
const DIRECTIONS = {
  'zh-en': { pkg: 'translate-zhen', files: ['model', 'lex', 'vocab'], vocab: ['vocab'] },
  'en-zh': { pkg: 'translate-enzh', files: ['model', 'lex', 'srcvocab', 'trgvocab'], vocab: ['srcvocab', 'trgvocab'] },
};
let bergamot = null, service = null;
const models = {};

function start() {
  if (bergamot) return bergamot;
  bergamot = (async () => {
    const wasmBinary = await (await fetch(BASE + 'bergamot.wasm')).arrayBuffer();
    return new Promise((resolve, reject) => {
      const engine = loadBergamot({
        INITIAL_MEMORY: 41943040,
        print() {}, printErr() {},
        onAbort() { reject(new Error('The translation engine did not start.')); },
        onRuntimeInitialized: async () => { await Promise.resolve(); resolve(engine); },
        wasmBinary,
      });
    });
  })();
  return bergamot;
}

async function model(from, to) {
  const key = from + '-' + to, spec = DIRECTIONS[key];
  if (!spec) throw new Error('Unsupported direction ' + key);
  if (models[key]) return models[key];
  models[key] = (async () => {
    const engine = await start();
    const memory = {};
    for (const name of spec.files) {
      const bytes = new Uint8Array(await store.bytes(spec.pkg, name + (name === 'model' || name === 'lex' ? '.bin' : '.spm')));
      const aligned = new engine.AlignedMemory(bytes.byteLength, ALIGN[name]);
      aligned.getByteArrayView().set(bytes);
      memory[name] = aligned;
    }
    const vocabs = new engine.AlignedMemoryList();
    for (const name of spec.vocab) vocabs.push_back(memory[name]);
    const indent = '            ';
    const options = { 'beam-size': '1', normalize: '1.0', 'word-penalty': '0', 'max-length-break': '128', 'mini-batch-words': '1024', workspace: '128', 'max-length-factor': '2.0', 'skip-cost': 'true', 'cpu-threads': '0', quiet: 'true', 'quiet-translation': 'true', 'gemm-precision': 'int8shiftAlphaAll', alignment: 'soft' };
    const config = '\n' + Object.entries(options).map(([k, v]) => `${indent}${k}: ${v}\n`).join('') + indent;
    return new engine.TranslationModel(from, to, config, memory.model, memory.lex, vocabs, null);
  })().catch(error => { delete models[key]; throw error; });
  return models[key];
}

async function translate(from, to, text) {
  const engine = await start(), translation = await model(from, to);
  service = service || new engine.BlockingService({ cacheSize: 0 });
  const messages = new engine.VectorString(), options = new engine.VectorResponseOptions();
  messages.push_back(text);
  options.push_back({ qualityScores: false, alignment: false, html: false });
  try {
    return service.translate(translation, messages, options).get(0).getTranslatedText();
  } finally {
    messages.delete(); options.delete();
  }
}

self.onmessage = async event => {
  const m = event.data;
  if (m.type !== 'translate') return;
  try {
    self.postMessage({ type: 'result', id: m.id, text: await translate(m.from, m.to, m.text) });
  } catch (error) {
    self.postMessage({ type: 'error', id: m.id, message: String((error && error.message) || error) });
  }
};
