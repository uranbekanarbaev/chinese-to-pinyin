/* The extension's side of lib/smart-fallback.js (the same file the website uses): this device first, the server of
   pinyinconvert.com when it cannot answer in time. For local testing set chrome.storage.local.apiBase.
   CTPCloud.run / .api / .keeper as in smart-fallback.js; CTPCloud.record() records a sentence for the server to write down. */
(() => {
  if (!self.CTPSmartFactory) return;
  const SITE = 'https://pinyinconvert.com';
  let base = null;
  const address = () => base || (base = (async () => {
    try { const saved = (await chrome.storage.local.get('apiBase')).apiBase; if (/^https?:\/\//.test(saved || '')) return String(saved).replace(/\/+$/, ''); } catch (e) { /* the site */ }
    return SITE;
  })());
  const send = (name, props) => { const track = self.track || self.ampTrack; if (typeof track === 'function') track(name, props); };
  const cloud = self.CTPSmartFactory.create({ platform: 'extension', speechBase: 'https://api.pinyinconvert.com', track: send, fetch: async (path, init) => fetch(/^https?:/.test(path) ? path : (await address()) + path, init) });

  // 16 kHz 16-bit mono WAV from whatever the recorder made (what the server accepts)
  async function toWav(blob) {
    const Ctx = self.AudioContext || self.webkitAudioContext, ctx = new Ctx();
    let decoded;
    try { decoded = await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { if (ctx.close) ctx.close(); }
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000), source = offline.createBufferSource();
    source.buffer = decoded; source.connect(offline.destination); source.start();
    const samples = (await offline.startRendering()).getChannelData(0);
    const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    for (const [at, label] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) for (let i = 0; i < 4; i++) view.setUint8(at + i, label.charCodeAt(i));
    view.setUint32(4, view.byteLength - 8, true); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
    return new Blob([view.buffer], { type: 'audio/wav' });
  }
  // records until stop() (or 55 seconds), then onText(text) with what the server heard
  async function record({ lang = 'zh', onText, onError, onEnd }) {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (error) { onError(error.name === 'NotAllowedError' ? 'denied' : 'unavailable'); onEnd(); return null; }
    const recorder = new MediaRecorder(stream), chunks = [];
    const limit = setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 55000);
    let finished;
    const done = new Promise(resolve => { finished = resolve; });
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = async () => {
      clearTimeout(limit); stream.getTracks().forEach(track => track.stop());
      try {
        const wav = await toWav(new Blob(chunks, { type: recorder.mimeType }));
        const out = await cloud.run({ feature: 'stt', remote: stop => cloud.api.stt(wav, lang, stop) });
        onText(out.value);
      } catch (error) { onError('network'); }
      onEnd(); finished();
    };
    recorder.start();
    return { engine: 'server', stop: () => { if (recorder.state === 'recording') recorder.stop(); return done; } };
  }
  // the server's voice, played here; returns { done: Promise, stop() }
  function speak(text, { rate = 1, voice = 'female' } = {}) {
    let player = null, stopped = false, release = () => {};
    const done = (async () => {
      const pieces = String(text).match(/[\s\S]{1,200}/g) || [];
      for (const piece of pieces) {
        if (stopped) return;
        const { value } = await cloud.run({ feature: 'tts', remote: stop => cloud.api.tts(piece, voice, rate, () => stop() || stopped) });
        if (stopped) return;
        await new Promise((resolve, reject) => {
          const url = URL.createObjectURL(value);
          player = new Audio(url);
          release = () => { URL.revokeObjectURL(url); resolve(); };
          player.onended = release; player.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not play audio')); };
          player.play().catch(reject);
        });
      }
    })();
    return { done, stop: () => { stopped = true; if (player) player.pause(); release(); } };
  }
  self.CTPCloud = { ...cloud, record, speak, toWav };
})();
