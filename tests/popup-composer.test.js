/**
 * The REAL popup (popup-v2.html + popup-v2.js) in jsdom: the "Pinyin → 汉字" composer and the
 * plain-text-only clipboard handling of the editor.
 */
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const source = () => $('source');

// What the user typed into the editor (annotations — pinyin, English — are not text).
const editorText = () => {
  const copy = source().cloneNode(true);
  copy.querySelectorAll('rt,.py-only,.gloss-en').forEach(node => node.remove());
  return copy.textContent;
};
const typeIntoComposer = value => {
  $('pinyin-input').value = value;
  $('pinyin-input').dispatchEvent(new Event('input', { bubbles: true }));
};
const press = key => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  $('pinyin-input').dispatchEvent(event);
  return event;
};
const preview = () => $('pinyin-preview').textContent;
const candidates = () => [...$('pinyin-candidates').querySelectorAll('.cand:not(.split):not(.more)')].map(b => b.textContent);
const click = element => element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const segment = text => [...$('pinyin-preview').querySelectorAll('.seg')].find(b => b.textContent === text);
const candidate = text => [...$('pinyin-candidates').querySelectorAll('.cand')].find(b => b.textContent === text);
// Moves the highlighted word to another candidate with ↓ until the whole preview reads `wanted`.
const swapTo = wanted => { for (let i = 0; i < 40 && preview() !== wanted; i++) press('ArrowDown'); };
const enterComposer = async () => {
  if ($('pinyin-input-toggle').getAttribute('aria-pressed') !== 'true') { click($('pinyin-input-toggle')); await sleep(20); }
};
const caretAt = offset => {           // put the editor's caret after `offset` typed characters
  const walker = document.createTreeWalker(source(), NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.parentElement.closest('rt,.py-only,.gloss-en') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let left = offset, node;
  while ((node = walker.nextNode())) {
    if (left <= node.textContent.length) {
      const range = document.createRange();
      range.setStart(node, left); range.collapse(true);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      return;
    }
    left -= node.textContent.length;
  }
};

beforeAll(async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'extension', 'popup-v2.html'), 'utf8');
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  global.PinyinPro = require('pinyin-pro');
  global.CTPTranslator = { translate: jest.fn(async () => ({ text: 'Hello', method: 'stub' })) };
  global.track = jest.fn();
  global.__ctpPopupReady = jest.fn();
  if (!window.crypto.randomUUID) window.crypto.randomUUID = () => '00000000-0000-0000-0000-000000000000';
  require('../extension/lib/pinyin-ime.js');

  // The popup adds ime-data.js as a <script> on first use; jsdom does not fetch scripts, so
  // hand the dictionary over the way the browser would and fire the load event.
  const append = document.head.appendChild.bind(document.head);
  document.head.appendChild = node => {
    if (node.tagName === 'SCRIPT' && /ime-data\.js$/.test(node.src)) {
      window.__imeScriptRequests = (window.__imeScriptRequests || 0) + 1;
      require('../extension/lib/ime-data.js');
      setTimeout(() => node.onload && node.onload(), 0);
      return node;
    }
    return append(node);
  };
  chrome.action = { setBadgeText: jest.fn(async () => {}) };
  jest.isolateModules(() => require('../extension/popup-v2.js'));
  await sleep(20);
  source().contentEditable = 'true'; // jsdom does not implement contenteditable; the popup's own toggling sets this too
});

afterEach(async () => {
  // Every test starts from the popup's defaults: Chinese, pinyin and English on, nothing typed.
  if ($('pinyin-input-toggle').getAttribute('aria-pressed') === 'true') click($('pinyin-input-toggle'));
  for (const [id, wanted] of [['hanzi-toggle', true], ['pinyin-toggle', true], ['translation-toggle', true]]) {
    if (($(id).getAttribute('aria-pressed') === 'true') !== wanted) click($(id));
  }
  const symbol=document.querySelector('[data-format="symbol"]');
  if(!symbol.classList.contains('active'))click(symbol);
  click($('clear'));
  await sleep(20);
});

describe('opening the popup', () => {
  test('clears the "text is waiting" flag the background put on the toolbar icon', () => {
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
  });

  test('records the shell immediately and readiness with startup timing', () => {
    expect(track).toHaveBeenCalledWith('popup_opened', expect.objectContaining({ version: '2.1.0', surface: 'popup' }));
    expect(track).toHaveBeenCalledWith('popup_ready', expect.objectContaining({ version: '2.1.0', surface: 'popup', startup_ms: expect.any(Number), page_connected: expect.any(Boolean) }));
    expect(global.__ctpPopupReady).toHaveBeenCalledTimes(1);
  });
});

