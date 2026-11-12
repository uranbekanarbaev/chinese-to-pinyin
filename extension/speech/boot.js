/* Local speech for the panel: one voice, Xiao Ya (Chinese, Piper), is a file of this extension (speech/models, ~21 MB), so nothing is
   downloaded, nothing is sent anywhere and it works offline. Every other voice is one the device already has (lib/voices.js); dictation
   uses the speech recognition of the browser itself. The browser's
   own voice plays at once while the engine of the extension starts (first press of Listen); the better engine takes over
   from the next sentence.

   Same kit and engines as the HSK Tutor site (local-speech-kit + engine-sherpa), but the glue scripts, the WebAssembly and the models
   are all packaged (Manifest V3 does not allow code that is loaded from a server). Workers run from speech/worker. */
import { LocalModelProvider, SherpaTtsEngine } from './engine/index.js';

const here = path => chrome.runtime.getURL('speech/' + path);
const provider = new LocalModelProvider();
const xiaoYa = () => new SherpaTtsEngine({ model: 'piper-zh', provider, workerUrl: here('worker/tts.worker.js'), wasmBaseUrl: here('vendor/tts/') });

const kit = self.LocalSpeechKit.createSpeechKit({
  manifests: {},                                     // nothing to download: the engines read the packaged files through the provider
  engines: {
    tts: xiaoYa,                                       // the one packaged voice: Xiao Ya (Chinese). Other voices are the ones of the device
  },
  track: (name, props) => { try { if (typeof self.track === 'function') self.track(name, { ...props, surface: 'popup' }); } catch (e) { /* analytics never breaks speech */ } },
});
self.CTPSpeech = kit;
self.dispatchEvent(new Event('ctp-speech-ready'));
