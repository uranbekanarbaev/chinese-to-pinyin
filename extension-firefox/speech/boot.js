/* Local speech for the panel: the voice Xiao Ya (Chinese, Piper) is an option in Settings. Its model (~20 MB) is data that is downloaded once,
   when the person chooses that voice (lib/model-store.js: Cloudflare → GitHub → jsDelivr, every file checked against models/catalog.json),
   and kept on the device; the engine (WebAssembly) and the workers are files of this extension. Every other voice is one the device
   already has (lib/voices.js), and the voice of the device is what speaks by default. Dictation uses the speech recognition of the browser.

   Same kit and engines as the HSK Tutor site (local-speech-kit + engine-sherpa), but the glue scripts and the WebAssembly are packaged
   (Manifest V3 does not allow code that is loaded from a server). Workers run from speech/worker. */
import { LocalModelProvider, SherpaTtsEngine } from './engine/index.js';

const here = path => chrome.runtime.getURL('speech/' + path);
const provider = new LocalModelProvider();
const xiaoYa = () => new SherpaTtsEngine({ model: 'piper-zh', provider, workerUrl: here('worker/tts.worker.js'), wasmBaseUrl: here('vendor/tts/') });

const kit = self.LocalSpeechKit.createSpeechKit({
  manifests: {},                                     // the provider (CTPModels) downloads and keeps the model of the voice
  engines: {
    tts: xiaoYa,                                       // Xiao Ya (Chinese), when it is chosen. Other voices are the ones of the device
  },
  track: (name, props) => { try { if (typeof self.track === 'function') self.track(name, { ...props, surface: 'popup' }); } catch (e) { /* analytics never breaks speech */ } },
});
self.CTPSpeech = kit;
self.dispatchEvent(new Event('ctp-speech-ready'));