describe('label', () => {
  test('puts the page actions on one row: Annotate page (one switch for all pages), Annotate video, OCR', () => {
    const actions=[...document.querySelectorAll('.page-actions button')];
    expect(actions.map(button=>button.id)).toEqual(['annotate','subtitles','ocr']);
    expect(actions.slice(0,2).map(button=>button.textContent)).toEqual(['Annotate page','Annotate video']);
    expect($('ocr').textContent).toContain('OCR');
    expect($('auto-page')).toBeNull();
    expect($('annotate').getAttribute('aria-pressed')).toBe('false');
    expect($('subtitles').getAttribute('aria-pressed')).toBe('false');
  });

  test('has the five-star rating and one small site link, always the same', () => {
    expect([...$('stars').querySelectorAll('button')]).toHaveLength(5);
    expect($('site-link').hidden).toBe(false);
    expect($('site-link').textContent).toBe('Try it on the website ↗');
    expect($('save')).toBeNull();
    expect($('dictionary')).toBeNull();
  });

  test('has independent text-size controls for the popup, annotated pages and video subtitles', async () => {
    click($('settings-open'));
    expect($('popup-size-hanzi').textContent).toMatch(/px/);
    expect($('popup-size-pinyin').textContent).toMatch(/px/);
    expect($('popup-size-english').textContent).toMatch(/px/);
    expect($('page-pinyin-size').textContent).toBe('14 px');
    expect($('video-pinyin-size').textContent).toBe('18 px');
    click(document.querySelector('[data-popup-size="pinyin"][data-delta="1"]'));
    await sleep(10);
    expect($('popup-size-pinyin').textContent).toBe('11 px');
    expect(document.documentElement.style.getPropertyValue('--ctp-pinyin-size')).toBe('11px');
    click(document.querySelector('[data-popup-size="pinyin"][data-delta="-1"]'));
    click($('page-pinyin-increase'));
    click($('video-pinyin-increase'));
    await sleep(10);
    expect($('page-pinyin-size').textContent).toBe('15 px');
    expect($('video-pinyin-size').textContent).toBe('19 px');
  });

  test('does not duplicate the English switch in Settings; the main English chip persists its state', async () => {
    expect($('translation-default')).toBeNull();
    chrome.storage.sync.set.mockClear();
    click($('translation-toggle'));
    await sleep(10);
    expect(chrome.storage.sync.set).toHaveBeenCalledWith({ translationDefault: false });
  });
});

describe('popup analytics contract', () => {
  test('debounces typing and records one useful length instead of one event per key', async () => {
    track.mockClear();
    source().textContent='你好世界';
    source().dispatchEvent(new Event('input',{bubbles:true}));
    source().dispatchEvent(new Event('input',{bubbles:true}));
    source().dispatchEvent(new Event('input',{bubbles:true}));
    await sleep(980);
    const events=track.mock.calls.filter(([name])=>name==='text_input_changed');
    expect(events).toHaveLength(1);
    expect(events[0][1]).toMatchObject({length:4,version:'2.1.0',surface:'popup'});
  });

  test('translation completion identifies the provider and success count without sending text', async () => {
    track.mockClear();
    source().textContent='你好';
    source().dispatchEvent(new Event('input',{bubbles:true}));
    await sleep(240);
    const result=track.mock.calls.find(([name])=>name==='translation_result');
    expect(result[1]).toMatchObject({methods:['stub'],success_count:1,sentence_count:1});
    expect(JSON.stringify(result[1])).not.toContain('你好');
  });
});

describe('the fourth chip', () => {
  test('sits right after 汉字 / Pinyin / English, starts off, and its panel is hidden', () => {
    const chips = [...document.querySelectorAll('.toggle-row .chip')];
    expect(chips.map(c => c.id)).toEqual(['hanzi-toggle', 'pinyin-toggle', 'translation-toggle', 'pinyin-input-toggle', 'english-input-toggle']);
    expect(chips[3].textContent).toBe('Pinyin → 汉字');
    expect(chips[3].getAttribute('aria-pressed')).toBe('false');
    expect($('pinyin-input-panel').classList.contains('hidden')).toBe(true);
  });

  test('the dictionary is not loaded until the chip is first switched on', () => {
    expect(PinyinIME.isLoaded()).toBe(false);
    expect(window.__imeScriptRequests || 0).toBe(0);
  });

  test('switching it on shows the panel, focuses the input and loads the dictionary once', async () => {
    click($('pinyin-input-toggle'));
    await sleep(20);
    expect($('pinyin-input-toggle').getAttribute('aria-pressed')).toBe('true');
    expect($('pinyin-input-toggle').classList.contains('on')).toBe(true);
    expect($('pinyin-input-panel').classList.contains('hidden')).toBe(false);
    expect(document.activeElement).toBe($('pinyin-input'));
    expect(PinyinIME.isLoaded()).toBe(true);
    click($('pinyin-input-toggle')); // off
    click($('pinyin-input-toggle')); // on again
    await sleep(20);
    expect(window.__imeScriptRequests).toBe(1);
  });

  test('is an input helper above the editor: the editor stays visible and editable, and the layers cannot be switched off meanwhile', async () => {
    source().textContent='中国';
    click($('pinyin-input-toggle'));
    await sleep(20);
    expect(document.querySelector('main').classList.contains('pinyin-input-mode')).toBe(true);
    expect(source().getAttribute('aria-hidden')).toBe('false');
    expect(source().contentEditable).toBe('true');
    expect($('hanzi-toggle').disabled).toBe(true);
    expect(editorText()).toBe('中国');
    click($('pinyin-input-toggle'));
    expect(document.querySelector('main').classList.contains('pinyin-input-mode')).toBe(false);
    expect(source().getAttribute('aria-hidden')).toBe('false');
    expect(source().contentEditable).toBe('true');
    expect($('hanzi-toggle').disabled).toBe(false);
  });
});

