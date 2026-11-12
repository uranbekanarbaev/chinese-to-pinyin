/** The language of the extension: the browser's unless chosen; 28 languages; every string the code shows has its words. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const keys = Object.keys(JSON.parse(read('scripts/i18n/en.json')));
const langs = JSON.parse(read('scripts/i18n/langs.json'));
const node = args => execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8' });

describe('the catalog', () => {
  test('is built from the language files (node scripts/build-i18n.mjs)', () => {
    expect(() => node(['scripts/build-i18n.mjs', '--check'])).not.toThrow();
  });
  test('has all 27 other languages complete: same length and order as the English list, no empty entry, the {placeholders} kept', () => {
    expect(() => node(['scripts/check-i18n.mjs'])).not.toThrow();
    expect(langs.map(l => l.code)).toEqual(['en', 'ar', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt-PT', 'ru', 'sv', 'th', 'pt-BR', 'fil', 'zh-CN', 'tr', 'uk', 'vi']);
  });
  test('English has no text twice', () => expect(new Set(keys).size).toBe(keys.length));
});

describe('every string the code shows is in the list', () => {
  const sources = ['popup-v2.js', 'reader.js', 'ocr-overlay.js', 'selection-icon.js', 'background.js', 'export.js', 'mic-permission.js', 'popup-bootstrap.js', 'docs/documents.js', 'ocr/ocr-client.js', 'lib/language-picker.js'];
  const literal = "'((?:\\\\.|[^'\\\\\\n])*)'";
  const found = new Set();
  for (const file of sources) {
    const code = read('extension/' + file);
    for (const re of [new RegExp(`\\b[tTS]\\(\\s*${literal}`, 'g'), new RegExp(`setStatus\\(\\s*${literal}`, 'g'), new RegExp(`\\bstatus\\(\\s*${literal}`, 'g')]) {
      for (const m of code.matchAll(re)) if (m[1]) found.add(m[1].replace(/\\'/g, "'"));
    }
  }
  for (const file of ['popup-v2.html', 'reader.html', 'mic-permission.html']) {
    const html = read('extension/' + file);
    for (const m of html.matchAll(/<(\w+)((?:\s[^>]*)?\sdata-t(?:="")?(?=[\s>])[^>]*)>([^<]+)<\/\1>/g)) found.add(m[3].trim());
    for (const m of html.matchAll(/data-t-(?:aria|title|placeholder)="" (?:aria-label|title|placeholder)="([^"]+)"/g)) found.add(m[1]);
  }
  test('the code asks for at least a hundred texts', () => expect(found.size).toBeGreaterThan(100));
  test.each([...found])('%s', text => expect(keys).toContain(text));
});

describe('CTPI18n in a page', () => {
  beforeAll(() => { require('../extension/i18n/catalog.js'); require('../extension/lib/i18n.js'); });
  afterEach(() => { CTPI18n.use('en'); document.body.innerHTML = ''; });

  test.each([
    ['en-US', 'en'], ['de-AT', 'de'], ['pt', 'pt-BR'], ['pt-BR', 'pt-BR'], ['pt-PT', 'pt-PT'], ['zh-TW', 'zh-CN'], ['zh-Hans-CN', 'zh-CN'], ['nb', 'no'], ['nn-NO', 'no'],
    ['tl', 'fil'], ['fil-PH', 'fil'], ['in', 'id'], ['uk-UA', 'uk'], ['ar-EG', 'ar'], ['sw', 'en'], ['', 'en'],
  ])('the browser says %s → %s', (tag, code) => expect(CTPI18n.detect(tag)).toBe(code));

  test('t() gives the words of the language, the English text when there are none, and fills in {name}', () => {
    CTPI18n.use('de');
    expect(CTPI18n.t('Settings')).toBe('Einstellungen');
    expect(CTPI18n.t('Could not export: {message}', { message: 'x' })).toBe('Export nicht möglich: x');
    expect(CTPI18n.t('A text nobody translated')).toBe('A text nobody translated');
    CTPI18n.use('en');
    expect(CTPI18n.t('Settings')).toBe('Settings');
  });
  test('use() sets the language of the page, and the direction for Arabic', () => {
    CTPI18n.use('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    CTPI18n.use('ja');
    expect(document.documentElement.dir).toBe('ltr');
  });
  test('apply() writes text and attributes from the English text in the page, and can go back', () => {
    document.body.innerHTML = '<button data-t>Settings</button><button data-t-aria="" aria-label="Close popup">×</button><input data-t-placeholder="" placeholder="Pages: 1-3, 5"><span>no mark</span>';
    CTPI18n.use('fr');
    expect(document.querySelector('button').textContent).toBe('Paramètres');
    expect(document.querySelectorAll('button')[1].getAttribute('aria-label')).toBe('Fermer la fenêtre');
    expect(document.querySelector('input').placeholder).toBe('Pages : 1-3, 5');
    expect(document.querySelector('span').textContent).toBe('no mark');
    CTPI18n.use('en');
    expect(document.querySelector('button').textContent).toBe('Settings');
  });
  test('listeners hear about a change', () => {
    const heard = []; CTPI18n.onChange(code => heard.push(code));
    CTPI18n.use('es'); CTPI18n.use('en');
    expect(heard.slice(-2)).toEqual(['es', 'en']);
  });
  test('save() keeps the choice in storage.sync, load() brings it back and falls back to the browser language', async () => {
    const store = {};
    chrome.storage.sync = { get: jest.fn(async key => ({ [key]: store[key] })), set: jest.fn(async o => Object.assign(store, o)) };
    await CTPI18n.save('hu');
    expect(store.uiLang).toBe('hu');
    CTPI18n.use('en');
    expect(await CTPI18n.load()).toBe('hu');
    store.uiLang = 'klingon';
    expect(await CTPI18n.load()).toBe(CTPI18n.detect(navigator.language));
  });
});

describe('the language button', () => {
  beforeAll(() => { require('../extension/i18n/catalog.js'); require('../extension/lib/i18n.js'); require('../extension/lib/language-picker.js'); });
  beforeEach(() => {
    document.body.innerHTML = '<header id="slot"></header>';
    chrome.storage.sync = { get: jest.fn(async () => ({})), set: jest.fn(async () => {}) };
  });
  afterEach(() => { CTPI18n.use('en'); document.querySelectorAll('.lang-modal').forEach(m => m.remove()); });

  test('shows the flag and the code of the language in use', () => {
    CTPI18n.use('de');
    const button = CTPLanguagePicker.mount(document.getElementById('slot'));
    expect(button.textContent).toBe('🇩🇪DE');
    CTPI18n.use('ja');
    expect(button.textContent).toBe('🇯🇵JA');
  });
  test('opens a window with all 28 languages in their own names, the current one marked; a search narrows them; a click switches', async () => {
    CTPI18n.use('en');
    const button = CTPLanguagePicker.mount(document.getElementById('slot'));
    button.click();
    const modal = document.querySelector('.lang-modal');
    expect(modal.classList.contains('hidden')).toBe(false);
    const items = [...modal.querySelectorAll('.lang-item')];
    expect(items).toHaveLength(28);
    expect(items.map(i => i.querySelector('b').textContent)).toEqual(expect.arrayContaining(['English', 'العربية', 'Deutsch', 'Русский', '日本語', '中文 (简体)', 'Tiếng Việt', 'Українська']));
    expect(modal.querySelector('.lang-item.on b').textContent).toBe('English');
    const search = modal.querySelector('.lang-search');
    search.value = 'germ'; search.dispatchEvent(new Event('input'));
    expect(items.filter(i => !i.hidden).map(i => i.dataset.code)).toEqual(['de']);
    search.value = 'portug'; search.dispatchEvent(new Event('input'));
    expect(items.filter(i => !i.hidden).map(i => i.dataset.code)).toEqual(['pt-PT', 'pt-BR']);
    items.find(i => i.dataset.code === 'ru').click();
    await new Promise(r => setTimeout(r, 0));
    expect(CTPI18n.lang()).toBe('ru');
    expect(chrome.storage.sync.set).toHaveBeenCalledWith({ uiLang: 'ru' });
    expect(modal.classList.contains('hidden')).toBe(true);
    expect(button.textContent).toBe('🇷🇺RU');
  });
  test('Escape and the × close it', () => {
    const button = CTPLanguagePicker.mount(document.getElementById('slot'));
    button.click();
    const modal = document.querySelector('.lang-modal');
    modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(modal.classList.contains('hidden')).toBe(true);
    button.click();
    modal.querySelector('.lang-x').click();
    expect(modal.classList.contains('hidden')).toBe(true);
  });
});
