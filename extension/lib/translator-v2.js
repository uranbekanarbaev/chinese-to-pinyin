/* Sentence translation uses the browser model when available. A dictionary meaning
   is shown only for exact words, never disguised as a sentence translation. */
(() => {
  let session = null, pending = null, failures = 0;
  const timeout = (promise, ms) => Promise.race([promise, new Promise((_,reject) => setTimeout(() => reject(new Error('Translator timed out')), ms))]);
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
  async function translate(text, onProgress) {
    const translator = await getSession(onProgress);
    if (translator) {try{return {text:await timeout(translator.translate(text),20000),method:'browser_model'};}catch{failures++;}}
    const word = String(text || '').trim();
    const hit = window.CDICT?.[word];
    if (hit) return {text:Array.isArray(hit)?String(hit[1]||hit[0]):String(hit),method:'dictionary'};
    return {text:null,method:'unavailable'};
  }
  self.CTPTranslator = { translate, getSession };
})();
