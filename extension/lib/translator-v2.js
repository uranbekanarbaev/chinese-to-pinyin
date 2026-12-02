/* Sentence translation uses the browser model when available. A dictionary meaning
   is shown only for exact words, never disguised as a sentence translation. */
(() => {
  let session = null, pending = null, dictionaryPending = null, failures = 0;
  const timeout = (promise, ms) => Promise.race([promise, new Promise((_,reject) => setTimeout(() => reject(new Error('Translator timed out')), ms))]);
  async function ensureDictionary() {
    if (window.CDICT) return true;
    if (dictionaryPending) return dictionaryPending;
    if (!document?.head) return false;
    dictionaryPending = timeout(new Promise(resolve => {
      const script = document.createElement('script');
      script.src = typeof chrome !== 'undefined' && chrome.runtime?.getURL
        ? chrome.runtime.getURL('lib/dict.js')
        : 'lib/dict.js';
      script.onload = () => resolve(!!window.CDICT);
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    }), 5000).catch(() => false);
    return dictionaryPending;
  }
  async function getSession(onProgress) {
    if (session) return session;
    if (pending) return pending;
    if (!('Translator' in self) || failures >= 3) return null;
    pending = (async () => {
      const availability = await timeout(Translator.availability({sourceLanguage:'zh',targetLanguage:'en'}),5000);
      if (availability === 'no' || availability === 'unavailable') return null;
      session = await timeout(Translator.create({sourceLanguage:'zh',targetLanguage:'en',monitor(m) {m.addEventListener('downloadprogress', e => onProgress?.(Math.round(e.loaded * 100)));}}),30000);
      failures=0;return session;
    })().catch(() => {failures++;return null;}).finally(() => {pending=null;});
    return pending;
  }
  async function deviceTranslate(text, onProgress) {
    // Order: the model of this device that is already here, then the translator of the browser (nothing for us to download), and only
    // when neither exists the model of the extension is downloaded (once; the panel shows the progress) and used from then on.
    const localOk = !!(self.CTPLocalMT && self.CTPLocalMT.available());
    const localKept = localOk && await self.CTPLocalMT.ready('zh', 'en');
    if (localKept) {
      try { const local = await self.CTPLocalMT.translate(text, 'zh', 'en'); if (local) return {text: local, method: 'local_model'}; } catch {}
    }
    const translator = await getSession(onProgress);
    if (translator) {try{return {text:await timeout(translator.translate(text),20000),method:'browser_model'};}catch{failures++;}}
    if (localOk && !localKept) {
      try { const local = await self.CTPLocalMT.translate(text, 'zh', 'en'); if (local) return {text: local, method: 'local_model'}; } catch {}
    }
    const word = String(text || '').trim();
    if (word && word.length <= 16 && !window.CDICT) await ensureDictionary();
    const hit = window.CDICT?.[word];
    if (hit) return {text:Array.isArray(hit)?String(hit[1]||hit[0]):String(hit),method:'dictionary'};
    return {text:null,method:'unavailable'};
  }
  // This device first; when it cannot answer in time (still downloading, broken, too slow) the server of the site translates.
  async function translate(text, onProgress) {
    const cloud = self.CTPCloud, value = String(text || '').trim();
    if (!cloud || !/[\u3400-\u9fff\uf900-\ufaff]/.test(value) || value.length > 2000) return deviceTranslate(text, onProgress);
    const localOk = !!(self.CTPLocalMT && self.CTPLocalMT.available());
    let kept = false;
    try { kept = localOk && await self.CTPLocalMT.ready('zh', 'en'); } catch (e) { /* not there */ }
    const browser = 'Translator' in self && failures < 3;
    try {
      return (await cloud.run({
        feature: 'translate', ready: () => kept || browser, good: result => !!(result && result.text),
        warm: localOk && !kept && !browser && self.CTPModels ? ['translate-zhen', () => self.CTPModels.ensure('translate-zhen')] : null,
        local: async () => { const result = await deviceTranslate(text, onProgress); if (!result.text) throw new Error('unavailable'); return result; },
        remote: async stop => ({ text: await cloud.api.translate(value, 'zh', stop), method: 'server_model' }),
      })).value;
    } catch (e) { return { text: null, method: 'unavailable' }; }
  }
  self.CTPTranslator = { translate, getSession, ensureDictionary };
})();