describe('converting', () => {
  beforeEach(enterComposer);

  test('shows the characters as you type, in any notation', () => {
    for (const input of ['ni3 hao3', 'nǐ hǎo', 'nihao', 'NI HAO']) {
      typeIntoComposer(input);
      expect(preview()).toBe('你好');
    }
    typeIntoComposer('Wǒ ài nǐ, nǚ háizi');
    expect(preview()).toBe('我爱你，女孩子');
  });

  test('uses the expanded panel itself as the final result instead of showing an extra Insert or Copy Chinese button', () => {
    expect($('pinyin-insert')).toBeNull();
    expect($('pinyin-copy-chinese')).toBeNull();
    typeIntoComposer('ni3 hao3');
    expect(preview()).toBe('你好');
    expect(document.querySelector('main').classList.contains('pinyin-input-mode')).toBe(true);
  });

  test('the first word is highlighted first and any word can be swapped for another candidate', () => {
    typeIntoComposer('wo3 xiang3 he1 shui3');
    expect(preview()).toBe('我想喝水');
    expect($('pinyin-preview').querySelector('.seg.active').dataset.start).toBe('0');
    click(segment('喝水'));
    expect($('pinyin-preview').querySelector('.seg.active').textContent).toBe('喝水');
    expect(candidates()).toContain('河水');
    swapTo('我想河水');
    expect(preview()).toBe('我想河水');
  });

  test('a choice survives typing more after it, and is dropped once its letters change', () => {
    typeIntoComposer('wo3 xiang3 he1 shui3');
    click(segment('喝水'));
    swapTo('我想河水');
    typeIntoComposer('wo3 xiang3 he1 shui3 ba');
    expect(preview()).toMatch(/^我想河水/);
    typeIntoComposer('wo3 xiang3 he1 shui4');
    expect(preview()).not.toMatch(/河水/);
  });

  test('ten candidates carry the numbers 1–9 and 0, and a key types that candidate and leaves the rest to be typed', () => {
    typeIntoComposer('nihaoma');
    const chips = [...$('pinyin-candidates').querySelectorAll('.cand[data-n]')];
    expect(chips.map(c => c.dataset.n)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
    const first = candidates()[0];
    press('1');
    expect(editorText().startsWith(first)).toBe(true);
    expect($('pinyin-input').value.length).toBeLessThan('nihaoma'.length);
  });

  test('a character that no longer word offers can still be found: shorter candidates leave the rest of the letters', () => {
    typeIntoComposer('zhongguo');
    expect(candidates()).toContain('中国');
    const single = [...$('pinyin-candidates').querySelectorAll('.cand')].find(b => b.textContent === '种');
    expect(single).toBeDefined();
    click(single);
    expect(editorText().startsWith('种')).toBe(true);
    expect($('pinyin-input').value).toBe('guo');
    press('1');
    expect(editorText().startsWith('种国') || editorText().startsWith('种果') || editorText().startsWith('种过')).toBe(true);
  });

  test('a whole text is written by typing pinyin and pressing a number for each word, one after another', () => {
    for (const [letters, wanted] of [['wo', '我'], ['ai', '爱'], ['ni', '你'], ['zhongguo', '中国']]) {
      typeIntoComposer(letters);
      const n = candidates().indexOf(wanted) + 1;
      expect(n).toBeGreaterThan(0);
      press(String(n));
      expect($('pinyin-input').value).toBe('');
    }
    expect(editorText()).toBe('我爱你中国');
  });

  test('a number with nothing typed goes into the text as a digit, and one with no such candidate does nothing', () => {
    typeIntoComposer('yo');
    press('9');
    expect(editorText().includes('9')).toBe(false);
    expect($('pinyin-input').value).toBe('yo');
    typeIntoComposer('');
    press('7');
    expect(editorText()).toBe('7');
  });

  test('the › button and the = and - keys turn the pages of a long candidate list', () => {
    typeIntoComposer('yi');
    expect(candidates()).toHaveLength(10);
    const first = candidates();
    const next = [...$('pinyin-candidates').querySelectorAll('.more')].find(b => b.dataset.page === '1');
    expect(next).toBeDefined();
    expect(next.textContent).toBe('›');
    click(next);                                   // the Next button
    expect(candidates()).not.toEqual(first);
    expect([...$('pinyin-candidates').querySelectorAll('.more')].find(b => b.dataset.page === '-1')).toBeDefined();
    press('-');
    expect(candidates()).toEqual(first);
    press('=');
    expect(candidates()).not.toEqual(first);
  });

  test('↓ / ↑ step through the candidates of the highlighted word', () => {
    typeIntoComposer('ni3');
    expect(preview()).toBe('你');
    press('ArrowDown');
    expect(preview()).toBe(candidates()[1]);
    press('ArrowUp');
    expect(preview()).toBe('你');
    press('ArrowUp');
    expect(preview()).not.toBe('你'); // wraps around to the last candidate
  });

  test('a long word can be split into syllables to pick each character (li ming → 李明)', () => {
    typeIntoComposer('Li Ming');
    expect(preview()).toBe('黎明');
    const split = $('pinyin-candidates').querySelector('.split');
    expect(split).not.toBeNull();
    click(split);
    expect([...$('pinyin-preview').querySelectorAll('.seg')].map(b => b.textContent)).toHaveLength(2);
    click(candidate('李'));
    expect(editorText()).toMatch(/^李/);
    expect($('pinyin-input').value).toBe('Ming');
    click(candidate('明'));
    expect(editorText()).toBe('李明');
  });

  test('a split stays while typing on after it, and goes when the letters before it change', () => {
    typeIntoComposer('Li Ming');
    click($('pinyin-candidates').querySelector('.split'));
    expect($('pinyin-preview').querySelectorAll('.seg')).toHaveLength(2);
    const raws = () => [...$('pinyin-preview').querySelectorAll('.seg')].map(b => b.title);
    typeIntoComposer('Li Ming hao');
    expect(raws()[0]).toBe('Li');                 // still its own word
    typeIntoComposer('Lu Ming hao');
    expect(raws()[0]).toBe('Lu');
    typeIntoComposer('Li Ming');                  // the earlier split no longer applies
    expect(preview()).toBe('黎明');
  });

  test('typed-through text is kept and only the pinyin is converted', () => {
    typeIntoComposer('ni hao, David!');
    expect(preview()).toBe('你好， David！');       // the space you typed next to typed-through text stays
  });

  test('Escape clears the box; with an empty box it does nothing', () => {
    typeIntoComposer('ni hao');
    press('Escape');
    expect($('pinyin-input').value).toBe('');
    expect(preview()).toBe('');
    expect(press('Escape').defaultPrevented).toBe(false);
  });

  test('the existing result buttons dynamically use the converted Chinese', async () => {
    const writeText=jest.fn(async()=>{});
    Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
    typeIntoComposer('ni3 hao3');
    click($('copy-zh-py'));
    await sleep(10);
    expect(writeText).toHaveBeenCalledWith('你好\nnǐ hǎo');
    expect($('status').textContent).toBe('Copied Chinese + pinyin');
    press('Escape');
    click($('copy-zh-py'));
    await sleep(10);
    expect($('status').textContent).toBe('Enter pinyin first.');
  });

  test('shows pinyin and English for the converted result and respects their layer chips', async () => {
    typeIntoComposer('ni3 hao3');
    expect($('composer-pinyin').textContent).toBe('nǐ hǎo');
    await sleep(220);
    expect($('composer-english').textContent).toBe('Hello');
    click($('pinyin-toggle'));
    expect($('composer-pinyin').textContent).toBe('');
    click($('translation-toggle'));
    await sleep(10);
    expect($('composer-english').textContent).toBe('');
  });

  test('keeps long Chinese, pinyin, English and candidates in one ordered scroll area', async () => {
    typeIntoComposer('wo3 zhen1 xin1 jue2 de5 zhe4 shi4 dui4 da4 jia1 lai2 shuo1 zui4 hao3 de5 jie3 jue2 ban4 fa3');
    await sleep(220);
    const output=document.querySelector('.composer-output');
    expect(output.contains($('pinyin-preview'))).toBe(true);
    expect(output.contains($('composer-pinyin'))).toBe(true);
    expect(output.contains($('composer-english'))).toBe(true);
    expect(output.contains($('pinyin-candidates'))).toBe(true);
    expect($('pinyin-preview').textContent.length).toBeGreaterThan(10);
    expect($('composer-pinyin').textContent.length).toBeGreaterThan(20);
    expect($('composer-english').textContent).toBe('Hello');
    expect($('pinyin-preview').compareDocumentPosition($('composer-pinyin')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect($('composer-pinyin').compareDocumentPosition($('composer-english')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('keys are left alone while a system IME is composing', () => {
    typeIntoComposer('ni hao');
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
    $('pinyin-input').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(editorText()).toBe('你好');                           // the live result is already in the editor; Enter during IME composition changes nothing
  });
});

describe('the exclusive Pinyin → Chinese mode', () => {
  beforeEach(enterComposer);

  test('the result is in the editor as ordinary Chinese text while typing; Enter types the whole preview and empties the box', () => {
    typeIntoComposer('ni3 hao3');
    expect(editorText()).toBe('你好');
    const event = press('Enter');
    expect(event.defaultPrevented).toBe(true);
    expect($('pinyin-input').value).toBe('');
    expect(preview()).toBe('');
    expect(editorText()).toBe('你好');
  });

  test('clicking a word or candidate does not pull focus out of the box', () => {
    typeIntoComposer('Li Ming');
    for (const target of [segment('黎明'), candidate('黎明')]) {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });

  test('Enter with nothing typed does nothing', () => {
    press('Enter');
    expect(editorText()).toBe('');
    expect(preview()).toBe('');
  });

  test('a swapped candidate becomes the result used by the shared toolbar', async () => {
    const writeText=jest.fn(async()=>{});
    Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
    typeIntoComposer('Li Ming');
    click($('pinyin-candidates').querySelector('.split'));
    click(candidate('李'));
    click(candidate('明'));
    expect(editorText()).toBe('李明');
    click($('copy-zh-py'));
    await sleep(10);
    expect(writeText).toHaveBeenCalledWith('李明\nlǐ míng');
  });

  test('Copy pinyin and Copy Chinese + pinyin + English use the reverse-mode result', async () => {
    const writeText=jest.fn(async()=>{});
    Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
    typeIntoComposer('ni3 hao3');
    await sleep(220);
    click($('copy-pinyin'));
    click($('copy-zh-py-en'));
    await sleep(10);
    expect(writeText.mock.calls.map(call=>call[0])).toEqual(['nǐ hǎo','你好\nnǐ hǎo\nHello']);
  });

  test('the selected pinyin format also applies in reverse mode', async () => {
    const writeText=jest.fn(async()=>{});
    Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
    typeIntoComposer('ni3 hao3');
    click(document.querySelector('[data-format="num"]'));
    await sleep(10);
    expect($('composer-pinyin').textContent).toBe('ni3 hao3');
    click($('copy-pinyin'));
    await sleep(10);
    expect(writeText).toHaveBeenCalledWith('ni3 hao3');
  });

  test('Listen receives the converted Chinese, not the typed romanization', async () => {
    const spoken=[];
    global.CTPSpeech={speak:jest.fn(async text=>{spoken.push(text);return true;}),stop:jest.fn(),ttsEngine:'builtin'};
    typeIntoComposer('ni3 hao3');
    expect(preview()).toBe('你好');
    click($('listen'));
    await sleep(30);
    expect(spoken).toEqual(['你好']);
    delete global.CTPSpeech;
  });

  test('the site link opens the home page of the website, with UTM marks and without the text, whatever the mode', async () => {
    for (const setup of [() => {}, () => typeIntoComposer('ni3 hao3')]) {
      chrome.tabs.create.mockClear();
      setup();
      await sleep(10);
      expect($('site-link').hidden).toBe(false);
      click($('site-link'));
      await sleep(10);
      const opened=new URL(chrome.tabs.create.mock.calls.at(-1)[0].url);
      expect(opened.origin+opened.pathname).toBe('https://pinyinconvert.com/');
      expect(opened.searchParams.get('utm_source')).toBe('extension');
      expect(opened.searchParams.get('utm_medium')).toBe('popup');
      expect(opened.searchParams.get('utm_campaign')).toBe('site_link');
      expect([...opened.searchParams.keys()].filter(key=>!key.startsWith('utm_'))).toEqual([]);
    }
  });

  test('a mixed line keeps its punctuation and typed-through words as the final result', () => {
    typeIntoComposer('ni hao ma? Fine.');
    expect(preview()).toBe('你好吗？ Fine。');
    expect($('composer-pinyin').textContent).toContain('nǐ hǎo ma');
  });

  test('the result stays in the editor as Chinese text after the mode is switched off, after the text that was there, and a new start is empty', async () => {
    click($('pinyin-input-toggle'));
    source().textContent='中国';source().dispatchEvent(new Event('input',{bubbles:true}));await sleep(220);
    click($('pinyin-input-toggle'));
    typeIntoComposer('ni3 hao3');
    expect(preview()).toBe('你好');
    expect(editorText()).toBe('中国你好');
    click($('pinyin-input-toggle'));
    expect(editorText()).toBe('中国你好');
    click($('pinyin-input-toggle'));
    await sleep(20);
    expect(preview()).toBe('');
    expect(editorText()).toBe('中国你好');
  });

  test('the ← button in Pinyin → 汉字 goes back to the plain text view, and the text stays; in the plain view it clears', async () => {
    source().textContent='中国';source().dispatchEvent(new Event('input',{bubbles:true}));await sleep(220);
    await enterComposer();
    typeIntoComposer('ni hao');
    click($('clear'));
    await sleep(30);
    expect(document.querySelector('main').classList.contains('pinyin-input-mode')).toBe(false);
    expect($('pinyin-input-toggle').getAttribute('aria-pressed')).toBe('false');
    expect(editorText()).toBe('中国你好');
    expect(document.activeElement).toBe(source());
    click($('clear'));
    await sleep(20);
    expect(editorText()).toBe('');
    expect($('pinyin-input').value).toBe('');
    expect(preview()).toBe('');
  });
});

describe('the editor only ever handles plain text', () => {
  const clipboard = (data = {}) => {
    const store = { ...data };
    return {
      getData: type => store[type] || '',
      setData: jest.fn((type, value) => { store[type] = value; }),
      store,
    };
  };
  const fire = (type, clipboardData) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    event.clipboardData = clipboardData;
    source().dispatchEvent(event);
    return event;
  };
  const caretAtEnd = () => { getSelection().selectAllChildren(source()); getSelection().collapseToEnd(); };
  const fill = async value => {
    source().textContent = value;
    source().dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(220);
  };

  test('pasting uses the plain text, never the HTML (fonts, colours, backgrounds)', async () => {
    caretAtEnd();
    const event = fire('paste', clipboard({ 'text/plain': '你好', 'text/html': '<p style="background:#ff0;font-family:Comic Sans MS"><b>你好</b></p>' }));
    await sleep(220);
    expect(event.defaultPrevented).toBe(true);
    expect(editorText()).toBe('你好');
    expect(source().querySelectorAll('[style]')).toHaveLength(0);
    expect(source().querySelector('b')).toBeNull();
  });

  test('pasting drops invisible characters, turns odd spaces into spaces and trims trailing line breaks', async () => {
    caretAtEnd();
    const zeroWidth = String.fromCharCode(0x200b), noBreak = String.fromCharCode(0xa0), bom = String.fromCharCode(0xfeff);
    fire('paste', clipboard({ 'text/plain': `${bom}你${zeroWidth}好,${noBreak}世界\r\n\r\n` }));
    await sleep(220);
    expect(editorText()).toBe('你好, 世界');
  });

  test('pasting nothing but line breaks pastes nothing', async () => {
    caretAtEnd();
    fire('paste', clipboard({ 'text/plain': '\n\n' }));
    await sleep(220);
    expect(editorText()).toBe('');
  });

  test('the Chinese has the pinyin of every character right above it, the English is its own line, and a mouse selection copies the Chinese and the English as plain lines', async () => {
    await fill('你好，世界。');
    const chunk = source().querySelector('.chunk');
    expect([...chunk.children].map(c => c.className.split(' ')[0])).toEqual(['gloss-zh', 'gloss-en']);
    expect([...chunk.querySelectorAll('ruby > rt')].map(rt => rt.textContent)).toEqual(['nǐ', 'hǎo', 'shì', 'jiè']);
    expect(chunk.querySelectorAll('ruby')).toHaveLength(4);                 // the punctuation has no pinyin above it
    expect(editorText()).toBe('你好，世界。');                               // what is typed is only the Chinese
    getSelection().selectAllChildren(source());
    const data = clipboard();
    const event = fire('copy', data);
    expect(event.defaultPrevented).toBe(true);
    const lines = data.store['text/plain'].split('\n');
    expect(lines[0]).toBe('你好，世界。');
    expect(data.store['text/plain']).not.toMatch(/nǐ|hǎo/);
    expect(Object.keys(data.store)).toEqual(['text/plain']);
  });

  test('with the characters hidden the pinyin stands alone in its own line', async () => {
    $('hanzi-toggle').click(); await sleep(220);
    await fill('你好');
    const chunk = source().querySelector('.chunk');
    expect(chunk.querySelector('.py-only').textContent).toBe('nǐ hǎo');
    expect(chunk.querySelector('ruby')).toBeNull();
    $('hanzi-toggle').click(); await sleep(220);
  });

  const mouseDown = el => { const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }); el.dispatchEvent(event); return event; };
  const caretText = () => { const r = getSelection().getRangeAt(0); return { node: r.startContainer, offset: r.startOffset }; };

  test('a click on the English line of a sentence puts the caret at the end of that Chinese, and the Chinese flashes', async () => {
    await fill('你好。我很好');
    const english = source().querySelectorAll('.gloss-en');
    const event = mouseDown(english[0]);
    expect(event.defaultPrevented).toBe(true);
    const where = caretText();
    expect(source().querySelectorAll('.chunk')[0].querySelector('.gloss-zh').contains(where.node)).toBe(true);
    expect(source().querySelectorAll('.chunk')[0].querySelector('.gloss-zh').classList.contains('pulse')).toBe(true);
  });

  test('a click on the pinyin above a character puts the caret before or after that character', async () => {
    await fill('你好');
    const unit = source().querySelectorAll('ruby')[1];
    unit.getBoundingClientRect = () => ({ left: 100, width: 20, right: 120, top: 0, bottom: 20, height: 20 });
    const rt = unit.querySelector('rt');
    const make = x => new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x });
    rt.dispatchEvent(make(104)); expect(caretText().offset).toBe(0);
    rt.dispatchEvent(make(116)); expect(caretText().offset).toBe(1);
    expect(unit.firstChild).toBe(caretText().node);
  });

  test('a click on the empty part of the field puts the caret at the end of the text', async () => {
    await fill('你好');
    const event = mouseDown(source());
    expect(event.defaultPrevented).toBe(true);
    expect(editorText()).toBe('你好');
    expect(getSelection().isCollapsed).toBe(true);
  });

  test('Backspace and Delete with the caret in the Chinese remove exactly one character each press, wherever the caret is', async () => {
    await fill('你好世界吗');
    caretAt(2);                                         // 你好|世界吗
    source().dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await sleep(220);
    expect(editorText()).toBe('你世界吗');
    const del = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
    source().dispatchEvent(del);                        // 你|世界吗 → Delete takes 世
    await sleep(220);
    expect(del.defaultPrevented).toBe(true);
    expect(editorText()).toBe('你界吗');
  });

  test('Backspace with nothing focused deletes from the Chinese text, so it can be started at once', async () => {
    await fill('你好世');
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    await sleep(220);
    expect(event.defaultPrevented).toBe(true);
    expect(editorText()).toBe('你好');
  });

  test('pasting with nothing focused goes into the Chinese text', async () => {
    await fill('你');
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    const event = new Event('paste', { bubbles: true, cancelable: true });
    event.clipboardData = clipboard({ 'text/plain': '好吗' });
    document.body.dispatchEvent(event);
    await sleep(220);
    expect(editorText()).toBe('你好吗');
  });

  test('selecting only the characters copies only the characters', async () => {
    await fill('你好，世界。');
    getSelection().selectAllChildren(source().querySelector('.gloss-zh'));
    const data = clipboard();
    fire('copy', data);
    expect(data.store['text/plain']).toBe('你好，世界。');
  });

  test('a partial selection copies just those characters', async () => {
    await fill('你好世界');
    const walker = document.createTreeWalker(source(), NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.parentElement.closest('rt,.py-only,.gloss-en') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) nodes.push(node);
    const range = document.createRange();
    range.setStart(nodes[1], 0);   // 好 (every character is the base of its own ruby)
    range.setEnd(nodes[2], 1);     // …世
    getSelection().removeAllRanges(); getSelection().addRange(range);
    const data = clipboard();
    fire('copy', data);
    expect(data.store['text/plain']).toBe('好世');
  });

  test('cutting copies the same plain text and removes the selection', async () => {
    await fill('你好世界');
    caretAt(1);
    const start = getSelection().getRangeAt(0).cloneRange();
    caretAt(3);
    const range = document.createRange();
    range.setStart(start.startContainer, start.startOffset);
    range.setEnd(getSelection().getRangeAt(0).startContainer, getSelection().getRangeAt(0).startOffset);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    const data = clipboard();
    fire('cut', data);
    await sleep(220);
    expect(data.store['text/plain']).toBe('好世');
    expect(editorText()).toBe('你界');
  });

  test('nothing selected: the browser is left to do whatever it does', async () => {
    await fill('你好');
    caretAt(1);
    const data = clipboard();
    const event = fire('copy', data);
    expect(event.defaultPrevented).toBe(false);
    expect(data.setData).not.toHaveBeenCalled();
  });

  test('with 汉字 hidden the field is read-only and copies what is on screen (the pinyin)', async () => {
    await fill('你好');
    click($('hanzi-toggle'));
    await sleep(220);
    expect(source().contentEditable).toBe('false');
    const py = source().querySelector('.py-only');
    expect(py).not.toBeNull();
    const range = document.createRange();
    range.selectNodeContents(py);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    const data = clipboard();
    fire('copy', data);
    expect(data.store['text/plain']).toBe(py.textContent);
    const cut = fire('cut', clipboard());
    expect(cut.defaultPrevented).toBe(false); // read-only: nothing to cut
    click($('hanzi-toggle'));
    await sleep(220);
    source().contentEditable = 'true';
  });
});

describe('copying pinyin: digits and Latin text stay whole, and what is shown is what is copied', () => {
  const MIXED = '全國行政區域劃分為23個省[註 7]、5個自治區';
  let written;
  beforeEach(() => {
    written = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: jest.fn(async text => { written.push(text); }) }, configurable: true });
  });
  const fillEditor = async value => { source().textContent = value; source().dispatchEvent(new Event('input', { bubbles: true })); await sleep(220); };

  test('Copy pinyin: "23" is not "2 3", brackets are not spaced apart', async () => {
    await fillEditor(MIXED);
    click($('copy-pinyin'));
    await sleep(10);
    expect(written).toEqual(['quán guó xíng zhèng qū yù huá fēn wéi 23 gè shěng [zhù 7]、 5 gè zì zhì qū']);
  });

  test('Copy Chinese + pinyin: the characters exactly as typed, then the pinyin line', async () => {
    await fillEditor(MIXED);
    click($('copy-zh-py'));
    await sleep(10);
    expect(written).toEqual([`${MIXED}\nquán guó xíng zhèng qū yù huá fēn wéi 23 gè shěng [zhù 7]、 5 gè zì zhì qū`]);
  });

  test('Latin words and numbers inside a sentence', async () => {
    await fillEditor('Hello世界 iPhone15手机 3.5%增长');
    click($('copy-pinyin'));
    await sleep(10);
    expect(written).toEqual(['Hello shì jiè iPhone15 shǒu jī 3.5% zēng zhǎng']);
  });

  test('the pinyin line is read in context, like the copied text (银行 is yín háng)', async () => {
    await fillEditor('银行');
    expect([...source().querySelectorAll('ruby > rt')].map(rt => rt.textContent).join(' ')).toBe('yín háng');
    click($('copy-pinyin'));
    await sleep(10);
    expect(written).toEqual(['yín háng']);
  });

  test('with 汉字 hidden the pinyin shown is the same clean line', async () => {
    await fillEditor('為23個省');
    click($('hanzi-toggle'));
    await sleep(220);
    expect(source().querySelector('.py-only').textContent).toBe('wéi 23 gè shěng');
  });

  test('the tone style of Settings applies to the copied text too', async () => {
    await fillEditor('你好23个');
    document.querySelector('[data-format="num"]').click();
    await sleep(20);
    click($('copy-pinyin'));
    await sleep(10);
    expect(written.pop()).toBe('ni3 hao3 23 ge4');
    document.querySelector('[data-format="symbol"]').click();
    await sleep(20);
  });
});

