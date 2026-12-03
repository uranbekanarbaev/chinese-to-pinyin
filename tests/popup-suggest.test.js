/** The REAL popup in jsdom: the small button that offers the box that fits what was typed, and the ← button. */
const fs = require('fs');
const path = require('path');
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const click = element => element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const main = () => document.querySelector('main');
const type = (element, value) => {
  if (element.id === 'source') element.textContent = value; else element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
};
const waitForHint = () => sleep(520);
const editorText = () => { const copy = $('source').cloneNode(true); copy.querySelectorAll('rt,.py-only,.gloss-en,.gloss-zh ruby rt').forEach(n => n.remove()); return copy.textContent.replace(/\s+/g, ''); };
const hint = () => ({ shown: !$('suggest').classList.contains('hidden'), label: $('suggest-label').textContent, buttons: [$('suggest-1'), $('suggest-2')].filter(b => !b.classList.contains('hidden')).map(b => b.textContent) });
const inMode = () => (main().classList.contains('pinyin-input-mode') ? 'pinyin' : main().classList.contains('english-input-mode') ? 'english' : 'chinese');
const leave = async () => { for (let i = 0; i < 3 && inMode() !== 'chinese'; i++) { click($('clear')); await sleep(40); } };

beforeAll(async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'extension', 'popup-v2.html'), 'utf8');
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  global.PinyinPro = require('pinyin-pro');
  global.CTPTranslator = { translate: jest.fn(async () => ({ text: 'Hello', method: 'stub' })) };
  global.track = jest.fn();
  global.__ctpPopupReady = jest.fn();
  if (!window.crypto.randomUUID) window.crypto.randomUUID = () => '00000000-0000-0000-0000-000000000000';
  require('../extension/lib/pinyin-ime.js');
  require('../extension/lib/text-kind.js');
  global.CTP_GLOSS = { '谢谢': 'to thank', '图书馆': 'library' };
  global.CTP_PHRASES = { 'thank you': ['谢谢'] };
  require('../extension/lib/english-lookup.js');
  const append = document.head.appendChild.bind(document.head);
  document.head.appendChild = node => {
    if (node.tagName === 'SCRIPT' && /ime-data\.js$/.test(node.src)) { require('../extension/lib/ime-data.js'); setTimeout(() => node.onload && node.onload(), 0); return node; }
    if (node.tagName === 'SCRIPT' && /(gloss|phrases|hsk-words|lexicon-data)\.js$/.test(node.src)) { setTimeout(() => node.onload && node.onload(), 0); return node; }
    return append(node);
  };
  chrome.action = { setBadgeText: jest.fn(async () => {}) };
  jest.isolateModules(() => require('../extension/popup-v2.js'));
  await sleep(20);
  $('source').contentEditable = 'true';
});

afterEach(async () => { await leave(); click($('clear')); await sleep(30); $('suggest').classList.add('hidden'); });

const waitForChips = async () => { for (let i = 0; i < 60 && !document.querySelector('#suggest-cands .cand'); i++) await sleep(50); };
const chips = () => [...document.querySelectorAll('#suggest-cands .cand')].map(b => b.textContent);
const caretAt = n => { const node = [...$('source').childNodes].find(x => x.nodeType === 3) || $('source').firstChild; const r = document.createRange(); r.setStart(node, n); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };

// owner, 2026-12-02: letters typed in the text get candidates at once (characters as pinyin, the Chinese as English), never a "switch to…" button
describe('in the plain text view', () => {
  test('pinyin typed there offers the characters at once, and a tap puts them in the text', async () => {
    type($('source'), 'nihao'); await waitForHint(); await waitForChips();
    expect(hint().shown).toBe(true);
    expect(hint().buttons).toEqual([]);
    expect(chips()[0]).toBe('1 你好');
    document.querySelector('#suggest-cands .cand').click(); await sleep(60);
    expect(inMode()).toBe('chinese');
    expect(editorText()).toBe('你好');
  });
  test('pinyin with tone marks gets the characters too', async () => {
    type($('source'), 'nǐ hǎo'); await waitForHint(); await waitForChips();
    expect(chips()).toContain('1 你好');
  });
  test('English gets its Chinese, marked EN, and a tap puts it in the text', async () => {
    type($('source'), 'thank you'); await waitForHint(); await sleep(60);
    expect(chips()).toContain('EN 谢谢');
    expect(hint().buttons).toEqual([]);
    document.querySelector('#suggest-cands .cand-en').click(); await sleep(60);
    expect(editorText()).toBe('谢谢');
  });
  test('letters typed in the middle of the text are replaced right there', async () => {
    type($('source'), '你好nihao世界'); caretAt(7); $('source').dispatchEvent(new Event('input', { bubbles: true })); await waitForHint();
    expect(chips()[0]).toBe('1 你好');
    document.querySelector('#suggest-cands .cand').click(); await sleep(60);
    expect(editorText()).toBe('你好你好世界');
  });
  test('Chinese, one letter and an empty field offer nothing; the hint goes when the text is gone', async () => {
    type($('source'), '你好'); await waitForHint(); expect(hint().shown).toBe(false);
    type($('source'), 'h'); await waitForHint(); expect(hint().shown).toBe(false);
    type($('source'), 'hello'); await waitForHint(); expect(hint().shown).toBe(true);
    type($('source'), ''); await waitForHint(); expect(hint().shown).toBe(false);
  });
  test('the hint is not drawn on every key: it waits for a pause in typing', async () => {
    type($('source'), 'hello'); await sleep(100);
    expect(hint().shown).toBe(false);
    await sleep(450);
    expect(hint().shown).toBe(true);
  });
});

