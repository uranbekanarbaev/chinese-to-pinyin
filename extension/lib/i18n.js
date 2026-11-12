/* CTPI18n — the words of the extension in the language of the person.
     CTPI18n.t('Listen')                      the text in the current language (the English text itself when there is none)
     CTPI18n.t('Copied {what}', { what })     {name} is filled in
     CTPI18n.apply(root)                      writes the language into elements marked data-t (text) and data-t-title / data-t-aria /
                                              data-t-placeholder / data-t-alt (attributes); the English text in the page is the key
     CTPI18n.use('de')                        switches; listeners from onChange run
     CTPI18n.load()                           the saved choice (storage.sync uiLang), else the language of the browser
   The language is the browser's unless the person picked another one. Strings live in i18n/catalog.js (built from scripts/i18n/). */
(() => {
  const data = self.CTP_I18N || { langs: [], strings: {} };
  const codes = new Set(data.langs.map(l => l.code));
  // a browser tag → one of our codes: zh-TW → zh-CN, pt → pt-BR, nb → no, tl → fil, anything unknown → en
  function detect(tag) {
    const raw = String(tag || '').replace('_', '-').toLowerCase();
    if (!raw) return 'en';
    if (/^pt-(pt|ao|mz)/.test(raw)) return 'pt-PT';
    if (raw.startsWith('pt')) return 'pt-BR';
    if (raw.startsWith('zh')) return 'zh-CN';
    const base = raw.split('-')[0];
    if (base === 'nb' || base === 'nn') return 'no';
    if (base === 'tl') return 'fil';
    if (base === 'in') return 'id';
    return codes.has(base) ? base : 'en';
  }
  const browserTag = () => { try { return (self.chrome && chrome.i18n && chrome.i18n.getUILanguage && chrome.i18n.getUILanguage()) || (self.navigator && navigator.language) || 'en'; } catch (_) { return 'en'; } };
  let current = detect(browserTag());
  const listeners = [];
  const info = code => data.langs.find(l => l.code === code) || data.langs[0] || { code: 'en', name: 'English' };
  function t(key, vars) {
    const table = data.strings[current];
    let text = (table && table[key]) || key;
    if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? vars[name] : m));
    return text;
  }
  function paint() {
    const doc = self.document;
    if (!doc || !doc.documentElement) return;
    doc.documentElement.lang = current;
    doc.documentElement.dir = info(current).dir || 'ltr';
  }
  function apply(root) {
    const doc = self.document;
    if (!doc) return;
    const scope = root || doc;
    const attributes = [['data-t-title', 'title', 'data-tk-title'], ['data-t-aria', 'aria-label', 'data-tk-aria'], ['data-t-placeholder', 'placeholder', 'data-tk-placeholder'], ['data-t-alt', 'alt', 'data-tk-alt']];
    scope.querySelectorAll('[data-t],[data-t-title],[data-t-aria],[data-t-placeholder],[data-t-alt]').forEach(el => {
      if (el.hasAttribute('data-t')) {
        if (el.getAttribute('data-tk') === null) el.setAttribute('data-tk', el.getAttribute('data-t') || el.textContent.trim());
        el.textContent = t(el.getAttribute('data-tk'));
      }
      for (const [marker, attribute, store] of attributes) {
        if (!el.hasAttribute(marker)) continue;
        if (el.getAttribute(store) === null) el.setAttribute(store, el.getAttribute(marker) || el.getAttribute(attribute) || '');
        el.setAttribute(attribute, t(el.getAttribute(store)));
      }
    });
  }
  function use(code) {
    current = codes.has(code) ? code : detect(code);
    paint(); apply();
    for (const fn of listeners) { try { fn(current); } catch (_) { /* one listener never stops the others */ } }
    return current;
  }
  async function load() {
    let saved = null;
    try { saved = (await chrome.storage.sync.get('uiLang')).uiLang; } catch (_) { /* no storage: the browser's language */ }
    return use(codes.has(saved) ? saved : detect(browserTag()));
  }
  async function save(code) {
    use(code);
    try { await chrome.storage.sync.set({ uiLang: current }); } catch (_) { /* the choice lasts until the page closes */ }
    return current;
  }
  paint();
  self.CTPI18n = { t, apply, use, load, save, detect, info, langs: data.langs, lang: () => current, onChange: fn => { listeners.push(fn); } };
})();