describe('Listen: the local voice (speech kit), a second click stops it', () => {
  const fillEditor = async value => { source().textContent = value; source().dispatchEvent(new Event('input', { bubbles: true })); await sleep(20); };
  const listenLabel = () => $('listen').querySelector('span').textContent;
  let kit, release;
  beforeEach(() => {
    release = null;
    kit = { ttsEngine: 'builtin', stop: jest.fn(() => release && release(false)), speak: jest.fn(() => new Promise(resolve => { release = resolve; setTimeout(() => resolve(true), 40); })) };
    global.CTPSpeech = kit;
    global.SpeechSynthesisUtterance = function (text) { this.text = text; };
    global.speechSynthesis = { speak: jest.fn(), cancel: jest.fn() };
  });
  afterEach(() => { delete global.CTPSpeech; });

  test('a short text goes to the kit; the button says Stop while it plays and Listen again after', async () => {
    await fillEditor('你好');
    click($('listen'));
    await sleep(5);
    expect(listenLabel()).toBe('Stop');
    expect($('listen').getAttribute('aria-pressed')).toBe('true');
    await sleep(70);
    expect(listenLabel()).toBe('Listen');
    expect(kit.speak).toHaveBeenCalledWith('你好', expect.objectContaining({ lang: 'zh-CN', speed: 1 }));
  });

  test('clicking the button again stops the reading', async () => {
    await fillEditor('你好');
    click($('listen'));
    await sleep(5);
    click($('listen'));
    await sleep(10);
    expect(kit.stop).toHaveBeenCalled();
    expect(listenLabel()).toBe('Listen');
  });

  test('an empty field asks for text and starts nothing', async () => {
    await fillEditor('');
    click($('listen'));
    await sleep(10);
    expect(kit.speak).not.toHaveBeenCalled();
    expect($('status').textContent).toBe('Enter Chinese text first.');
  });

  test('the speed of the settings goes to the voice', async () => {
    document.querySelector('[data-speed="0.5"]').click();
    await sleep(10);
    await fillEditor('你好');
    click($('listen'));
    await sleep(70);
    expect(kit.speak).toHaveBeenCalledWith('你好', expect.objectContaining({ speed: 0.5 }));
    document.querySelector('[data-speed="1"]').click();
  });

  test('without the kit the browser voice reads, at the chosen speed, and nothing is requested from a server', async () => {
    delete global.CTPSpeech;
    global.fetch = jest.fn();
    global.speechSynthesis = { speak: jest.fn(u => setTimeout(() => u.onend && u.onend(), 5)), cancel: jest.fn() };
    await fillEditor('你好');
    click($('listen'));
    await sleep(40);
    expect(speechSynthesis.speak).toHaveBeenCalled();
    expect(speechSynthesis.speak.mock.calls[0][0].lang).toBe('zh-CN');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('Dictation', () => {
  let handle, options, kit;
  beforeEach(() => {
    handle = { stop: jest.fn(async () => '') };
    kit = { ttsEngine: 'builtin', stop: jest.fn(), speak: jest.fn(), listen: jest.fn(async o => { options = o; return handle; }) };
    global.CTPSpeech = kit;
    navigator.permissions = { query: jest.fn(async () => ({ state: 'granted' })) };
  });
  afterEach(() => { delete global.CTPSpeech; });

  test('a press listens, the recognised text lands in the editor, a second press stops', async () => {
    source().textContent = ''; 
    click($('dictate'));
    await sleep(20);
    expect(kit.listen).toHaveBeenCalledWith(expect.objectContaining({ lang: 'zh' }));
    expect($('dictate').getAttribute('aria-pressed')).toBe('true');
    options.onFinal('你好');
    await sleep(20);
    expect(editorText()).toBe('你好');
    click($('dictate'));
    await sleep(10);
    expect(handle.stop).toHaveBeenCalled();
    expect($('dictate').getAttribute('aria-pressed')).toBe('false');
  });

  test('without the microphone permission the extension opens its permission tab instead of listening', async () => {
    navigator.permissions.query = jest.fn(async () => ({ state: 'prompt' }));
    chrome.runtime.getURL = jest.fn(path => 'chrome-extension://x/' + path);
    chrome.tabs.create.mockClear();
    click($('dictate'));
    await sleep(20);
    expect(kit.listen).not.toHaveBeenCalled();
    expect(chrome.tabs.create.mock.calls.at(-1)[0].url).toMatch(/mic-permission\.html$/);
  });

  test('an error of the recognition is shown in words', async () => {
    click($('dictate'));
    await sleep(20);
    options.onError('denied');
    expect($('status').textContent).toMatch(/microphone is blocked/);
    options.onEnd();
  });
});

describe('English → 汉字', () => {
  test('the chip starts off with a hidden panel, and the two input modes switch each other off', async () => {
    expect($('english-input-toggle').textContent).toBe('English → 汉字');
    expect($('english-input-toggle').getAttribute('aria-pressed')).toBe('false');
    expect($('english-input-panel').classList.contains('hidden')).toBe(true);
    global.CTP_GLOSS = { '谢谢': 'to thank', '图书馆': 'library' };
    global.CTP_PHRASES = { 'thank you': ['谢谢'] };
    require('../extension/lib/english-lookup.js');
    click($('english-input-toggle'));
    await sleep(30);
    expect(document.querySelector('main').classList.contains('english-input-mode')).toBe(true);
    click($('pinyin-input-toggle'));
    await sleep(30);
    expect(document.querySelector('main').classList.contains('english-input-mode')).toBe(false);
    expect(document.querySelector('main').classList.contains('pinyin-input-mode')).toBe(true);
    click($('pinyin-input-toggle'));
    await sleep(30);
  });
});

