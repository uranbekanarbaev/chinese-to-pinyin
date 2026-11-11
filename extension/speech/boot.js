/* Local speech for the popup: the voices (Chinese and English) and the dictation models (Chinese and English) are files of this
   extension (speech/models, ~110 MB), so nothing is downloaded, nothing is sent anywhere and everything works offline. The browser's
   own voice plays at once while the engine of the extension starts (first press of Listen); the better engine takes over
   from the next sentence.

   Same kit and engines as the HSK Tutor site (local-speech-kit + engine-sherpa), but the glue scripts, the WebAssembly and the models
   are all packaged (Manifest V3 does not allow code that is loaded from a server). Workers run from speech/worker. */
import { LocalModelProvider, SherpaTtsEngine, SherpaSttEngine, RoutedTtsEngine, RoutedSttEngine } from './engine/index.js';

const here = path => chrome.runtime.getURL('speech/' + path);
const provider = new LocalModelProvider();
const tts = model => new SherpaTtsEngine({ model, provider, workerUrl: here('worker/tts.worker.js'), wasmBaseUrl: here('vendor/tts/') });
const stt = name => new SherpaSttEngine({ package: name, provider, workerBaseUrl: here('worker/'), vendorBaseUrl: here('vendor/') });

const kit = self.LocalSpeechKit.createSpeechKit({
  manifests: {},                                     // nothing to download: the engines read the packaged files through the provider
  engines: {
    tts: () => new RoutedTtsEngine(tts('piper-zh'), tts('piper-en')),
    stt: () => new RoutedSttEngine(stt('stt-zh'), stt('stt-en')),
  },
  track: (name, props) => { try { if (typeof self.track === 'function') self.track(name, { ...props, surface: 'popup' }); } catch (e) { /* analytics never breaks speech */ } },
});
self.CTPSpeech = kit;
self.dispatchEvent(new Event('ctp-speech-ready'));
