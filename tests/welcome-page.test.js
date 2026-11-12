/** The welcome page (deploy/static/welcome/): one page, two views — the pin guide and "how to use" (#usage) — chosen by the pin state,
    in the language of the browser; its button talks to the extension (extension/welcome-bridge.js answers). */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const page = read('deploy/static/welcome/index.html');
const { TextEncoder, TextDecoder } = require('util');
global.TextEncoder ||= TextEncoder;
global.TextDecoder ||= TextDecoder;
const { JSDOM } = require('jsdom');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// A fresh page in its own window each time (the page keeps a timer and listeners). `extension(answerFor)` plays welcome-bridge.js.
const windows = [];
function open({ url = '/welcome/', languages = ['en-US'], stored, userAgent } = {}) {
  const dom = new JSDOM(page, {
    url: 'http://localhost:3055' + url, runScripts: 'outside-only', pretendToBeVisual: true,
    beforeParse(w) {
      if (userAgent) Object.defineProperty(w.navigator, 'userAgent', { value: userAgent });
      Object.defineProperty(w.navigator, 'languages', { value: languages });
      Object.defineProperty(w.navigator, 'language', { value: languages[0] });
      w.scrollTo = () => {}; w.ctpTrack = () => {};
      if (stored) w.localStorage.setItem('ctp-welcome-lang', stored);
    },
  });
  windows.push(dom.window);
  const w = dom.window, sent = [], messages = [];
  for (const file of ['deploy/static/welcome/welcome-i18n.js', 'deploy/static/welcome/i18n.js', 'deploy/static/welcome/language-picker.js', 'deploy/static/welcome/welcome.js']) w.eval(read(file));
  const $ = id => w.document.getElementById(id);
  return {
    w, $, sent, messages,
    shown: () => ({ pin: !$('view-pin').hidden, usage: !$('view-usage').hidden }),
    extension(answerFor) {
      w.addEventListener('message', e => {
        const m = e.data;
        if (!m || m.source !== 'family-welcome') return;
        sent.push(m.action); messages.push(m);
        const answer = answerFor(m.action);
        if (answer) w.dispatchEvent(new w.MessageEvent('message', { data: { source: 'family-extension', protocol: 2, product: 'pinyin', id: m.id, ...answer }, origin: w.location.origin, source: w }));
      });
    },
    focus: () => w.dispatchEvent(new w.Event('focus')),
    go: hash => { w.location.hash = hash; },
  };
}
afterEach(() => { while (windows.length) windows.pop().close(); });