describe('the hint can be closed', () => {
  test('✕ hides it while the same text is being worked on, and it comes back for the next piece of work', async () => {
    type($('source'), 'thank you'); await waitForHint();
    expect(hint().shown).toBe(true);
    click($('suggest-close'));
    expect(hint().shown).toBe(false);
    type($('source'), 'thank you very much'); await waitForHint();           // still the same piece of text: stays away
    expect(hint().shown).toBe(false);
    type($('source'), ''); await waitForHint();                                // the text is gone: that was the end of it
    type($('source'), 'hello'); await waitForHint();                           // a new piece of text: the hint is back
    expect(hint().shown).toBe(true);
  });
  test('it comes back when another box is opened', async () => {
    type($('source'), 'thank you'); await waitForHint();
    click($('suggest-close'));
    click($('pinyin-input-toggle')); await sleep(60);
    type($('pinyin-input'), 'where is the library'); await waitForHint();
    expect(hint().shown).toBe(true);
    expect(hint().buttons).toEqual(['English → 汉字']);
  });
  test('the dismissal is counted', async () => {
    type($('source'), 'hello'); await waitForHint();
    click($('suggest-close'));
    expect(track).toHaveBeenCalledWith('mode_suggestion_dismissed', expect.objectContaining({ from: 'chinese' }));
  });
});

describe('where the hint is', () => {
  test('in the text view it is inside the text area; in a helper box it is right under that box', async () => {
    type($('source'), 'thank you'); await waitForHint();
    expect($('suggest').parentNode.classList.contains('source-wrap')).toBe(true);
    expect($('suggest').classList.contains('floating')).toBe(true);
    expect($('suggest').style.top).toMatch(/^\d+px$/);
    click($('pinyin-input-toggle')); await sleep(60);
    type($('pinyin-input'), 'where is the library'); await waitForHint();
    expect($('suggest').previousElementSibling).toBe($('pinyin-input-panel'));
    expect($('suggest').classList.contains('floating')).toBe(false);
  });
});

describe('in Pinyin → 汉字', () => {
  beforeEach(async () => { click($('pinyin-input-toggle')); await sleep(60); });
  test('Chinese typed in the pinyin box offers Chinese → pinyin: back to the text view with those characters', async () => {
    type($('pinyin-input'), '你好吗'); await waitForHint();
    expect(hint()).toEqual({ shown: true, label: 'Looks like Chinese', buttons: ['Chinese → pinyin'] });
    click($('suggest-1')); await sleep(60);
    expect(inMode()).toBe('chinese');
    expect(editorText()).toBe('你好吗');
  });
  test('English typed in the pinyin box offers English → 汉字', async () => {
    type($('pinyin-input'), 'where is the library'); await waitForHint();
    expect(hint().buttons).toEqual(['English → 汉字']);
    click($('suggest-1')); await sleep(80);
    expect(inMode()).toBe('english');
    expect($('english-input').value).toBe('where is the library');
  });
  test('pinyin in the pinyin box offers nothing', async () => {
    type($('pinyin-input'), 'ni hao'); await waitForHint();
    expect(hint().shown).toBe(false);
  });
});

describe('in English → 汉字', () => {
  beforeEach(async () => { click($('english-input-toggle')); await sleep(60); });
  test('pinyin typed in the English box offers Pinyin → 汉字 and carries it over', async () => {
    type($('english-input'), 'ni3 hao3'); await waitForHint();
    expect(hint().buttons).toEqual(['Pinyin → 汉字']);
    click($('suggest-1')); await sleep(80);
    expect(inMode()).toBe('pinyin');
    expect($('pinyin-input').value).toBe('ni3 hao3');
  });
  test('Chinese typed in the English box offers Chinese → pinyin', async () => {
    type($('english-input'), '谢谢'); await waitForHint();
    expect(hint().buttons).toEqual(['Chinese → pinyin']);
  });
  test('a short English word that is also pinyin offers nothing here: English is most likely what was meant', async () => {
    type($('english-input'), 'you'); await waitForHint();
    expect(hint().shown).toBe(false);
  });
});

describe('the ← button', () => {
  test('in Pinyin → 汉字 it goes back to the plain text view', async () => {
    click($('pinyin-input-toggle')); await sleep(60);
    expect($('clear').getAttribute('aria-label')).toBe('Back to the text');
    click($('clear')); await sleep(60);
    expect(inMode()).toBe('chinese');
    expect($('pinyin-input-toggle').getAttribute('aria-pressed')).toBe('false');
    expect($('clear').getAttribute('aria-label')).toBe('Clear text');
  });
  test('in English → 汉字 it goes back to the plain text view', async () => {
    click($('english-input-toggle')); await sleep(60);
    click($('clear')); await sleep(60);
    expect(inMode()).toBe('chinese');
    expect($('english-input-toggle').getAttribute('aria-pressed')).toBe('false');
  });
  test('in the plain view it clears the text', async () => {
    type($('source'), '你好'); click($('clear')); await sleep(30);
    expect($('source').textContent).toBe('');
  });
});
