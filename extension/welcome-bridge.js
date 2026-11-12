// Runs only on pinyinconvert.com/welcome/ (and the older welcome-page/…): passes the "Show pinyin" button's request to the extension and the answer back.
(() => {
  if (window.top !== window || location.origin !== 'https://pinyinconvert.com') return;
  window.addEventListener('message', e => {
    const m = e.data;
    if (e.source !== window || e.origin !== location.origin || !m || m.source !== 'family-welcome' || m.protocol !== 2 || m.product !== 'pinyin') return;
    if (typeof m.id !== 'string' || m.id.length > 80 || (m.action !== 'start' && m.action !== 'status')) return;
    const reply = r => window.postMessage({ source: 'family-extension', protocol: 2, product: 'pinyin', id: m.id, ...r }, location.origin);
    try {
      chrome.runtime.sendMessage({ type: 'WELCOME_REQUEST', action: m.action }, r => {
        if (chrome.runtime.lastError || !r) reply({ ok: false, error: 'Reload this page and try again.' });
        else reply(r);
      });
    } catch (_) { reply({ ok: false, error: 'Reload this page and try again.' }); }
  });
})();
