/* Local speech for the popup: the voice of the browser plays at once, the "premium" voice (Matcha, ~93 MB) and the
   dictation model (x-asr, ~169 MB) download in the background, are checked and cached, and are used from the next
   sentence / the next press. Nothing is sent anywhere: text and sound stay on the device.

   Same kit and engines as the HSK Tutor site (local-speech-kit + engine-sherpa). The glue scripts and the WebAssembly are
   part of this extension (speech/vendor, ~26 MB) because Manifest V3 does not allow code that is loaded from a server;
   only the model files (data) come from the model host. Workers run from speech/worker. */
import { CacheModelProvider, SherpaTtsEngine, SherpaSttEngine } from './engine/index.js';
import { SOURCES } from './sources.js';

const here = path => chrome.runtime.getURL('speech/' + path);

// Several sources, one after another, until a piece arrives intact (see sources.js). What happens is told to the popup, which
// shows a small note while a model is being fetched.
const KEEP = 'ctp:model-source';
const provider = new CacheModelProvider({
  sources: SOURCES,
  getPreferred: () => { try { return localStorage.getItem(KEEP); } catch (e) { return null; } },
  setPreferred: id => { try { localStorage.setItem(KEEP, id); } catch (e) { /* optional */ } },
  onEvent: detail => { self.CTPModelEvent = detail; self.dispatchEvent(new CustomEvent('ctp-model-event', { detail })); },
});
const kit = self.LocalSpeechKit.createSpeechKit({
  manifests: {},                                     // the engines fetch their own model through the provider (progress goes to the notice)
  engines: {
    tts: () => new SherpaTtsEngine({ model: 'matcha', provider, workerUrl: here('worker/tts.worker.js'), wasmBaseUrl: here('vendor/tts/') }),
    stt: () => new SherpaSttEngine({ provider, workerBaseUrl: here('worker/'), vendorBaseUrl: here('vendor/') }),
  },
  track: (name, props) => { try { if (typeof self.track === 'function') self.track(name, { ...props, surface: 'popup' }); } catch (e) { /* analytics never breaks speech */ } },
});
self.CTPSpeech = kit;
self.dispatchEvent(new Event('ctp-speech-ready'));
