/* The welcome page: one page, two views.
     #pin    (the start while the icon is not on the toolbar)   the pin guide: two screenshots and "Already pinned? See how to use"
     #usage  (the start once the icon is pinned)                how to use, step by step, with a button that opens the extension with a sample
   Which one comes first is decided by the pin state the extension reads from the browser (chrome.action.getUserSettings):
   it is in the address (?pinned=1 or 0, put there by the extension a moment after the install) and the page asks the extension
   again every moment (welcome-bridge.js in the extension answers), so the guide changes by itself when the icon gets pinned.
   The language is the browser's unless one was chosen with the button at the top right (kept in this browser). It is the same language
   as the extension's: the extension puts its own in the address when it opens the page, the page tells the extension about a choice made
   here, and the page asks again with every status (the choice made in the extension's settings reaches the page within a moment). */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const I = self.CTPI18n;
  const t = key => I.t(key);
  const track = (name, props) => { try { if (window.ctpTrack) window.ctpTrack(name, props); } catch (e) { /* analytics never matters */ } };
  const params = new URLSearchParams(location.search);
  const ua = navigator.userAgent;
  const browser = /Firefox\//.test(ua) ? 'firefox' : /Edg\//.test(ua) ? 'edge' : 'chrome';

  // ---- the language -----------------------------------------------------------------------------------------------------
  const STORE = 'ctp-welcome-lang';
  const keep = code => { try { localStorage.setItem(STORE, code); } catch (e) { /* not kept */ } };
  const kept = () => { try { return localStorage.getItem(STORE); } catch (e) { return null; } };
  let changedHere = 0;                                         // when the person last chose a language on this page
  const inAddress = code => { try { const u = new URL(location.href); u.searchParams.set('lang', code); history.replaceState(null, '', u); } catch (e) { /* the address stays */ } };
  I.save = async code => {
    I.use(code); keep(I.lang()); inAddress(I.lang()); changedHere = Date.now();
    track('welcome_language_changed', { language: I.lang() });
    request('language', { lang: I.lang() });                    // the extension follows (nothing happens without it)
    return I.lang();
  };
  function startLanguage() {
    const wanted = [params.get('lang'), kept()].find(code => code && I.langs.some(l => l.code === code));
    if (wanted) return I.use(wanted);
    for (const tag of (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language])) {
      const code = I.detect(tag);
      if (code !== 'en' || /^en/i.test(tag || '')) return I.use(code);
    }
    return I.use('en');
  }

  // ---- the screenshots of the browser the person has ------------------------------------------------------------------------
  const shots = { edge: ['/welcome/img/pin-edge-1.jpg', '/welcome/img/pin-edge-2.jpg'], firefox: ['/welcome/img/pin-firefox-1.svg', '/welcome/img/pin-firefox-2.svg'] }[browser];
  if (shots) { $('shot-1').src = shots[0]; $('shot-2').src = shots[1]; $('shot-1').removeAttribute('width'); $('shot-1').removeAttribute('height'); $('shot-2').removeAttribute('width'); $('shot-2').removeAttribute('height'); }

  // ---- the six "how to use" pictures: the interface of the extension in the language of the page (English where a language has none) ----
  function stepPictures() {
    const lang = I.lang();
    document.querySelectorAll('img[data-step]').forEach(img => {
      const english = '/welcome/img/step-' + img.dataset.step + '.jpg';
      const wanted = lang === 'en' ? english : '/welcome/img/' + lang + '/step-' + img.dataset.step + '.jpg';
      if (img.getAttribute('src') === wanted) return;
      img.onerror = () => { img.onerror = null; img.src = english; };
      img.src = wanted;
    });
  }

  // ---- the views -----------------------------------------------------------------------------------------------------------
  let pinned = params.get('pinned') === '1' ? true : params.get('pinned') === '0' ? false : null;   // null: not known
  let shown = null;
  const hashView = () => (location.hash === '#usage' ? 'usage' : location.hash === '#pin' ? 'pin' : null);
  const wantedView = () => hashView() || (pinned === true ? 'usage' : 'pin');
  function show(view, instant) {
    const note = $('pinned-note');
    note.hidden = !(pinned === true && view === 'usage');
    if (view === shown) return;
    shown = view;
    $('view-pin').hidden = view !== 'pin';
    $('view-usage').hidden = view !== 'usage';
    document.body.dataset.view = view;
    if (!instant) window.scrollTo({ top: 0, behavior: 'auto' });
    track('welcome_view_shown', { view, pinned: pinned === null ? 'unknown' : pinned });
  }
  window.addEventListener('hashchange', () => show(wantedView()));
  $('to-usage').addEventListener('click', () => track('welcome_usage_link_clicked', { from: 'pin_guide' }));

  // ---- the extension (welcome-bridge.js answers this protocol) --------------------------------------------------------------
  const pending = new Map();
  function request(action, extra) {
    return new Promise(resolve => {
      const id = (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random();
      const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'Reload this page and try again.' }); }, action === 'start' ? 15000 : 1800);
      pending.set(id, { resolve, timer });
      window.postMessage({ source: 'family-welcome', protocol: 2, product: 'pinyin', id, action, ...(extra || {}) }, location.origin);
    });
  }
  window.addEventListener('message', e => {
    const m = e.data;
    if (e.source !== window || e.origin !== location.origin || !m || m.source !== 'family-extension' || m.protocol !== 2 || m.product !== 'pinyin') return;
    const waiting = pending.get(m.id);
    if (waiting) { clearTimeout(waiting.timer); pending.delete(m.id); waiting.resolve(m); }
  });

  // ---- "Try it now" ---------------------------------------------------------------------------------------------------------
  let busy = false, retry = false, say = { text: '', kind: '' };
  const status = $('status');
  function drawTry() {
    $('try').textContent = t(retry ? 'Try again' : 'Show pinyin');
    status.textContent = say.text ? t(say.text) : '';
    status.className = say.kind;
  }
  function setSay(text, kind) { say = { text: text || '', kind: kind || '' }; drawTry(); }
  $('try').addEventListener('click', async () => {
    if (busy) return;
    busy = true; $('try').disabled = true; setSay('Opening the extension…');
    track('welcome_try_clicked', { pinned: pinned === null ? 'unknown' : pinned });
    const answer = await request('start');
    if (!answer || !answer.ok) { busy = false; $('try').disabled = false; setSay(answer && answer.error || 'Could not open the extension.', 'err'); }
    else setSay('Try it in the extension, then come back.');
  });

  let checking = false;
  async function check() {
    if (checking || document.visibilityState === 'hidden') return;
    checking = true;
    try {
      const answer = await request('status');
      if (!answer || !answer.installed) return;
      // the extension's language wins, unless the person has just chosen another one here (the extension has not heard of it yet)
      if (typeof answer.lang === 'string' && answer.lang !== I.lang() && Date.now() - changedHere > 4000 && I.langs.some(l => l.code === answer.lang)) {
        I.use(answer.lang); keep(answer.lang); inAddress(answer.lang);
      }
      if (typeof answer.pinned === 'boolean' && answer.pinned !== pinned) {
        pinned = answer.pinned;
        show(wantedView());                                    // pinned just now (or unpinned): the guide follows, unless a view was chosen by hand
        if (pinned) track('welcome_pinned_detected', {});
      }
      if (answer.state === 'complete' && busy) { busy = false; retry = true; $('try').disabled = false; setSay('Done', 'ok'); }
      else if (answer.state === 'error' && busy) { busy = false; $('try').disabled = false; setSay(answer.error || 'Could not finish. Please try again.', 'err'); }
    } finally { checking = false; }
  }
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', check);
  setInterval(check, 1500);

  // ---- a screenshot opens large when it is pressed ------------------------------------------------------------------------------
  const zoom = $('zoom');
  document.addEventListener('click', e => {
    const image = e.target && e.target.closest && e.target.closest('.shot img');
    if (!image) return;
    zoom.querySelector('img').src = image.currentSrc || image.src;
    zoom.hidden = false;
    track('welcome_screenshot_zoomed', {});
  });
  zoom.addEventListener('click', () => { zoom.hidden = true; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') zoom.hidden = true; });

  // ---- start ------------------------------------------------------------------------------------------------------------------
  startLanguage();
  I.onChange(() => { document.title = t('Chinese to Pinyin: installed'); drawTry(); stepPictures(); });
  stepPictures();
  document.title = t('Chinese to Pinyin: installed');
  if (self.CTPLanguagePicker) self.CTPLanguagePicker.mount($('lang-slot'));
  drawTry();
  show(wantedView(), true);
  track('приветственная_страница_открыта', { 'браузер': browser, 'версия_страницы': 'v3', 'закреплено': pinned === null ? 'неизвестно' : pinned });
  check();
})();