describe('which view comes first', () => {
  test('nothing known: the pin guide', () => { const p = open(); expect(p.shown()).toEqual({ pin: true, usage: false }); expect(p.$('pin-title').textContent).toBe('Chinese to Pinyin is installed!'); });
  test('?pinned=0 (put there by the extension): the pin guide', () => { expect(open({ url: '/welcome/?pinned=0' }).shown()).toEqual({ pin: true, usage: false }); });
  test('?pinned=1: how to use, with the note that it is pinned', () => {
    const p = open({ url: '/welcome/?amp_device_id=x&pinned=1' });
    expect(p.shown()).toEqual({ pin: false, usage: true });
    expect(p.$('pinned-note').hidden).toBe(false);
    expect(p.$('usage-title').textContent).toBe('How to use Chinese to Pinyin');
  });
  test('#usage always shows how to use, #pin always the pin guide, whatever the pin state', () => {
    const a = open({ url: '/welcome/?pinned=0#usage' }); expect(a.shown().usage).toBe(true); expect(a.$('pinned-note').hidden).toBe(true);
    expect(open({ url: '/welcome/?pinned=1#pin' }).shown().pin).toBe(true);
  });
  test('"Already pinned? See how to use" goes to #usage on the same page, and "Back to the pin guide" comes back', async () => {
    const p = open();
    expect(p.$('to-usage').getAttribute('href')).toBe('#usage');
    p.go('#usage'); await sleep(30);
    expect(p.shown()).toEqual({ pin: false, usage: true });
    expect(p.$('to-pin').getAttribute('href')).toBe('#pin');
    p.go('#pin'); await sleep(30);
    expect(p.shown()).toEqual({ pin: true, usage: false });
  });
  test('the page is one page: noindex, no second address for the two views', () => {
    expect(page).toMatch(/<meta name="robots" content="noindex,nofollow">/);
    expect(page.match(/<section id="view-/g)).toHaveLength(2);
  });
});

describe('the pin state asked of the extension while the page is open', () => {
  test('pinned a moment later: the guide turns into how to use by itself', async () => {
    const p = open({ url: '/welcome/?pinned=0' });
    p.extension(action => (action === 'status' ? { ok: true, installed: true, pinned: true, state: 'idle' } : null));
    p.focus(); await sleep(60);
    expect(p.shown()).toEqual({ pin: false, usage: true });
    expect(p.$('pinned-note').hidden).toBe(false);
  });
  test('but not when the person chose the pin guide by hand (#pin)', async () => {
    const p = open({ url: '/welcome/?pinned=0#pin' });
    p.extension(action => (action === 'status' ? { ok: true, installed: true, pinned: true, state: 'idle' } : null));
    p.focus(); await sleep(60);
    expect(p.shown().pin).toBe(true);
  });
  test('unpinned again: back to the guide', async () => {
    const p = open({ url: '/welcome/?pinned=1' });
    p.extension(action => (action === 'status' ? { ok: true, installed: true, pinned: false, state: 'idle' } : null));
    p.focus(); await sleep(60);
    expect(p.shown().pin).toBe(true);
  });
  test('answers that do not come from this page and this extension are ignored', async () => {
    const p = open({ url: '/welcome/?pinned=0' });
    p.focus(); await sleep(20);
    p.w.dispatchEvent(new p.w.MessageEvent('message', { data: { source: 'family-extension', protocol: 2, product: 'pinyin', id: 'x', installed: true, pinned: true }, origin: 'https://evil.example', source: p.w }));
    await sleep(30);
    expect(p.shown().pin).toBe(true);
  });
});

describe('"Show pinyin" opens the extension with a sample', () => {
  test('the answer is shown in the language of the person, and success waits for the extension to finish', async () => {
    const p = open({ url: '/welcome/#usage', languages: ['de-DE'] });
    let state = 'running';
    p.extension(action => (action === 'start' ? { ok: true, state: 'running' } : { ok: true, installed: true, pinned: true, state }));
    expect(p.$('try').textContent).toBe('Pinyin anzeigen');
    p.$('try').click(); await sleep(60);
    expect(p.sent).toContain('start');
    expect(p.$('status').textContent).toBe('Probiere es in der Erweiterung aus und komm dann zurück.');
    state = 'complete';
    p.focus(); await sleep(60);
    expect(p.$('status').textContent).toBe('Fertig');
    expect(p.$('try').textContent).toBe('Noch einmal');
    expect(p.$('try').disabled).toBe(false);
  });
  test('an error of the extension is shown in the language too', async () => {
    const p = open({ url: '/welcome/#usage', languages: ['ru-RU'] });
    p.extension(action => (action === 'start' ? { ok: false, error: 'Click the extension icon in the toolbar to open it.' } : null));
    p.$('try').click(); await sleep(60);
    expect(p.$('status').textContent).toBe('Нажмите на значок расширения на панели инструментов, чтобы открыть его.');
    expect(p.$('status').className).toBe('err');
    expect(p.$('try').disabled).toBe(false);
  });
});

describe('the screenshots of the browser the person has', () => {
  test('Chrome', () => { const p = open(); expect(p.$('shot-1').getAttribute('src')).toBe('/welcome/img/pin-1.jpg'); expect(p.$('shot-2').getAttribute('src')).toBe('/welcome/img/pin-2.jpg'); });
  test('Edge', () => {
    const p = open({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0' });
    expect(p.$('shot-1').getAttribute('src')).toBe('/welcome/img/pin-edge-1.jpg');
    expect(p.$('shot-2').getAttribute('src')).toBe('/welcome/img/pin-edge-2.jpg');
  });
  test('Firefox', () => {
    const p = open({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0' });
    expect(p.$('shot-1').getAttribute('src')).toBe('/welcome/img/pin-firefox-1.svg');
    expect(fs.existsSync(path.join(root, 'deploy/static/welcome/img/pin-firefox-2.svg'))).toBe(true);
  });
});

describe('the language', () => {
  test.each([['de-DE', 'de', 'Chinese to Pinyin ist installiert!'], ['ru-RU', 'ru', 'Chinese to Pinyin установлен!'], ['ja', 'ja', 'Chinese to Pinyin をインストールしました！'], ['pt-PT', 'pt-PT', 'O Chinese to Pinyin está instalado!'], ['fr-CA', 'fr', 'Chinese to Pinyin est installé !']])('a browser in %s → %s', (tag, code, title) => {
    const p = open({ languages: [tag] });
    expect(p.w.document.documentElement.lang).toBe(code);
    expect(p.$('pin-title').textContent).toBe(title);
  });
  test('a browser in an unknown language gets English; the first known language of the list wins', () => {
    expect(open({ languages: ['sw-KE'] }).w.document.documentElement.lang).toBe('en');
    expect(open({ languages: ['sw-KE', 'es-MX', 'de'] }).w.document.documentElement.lang).toBe('es');
  });
  test('English first in the list stays English', () => { expect(open({ languages: ['en-GB', 'de'] }).w.document.documentElement.lang).toBe('en'); });
  test('?lang= wins, then the choice kept in this browser, then the browser', () => {
    expect(open({ url: '/welcome/?lang=ja', languages: ['de'], stored: 'ru' }).w.document.documentElement.lang).toBe('ja');
    expect(open({ languages: ['de'], stored: 'ru' }).w.document.documentElement.lang).toBe('ru');
  });
  test('Arabic mirrors the page, and the bar keeps the language button on the right', () => {
    const p = open({ languages: ['ar-EG'] });
    expect(p.w.document.documentElement.dir).toBe('rtl');
    expect(read('deploy/static/welcome/welcome.css')).toMatch(/\.bar-in\{[^}]*direction:ltr/);
  });
  test('the button at the top right opens the list; a choice changes the page at once, the title too, and is kept', async () => {
    const p = open();
    const button = p.$('lang-open');
    expect(button.textContent).toBe('🇺🇸EN');
    button.click();
    p.w.document.querySelector('.lang-item[data-code="ko"]').click(); await sleep(30);
    expect(p.$('pin-title').textContent).toBe('Chinese to Pinyin이 설치되었습니다!');
    expect(p.w.document.title).toBe('Chinese to Pinyin: 설치됨');
    expect(p.w.localStorage.getItem('ctp-welcome-lang')).toBe('ko');
    expect(button.textContent).toBe('🇰🇷KO');
  });
  test('the screenshots have texts in the language too', () => {
    expect(open({ languages: ['it'] }).$('shot-1').alt).toBe('Fissa Chinese to Pinyin nel menu delle estensioni del browser');
  });
});

describe('the six steps of "how to use" are shown with a real screenshot each', () => {
  test('six images, in order, with their size given (no jumping while they load), each light enough', () => {
    const p = open({ url: '/welcome/#usage' });
    const images = [...p.w.document.querySelectorAll('#view-usage .shot img')];
    expect(images.map(i => i.getAttribute('src'))).toEqual([1, 2, 3, 4, 5, 6].map(n => `/welcome/img/step-${n}.jpg`));
    for (const image of images) {
      expect(Number(image.getAttribute('width'))).toBeGreaterThan(0);
      expect(Number(image.getAttribute('height'))).toBeGreaterThan(0);
      expect(fs.statSync(path.join(root, 'deploy/static', image.getAttribute('src'))).size).toBeLessThan(250 * 1024);
    }
  });
  test('each step is its own card with a number, a title and a line of text above its picture', () => {
    const p = open({ url: '/welcome/#usage' });
    const cards = [...p.w.document.querySelectorAll('#view-usage .step')];
    expect(cards).toHaveLength(6);
    cards.forEach((card, i) => {
      expect(card.querySelector('.num').textContent).toBe(String(i + 1));
      expect(card.querySelector('h2').textContent.length).toBeGreaterThan(3);
      expect(card.querySelector('.shot img')).not.toBeNull();
    });
  });
  test('a screenshot opens large when pressed, and closes with a click or Escape', () => {
    const p = open({ url: '/welcome/#usage' });
    const zoom = p.$('zoom');
    expect(zoom.hidden).toBe(true);
    p.w.document.querySelector('#view-usage .shot img').click();
    expect(zoom.hidden).toBe(false);
    expect(zoom.querySelector('img').getAttribute('src')).toMatch(/step-1\.jpg$/);
    zoom.click();
    expect(zoom.hidden).toBe(true);
    p.w.document.querySelector('.shot img').click();
    p.w.document.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(zoom.hidden).toBe(true);
  });
  test('the words around the pictures follow the language', () => {
    const p = open({ url: '/welcome/#usage', languages: ['de-DE'] });
    expect(p.w.document.querySelector('#view-usage .step h2').textContent).toBe('Das Fenster öffnen');
  });
  const pictures = p => [...p.w.document.querySelectorAll('#view-usage .shot img')].map(i => i.getAttribute('src'));
  test('the pictures show the interface of the extension in the language of the page, and change with it', async () => {
    const p = open({ url: '/welcome/#usage', languages: ['ko-KR'] });
    expect(pictures(p)).toEqual([1, 2, 3, 4, 5, 6].map(n => `/welcome/img/ko/step-${n}.jpg`));
    p.w.document.getElementById('lang-open').click();
    p.w.document.querySelector('.lang-item[data-code="en"]').click(); await sleep(30);
    expect(pictures(p)).toEqual([1, 2, 3, 4, 5, 6].map(n => `/welcome/img/step-${n}.jpg`));
    p.w.document.getElementById('lang-open').click();
    p.w.document.querySelector('.lang-item[data-code="pt-BR"]').click(); await sleep(30);
    expect(pictures(p)[0]).toBe('/welcome/img/pt-BR/step-1.jpg');
  });
  test('a language without its pictures falls back to the English ones', () => {
    const p = open({ url: '/welcome/#usage', languages: ['th'] });
    const image = p.w.document.querySelector('#view-usage .shot img');
    expect(image.getAttribute('src')).toBe('/welcome/img/th/step-1.jpg');
    image.onerror();
    expect(image.getAttribute('src')).toBe('/welcome/img/step-1.jpg');
  });
  test('every language folder of pictures that exists has all six, each of them light (the rest fall back to English)', () => {
    const langs = JSON.parse(read('scripts/i18n/langs.json')).map(l => l.code);
    expect(langs.length).toBe(28);
    const folder = code => path.join(root, 'deploy/static/welcome/img', code === 'en' ? '' : code);
    for (const code of langs.filter(c => c === 'en' || fs.existsSync(folder(c)))) {
      for (const n of [1, 2, 3, 4, 5, 6]) {
        const file = path.join(root, 'deploy/static/welcome/img', code === 'en' ? '' : code, `step-${n}.jpg`);
        expect(fs.existsSync(file)).toBe(true);
        expect(fs.statSync(file).size).toBeLessThan(250 * 1024);
      }
    }
  });
});

describe('the language of the page and the language of the extension are one', () => {
  const status = lang => action => (action === 'status' ? { ok: true, installed: true, pinned: true, state: 'idle', lang } : { ok: true });
  test('the extension opens the page in its own language (?lang=), and the page keeps it', () => {
    const p = open({ url: '/welcome/?amp_device_id=x&pinned=1&lang=de', languages: ['en-US'] });
    expect(p.w.document.documentElement.lang).toBe('de');
    expect(p.$('usage-title').textContent).toBe('So benutzt du Chinese to Pinyin');
  });
  test('a language chosen in the extension reaches the page a moment later', async () => {
    const p = open({ languages: ['en-US'] });
    p.extension(status('fr')); p.focus(); await sleep(40);
    expect(p.w.document.documentElement.lang).toBe('fr');
    expect(p.$('pin-title').textContent).toBe('Chinese to Pinyin est installé !');
    expect(p.w.localStorage.getItem('ctp-welcome-lang')).toBe('fr');
    expect(new URL(p.w.location.href).searchParams.get('lang')).toBe('fr');
  });
  test('a language the page does not have is not taken', async () => {
    const p = open({ languages: ['en-US'] });
    p.extension(status('xx')); p.focus(); await sleep(40);
    expect(p.w.document.documentElement.lang).toBe('en');
  });
  test('a choice at the top right is told to the extension', async () => {
    const p = open({ languages: ['en-US'] });
    p.extension(status('en'));
    p.w.document.getElementById('lang-open').click();
    p.w.document.querySelector('.lang-item[data-code="ja"]').click(); await sleep(40);
    expect(p.messages.filter(m => m.action === 'language').map(m => m.lang)).toEqual(['ja']);
    expect(new URL(p.w.location.href).searchParams.get('lang')).toBe('ja');
  });
  test('the extension that has not heard of the choice yet does not turn the page back', async () => {
    const p = open({ languages: ['en-US'] });
    p.extension(status('en'));                                  // still English there
    p.w.document.getElementById('lang-open').click();
    p.w.document.querySelector('.lang-item[data-code="ko"]').click(); await sleep(30);
    p.focus(); await sleep(40);
    expect(p.w.document.documentElement.lang).toBe('ko');
  });
  test('without the extension the page is simply in the language of the browser or the choice made here', async () => {
    const p = open({ languages: ['it-IT'] });
    p.w.document.getElementById('lang-open').click();
    p.w.document.querySelector('.lang-item[data-code="es"]').click(); await sleep(1900);
    expect(p.w.document.documentElement.lang).toBe('es');
  });
});

describe('welcome-bridge.js (the content script between the page and the extension)', () => {
  function bridge() {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://pinyinconvert.com/welcome/', runScripts: 'outside-only' });
    const w = dom.window, calls = [];
    windows.push(w);
    w.chrome = { runtime: { lastError: null, sendMessage: (m, cb) => { calls.push(m); cb({ ok: true, echo: m.action, lang: m.lang }); } } };
    w.eval(read('extension/welcome-bridge.js'));
    const replies = [];
    w.addEventListener('message', e => { if (e.data && e.data.source === 'family-extension') replies.push(e.data); });
    const ask = data => w.dispatchEvent(new w.MessageEvent('message', { data: { source: 'family-welcome', protocol: 2, product: 'pinyin', id: 'a1', ...data }, origin: 'https://pinyinconvert.com', source: w }));
    return { calls, replies, ask, w };
  }
  test('start, status and language are passed on (the language with its code), and the answer goes back with the same id', async () => {
    const b = bridge();
    b.ask({ action: 'start' }); b.ask({ action: 'status' }); b.ask({ action: 'language', lang: 'de' }); await sleep(40);
    expect(b.calls).toEqual([{ type: 'WELCOME_REQUEST', action: 'start', lang: undefined }, { type: 'WELCOME_REQUEST', action: 'status', lang: undefined }, { type: 'WELCOME_REQUEST', action: 'language', lang: 'de' }]);
    expect(b.replies.map(r => r.id)).toEqual(['a1', 'a1', 'a1']);
  });
  test('a language that is not a short text, and any other action, is not passed on', async () => {
    const b = bridge();
    b.ask({ action: 'language' }); b.ask({ action: 'language', lang: { x: 1 } }); b.ask({ action: 'language', lang: 'x'.repeat(40) }); b.ask({ action: 'wipe' }); await sleep(40);
    expect(b.calls).toEqual([]);
  });
});

describe('the page files', () => {
  test('every text the page shows has its words (the welcome list of scripts/i18n/welcome/en.json)', () => {
    const keys = Object.keys(JSON.parse(read('scripts/i18n/welcome/en.json')));
    const found = new Set();
    for (const m of page.matchAll(/<(\w+)((?:\s[^>]*)?\sdata-t(?:=""|="[^"]*")?(?=[\s>])[^>]*)>([^<]+)<\/\1>/g)) found.add(m[3].trim());
    for (const m of page.matchAll(/data-t-alt="" alt="([^"]+)"/g)) found.add(m[1]);
    const code = read('deploy/static/welcome/welcome.js');
    for (const m of code.matchAll(/\bt\('((?:\\.|[^'\\])*)'\)|setSay\('((?:\\.|[^'\\])*)'|error: '((?:\\.|[^'\\])*)'/g)) found.add((m[1] || m[2] || m[3]).replace(/\\'/g, "'"));
    for (const m of code.matchAll(/(?:answer && answer\.error \|\| |retry \? )'([^']+)'/g)) found.add(m[1]);
    found.add('Chinese to Pinyin: installed'); found.add('Show pinyin'); found.add('Try again');
    expect(found.size).toBeGreaterThan(30);
    for (const text of found) expect(keys).toContain(text);
  });
  test('the language module and picker are the very files of the extension', () => {
    for (const [site, ext] of [['i18n.js', 'lib/i18n.js'], ['language-picker.js', 'lib/language-picker.js'], ['language-picker.css', 'lib/language-picker.css']]) {
      expect(read('deploy/static/welcome/' + site)).toBe(read('extension/' + ext));
    }
  });
  test('the screenshots are small (the old ones were 3 MB each)', () => {
    for (const file of ['pin-1.jpg', 'pin-2.jpg', 'pin-edge-1.jpg', 'pin-edge-2.jpg']) expect(fs.statSync(path.join(root, 'deploy/static/welcome/img', file)).size).toBeLessThan(250 * 1024);
  });
  test('the extension opens this page, and the older pages stay where they are for installed copies', () => {
    expect(read('extension/background.js')).toContain("const WELCOME_URL   = 'https://pinyinconvert.com/welcome/';");
    expect(fs.existsSync(path.join(root, 'deploy/static/welcome-page/chinese-to-pinyin.html'))).toBe(true);
  });
});
