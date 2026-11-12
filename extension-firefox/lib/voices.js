/* The voices the device already has, found and used on any computer: the speech synthesis of the browser lists what the system provides
   (macOS: Tingting, Meijia, Sinji …; Windows: Huihui, Yaoyao, Kangkang …; Android and ChromeOS: Google voices; Edge: Natural voices).
   Nothing is packaged or downloaded for them.
   CTPVoices.list() → Promise<[{ uri, name, lang, local, isDefault }]>, CTPVoices.chinese() / .english(),
   CTPVoices.pick(kind, wantedUri) → the SpeechSynthesisVoice to use (or null: let the browser choose by language),
   CTPVoices.segments(text) → [{ lang: 'zh' | 'en', text }] in reading order. */
(() => {
  const CHINESE = /^(zh|cmn|yue)([-_]|$)/i;
  const ENGLISH = /^en([-_]|$)/i;
  const synth = () => (typeof speechSynthesis !== 'undefined' ? speechSynthesis : null);

  // Voices arrive late in some browsers: wait for them, but not for ever (a device may have none).
  function raw(timeout = 1500) {
    const s = synth();
    if (!s || typeof s.getVoices !== 'function') return Promise.resolve([]);
    const now = s.getVoices();
    if (now && now.length) return Promise.resolve(now);
    return new Promise(resolve => {
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); try { s.removeEventListener('voiceschanged', onChange); } catch (e) { /* old browser */ } resolve(s.getVoices() || []); };
      const onChange = () => { if ((s.getVoices() || []).length) finish(); };
      const timer = setTimeout(finish, timeout);
      try { s.addEventListener('voiceschanged', onChange); } catch (e) { /* old browser */ }
    });
  }
  const describe = v => ({ uri: v.voiceURI || v.name, name: v.name, lang: v.lang, local: v.localService !== false, isDefault: !!v.default });
  // Better sounding first: natural / neural / premium names, then the ones that work without a network.
  const quality = v => (/natural|neural|premium|enhanced|siri|xiaoxiao|yunxi|huihui|tingting|meijia|google/i.test(v.name) ? 2 : 0) + (v.localService !== false ? 1 : 0) + (v.default ? 0.5 : 0);
  function ordered(voices, pattern, firstLang) {
    return voices.filter(v => pattern.test(v.lang || '')).sort((a, b) => {
      const exact = (/^zh[-_]cn$/i.test(a.lang) ? 1 : 0) - (/^zh[-_]cn$/i.test(b.lang) ? 1 : 0);
      const first = firstLang ? ((new RegExp('^' + firstLang + '$', 'i').test(b.lang) ? 1 : 0) - (new RegExp('^' + firstLang + '$', 'i').test(a.lang) ? 1 : 0)) : 0;
      return first || -exact || quality(b) - quality(a);
    });
  }
  async function list() { return (await raw()).map(describe); }
  async function chinese() { return ordered(await raw(), CHINESE, 'zh[-_]CN').map(describe); }
  async function english() { return ordered(await raw(), ENGLISH, 'en[-_]US').map(describe); }
  // The voice to speak with: the one the user chose if this device has it, else the best for the language.
  async function pick(kind, wantedUri) {
    const voices = ordered(await raw(), kind === 'zh' ? CHINESE : ENGLISH, kind === 'zh' ? 'zh[-_]CN' : 'en[-_]US');
    if (wantedUri) { const chosen = voices.find(v => (v.voiceURI || v.name) === wantedUri); if (chosen) return chosen; }
    return voices[0] || null;
  }

  // Latin words (with the apostrophes and the marks between them) are English, the rest is Chinese; marks alone are not spoken.
  function segments(text) {
    const parts = [], latin = /[A-Za-z]+(?:[ '’.,!?\-]+[A-Za-z]+)*[.,!?]*/g, value = String(text || '');
    let at = 0, m;
    const push = (lang, piece) => {
      const t = piece.trim();
      if (!t) return;
      if (lang === 'zh' && !/[㐀-鿿豈-﫿0-9]/.test(t)) return;
      parts.push({ lang, text: t });
    };
    while ((m = latin.exec(value))) { push('zh', value.slice(at, m.index)); push('en', m[0]); at = m.index + m[0].length; }
    push('zh', value.slice(at));
    return parts;
  }
  self.CTPVoices = { list, chinese, english, pick, segments };
})();
