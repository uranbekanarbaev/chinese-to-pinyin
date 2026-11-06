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
const candidates = () => [...$('pinyin-candidates').querySelectorAll('.cand:not(.split)')].map(b => b.textContent);
const click = element => element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const segment = text => [...$('pinyin-preview').querySelectorAll('.seg')].find(b => b.textContent === text);
const candidate = text => [...$('pinyin-candidates').querySelectorAll('.cand')].find(b => b.textContent === text);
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
    expect(track).toHaveBeenCalledWith('popup_opened', expect.objectContaining({ version: '2.0.0', surface: 'popup' }));
    expect(track).toHaveBeenCalledWith('popup_ready', expect.objectContaining({ version: '2.0.0', surface: 'popup', startup_ms: expect.any(Number), page_connected: expect.any(Boolean) }));
    expect(global.__ctpPopupReady).toHaveBeenCalledTimes(1);
  });
});

describe('label', () => {
  test('puts the three page actions on one row after the converter tools', () => {
    const actions=[...document.querySelectorAll('.page-actions button')];
    expect(actions.map(button=>button.id)).toEqual(['annotate','subtitles','auto-page']);
    expect(actions.map(button=>button.textContent)).toEqual(['Annotate page','Auto-annotate video subtitles','Auto-annotate pages']);
    expect($('auto-page').getAttribute('aria-label')).toBe('Auto-annotate pages');
    expect($('subtitles').getAttribute('aria-pressed')).toBe('false');
  });

  test('keeps the five-star rating to the left of Saved words', () => {
    expect([...$('stars').querySelectorAll('button')]).toHaveLength(5);
    expect(document.querySelector('.rating').compareDocumentPosition($('dictionary')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
    expect(events[0][1]).toMatchObject({length:4,version:'2.0.0',surface:'popup'});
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
    expect(chips.map(c => c.id)).toEqual(['hanzi-toggle', 'pinyin-toggle', 'translation-toggle', 'pinyin-input-toggle']);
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

  test('is an exclusive full-size input mode: the normal editor is hidden and cannot be edited', async () => {
    source().textContent='中国';
    click($('pinyin-input-toggle'));
    await sleep(20);
    expect(document.querySelector('main').classList.contains('pinyin-input-mode')).toBe(true);
    expect(source().getAttribute('aria-hidden')).toBe('true');
    expect(source().contentEditable).toBe('false');
    expect($('hanzi-toggle').disabled).toBe(true);
    expect(editorText()).toBe('中国'); // preserved for when the user returns to the normal mode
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

  test('every word can be swapped for another candidate; the last word is highlighted first', () => {
    typeIntoComposer('wo3 xiang3 he1 shui3');
    expect(preview()).toBe('我想喝水');
    expect($('pinyin-preview').querySelector('.seg.active').textContent).toBe('喝水');
    expect(candidates()).toContain('河水');
    click(candidate('河水'));
    expect(preview()).toBe('我想河水');
    click(segment('想'));
    expect($('pinyin-preview').querySelector('.seg.active').textContent).toBe('想');
    expect(candidates().slice(0, 3)).toEqual(expect.arrayContaining(['想']));
    click(candidate('响'));
    expect(preview()).toBe('我响河水');
  });

  test('a choice survives typing more after it, and is dropped once its letters change', () => {
    typeIntoComposer('wo3 xiang3 he1 shui3');
    click(candidate('河水'));
    typeIntoComposer('wo3 xiang3 he1 shui3 ba');
    expect(preview()).toMatch(/^我想河水/);
    typeIntoComposer('wo3 xiang3 he1 shui4');
    expect(preview()).not.toMatch(/河水/);
  });

  test('↓ / ↑ step through the candidates of the highlighted word', () => {
    typeIntoComposer('ni3');
    expect(preview()).toBe('你');
    press('ArrowDown');
    expect(preview()).toBe(candidates()[1]);
    press('ArrowUp');
    expect(preview()).toBe('你');
    press('ArrowUp');
    expect(preview()).toBe(candidates()[candidates().length - 1] || preview()); // wraps around
  });

  test('a long word can be split into syllables to pick each character (li ming → 李明)', () => {
    typeIntoComposer('Li Ming');
    expect(preview()).toBe('黎明');
    const split = $('pinyin-candidates').querySelector('.split');
    expect(split).not.toBeNull();
    click(split);
    expect([...$('pinyin-preview').querySelectorAll('.seg')].map(b => b.textContent)).toHaveLength(2);
    click(candidate('李'));
    click($('pinyin-preview').querySelectorAll('.seg')[1]);
    click(candidate('明'));
    expect(preview()).toBe('李明');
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
    expect(editorText()).toBe('');
  });
});

describe('the exclusive Pinyin → Chinese mode', () => {
  beforeEach(enterComposer);

  test('Enter keeps the live result in place rather than inserting it into the hidden normal editor', () => {
    typeIntoComposer('ni3 hao3');
    const event = press('Enter');
    expect(event.defaultPrevented).toBe(true);
    expect(preview()).toBe('你好');
    expect($('pinyin-input').value).toBe('ni3 hao3');
    expect(editorText()).toBe('');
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
    click($('pinyin-preview').querySelectorAll('.seg')[1]);
    click(candidate('明'));
    expect(preview()).toBe('李明');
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
    const requests=[];
    if(!AbortSignal.timeout)AbortSignal.timeout=()=>new AbortController().signal;
    global.Audio=class{play(){setTimeout(()=>this.onended?.(),0);return Promise.resolve();}pause(){}};
    global.URL.createObjectURL=jest.fn(()=> 'blob:audio');global.URL.revokeObjectURL=jest.fn();
    global.fetch=jest.fn(async(url,options)=>{requests.push(JSON.parse(options.body));return{ok:true,status:200,blob:async()=> 'audio',json:async()=>({})};});
    typeIntoComposer('ni3 hao3');
    expect(preview()).toBe('你好');
    click($('listen'));
    await sleep(100);
    expect(requests[0].text).toBe('你好');
  });

  test('Saved words opens with the reverse-mode Chinese result', async () => {
    chrome.tabs.create.mockClear();
    typeIntoComposer('ni3 hao3');
    click($('dictionary'));
    await sleep(10);
    const opened=new URL(chrome.tabs.create.mock.calls.at(-1)[0].url);
    expect(opened.searchParams.get('text')).toBe('你好');
    expect(opened.searchParams.get('tab')).toBe('dictionary');
  });

  test('a mixed line keeps its punctuation and typed-through words as the final result', () => {
    typeIntoComposer('ni hao ma? Fine.');
    expect(preview()).toBe('你好吗？ Fine。');
    expect($('composer-pinyin').textContent).toContain('nǐ hǎo ma');
  });

  test('switching back restores the untouched normal editor, and switching again restores the reverse result', async () => {
    click($('pinyin-input-toggle'));
    source().textContent='中国';source().dispatchEvent(new Event('input',{bubbles:true}));await sleep(220);
    click($('pinyin-input-toggle'));
    typeIntoComposer('ni3 hao3');
    expect(preview()).toBe('你好');
    click($('pinyin-input-toggle'));
    expect(editorText()).toBe('中国');
    click($('pinyin-input-toggle'));
    await sleep(20);
    expect(preview()).toBe('你好');
  });

  test('the ← button clears both modes and keeps focus in the active pinyin box', async () => {
    source().textContent='中国';
    typeIntoComposer('ni hao');
    click($('clear'));
    await sleep(20);
    expect(editorText()).toBe('');
    expect($('pinyin-input').value).toBe('');
    expect(preview()).toBe('');
    expect(document.activeElement).toBe($('pinyin-input'));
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

  test('copying puts only the characters on the clipboard — no pinyin letters, no HTML', async () => {
    await fill('你好，世界。');
    expect(source().querySelectorAll('rt').length).toBeGreaterThan(0);
    getSelection().selectAllChildren(source());
    const data = clipboard();
    const event = fire('copy', data);
    expect(event.defaultPrevented).toBe(true);
    expect(data.store['text/plain']).toBe('你好，世界。');
    expect(Object.keys(data.store)).toEqual(['text/plain']);
  });

  test('a partial selection copies just those characters', async () => {
    await fill('你好世界');
    const walker = document.createTreeWalker(source(), NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.parentElement.closest('rt,.gloss-en') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) nodes.push(node);
    const range = document.createRange();
    range.setStart(nodes[1], 0);   // 好
    range.setEnd(nodes[2], 1);     // 世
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

  test('the ruby over each character is read in context, like the copied text (银行 is yín háng)', async () => {
    await fillEditor('银行');
    expect([...source().querySelectorAll('rt')].map(rt => rt.textContent)).toEqual(['yín', 'háng']);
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

describe('Listen: portions of 100 characters, stopped by a second click, kept within the daily allowance', () => {
  let requests, audios;
  class FakeAudio {
    constructor(url) { this.url = url; this.paused = false; audios.push(this); }
    play() { setTimeout(() => this.onended && !this.paused && this.onended(), 15); return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const okResponse = () => ({ ok: true, status: 200, blob: async () => 'audio', json: async () => ({}) });
  const fillEditor = async value => { source().textContent = value; source().dispatchEvent(new Event('input', { bubbles: true })); await sleep(20); };
  const listenLabel = () => $('listen').querySelector('span').textContent;

  beforeEach(() => {
    requests = []; audios = [];
    global.Audio = FakeAudio;
    global.URL.createObjectURL = jest.fn(() => 'blob:audio');
    global.URL.revokeObjectURL = jest.fn();
    if (!AbortSignal.timeout) AbortSignal.timeout = () => new AbortController().signal;
    global.fetch = jest.fn(async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); return okResponse(); });
    global.SpeechSynthesisUtterance = function (text) { this.text = text; };
    global.speechSynthesis = { speak: jest.fn() };
  });

  test('a short text is one request; the button says Stop while it plays and Listen again after', async () => {
    await fillEditor('你好');
    click($('listen'));
    await sleep(5);
    expect(listenLabel()).toBe('Stop');
    expect($('listen').getAttribute('aria-pressed')).toBe('true');
    await sleep(60);
    expect(listenLabel()).toBe('Listen');
    expect(requests.map(r => r.body.text)).toEqual(['你好']);
    expect(requests[0].url).toMatch(/\/tts$/);
  });

  test('a long text goes out as portions of at most 100 characters, in order, and shows the progress', async () => {
    const text = '这是第一句话。'.repeat(30);                       // 210 characters
    await fillEditor(text);
    click($('listen'));
    await sleep(15);
    expect($('status').textContent).toMatch(/Listening… \d \/ 3/);
    await sleep(120);
    expect(requests.map(r => Array.from(r.body.text).length)).toEqual([98, 98, 14]);
    expect(requests.map(r => r.body.text).join('')).toBe(text);
    expect(requests.every(r => Array.from(r.body.text).length <= 100)).toBe(true);
    expect(listenLabel()).toBe('Listen');
    expect($('status').textContent).toBe('');
    expect(speechSynthesis.speak).not.toHaveBeenCalled();
  });

  test('clicking the button again stops the reading and asks for nothing further', async () => {
    await fillEditor('这是第一句话。'.repeat(40));                    // 6 portions
    click($('listen'));
    await sleep(20);
    click($('listen'));
    await sleep(80);
    expect(listenLabel()).toBe('Listen');
    expect(audios.some(a => a.paused)).toBe(true);
    expect(requests.length).toBeLessThan(6);
  });

  test('when the daily allowance is used up the server message is shown and no other voice takes over', async () => {
    const message = 'Daily voice limit reached (3,000 characters). Try again tomorrow.';
    global.fetch = jest.fn(async () => ({ ok: false, status: 429, json: async () => ({ error: message, used: 3000, limit: 3000, remaining: 0 }) }));
    await fillEditor('你好');
    click($('listen'));
    await sleep(40);
    expect($('status').textContent).toBe(message);
    expect(listenLabel()).toBe('Listen');
    expect(speechSynthesis.speak).not.toHaveBeenCalled();
  });

  test('a limit reached in the middle says how much was read', async () => {
    let calls = 0;
    global.fetch = jest.fn(async () => (++calls === 3 ? { ok: false, status: 500, json: async () => ({ error: 'All TTS providers failed' }) } : okResponse()));
    await fillEditor('这是第一句话。'.repeat(30));
    click($('listen'));
    await sleep(150);
    expect($('status').textContent).toMatch(/All TTS providers failed.*\(2 of 3 portions were read\)/);
    expect(listenLabel()).toBe('Listen');
  });

  test('running out of allowance half-way says how much was read', async () => {
    const message = 'Daily voice limit reached (3,000 characters). Try again tomorrow.';
    let calls = 0;
    global.fetch = jest.fn(async () => (++calls === 3 ? { ok: false, status: 429, json: async () => ({ error: message }) } : okResponse()));
    await fillEditor('这是第一句话。'.repeat(30));
    click($('listen'));
    await sleep(150);
    expect($('status').textContent).toBe(`${message} (2 of 3 portions were read)`);
    expect(speechSynthesis.speak).not.toHaveBeenCalled();
    expect(listenLabel()).toBe('Listen');
  });

  test('an empty field asks for text without contacting the server', async () => {
    await fillEditor('');
    click($('listen'));
    await sleep(10);
    expect($('status').textContent).toMatch(/Enter Chinese text first/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('a backend that is not running falls back to browser voice', async () => {
    global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch'); });
    await fillEditor('你好');
    click($('listen'));
    await sleep(40);
    expect($('status').textContent).toBe('The local voice service is unavailable; using your browser voice instead.');
    expect(speechSynthesis.speak).toHaveBeenCalled();
  });
});

describe('Save: at most 100 characters', () => {
  beforeEach(() => {
    if (!AbortSignal.timeout) AbortSignal.timeout = () => new AbortController().signal;
  });
  const fillEditor = async value => { source().textContent = value; source().dispatchEvent(new Event('input', { bubbles: true })); await sleep(20); };

  test('a longer text is saved as its first 100 characters, and the user is told', async () => {
    let saved;
    global.fetch = jest.fn(async (url, options) => { saved = JSON.parse(options.body); return { ok: true, status: 200, json: async () => ({ used: 100 }) }; });
    await fillEditor('你'.repeat(150));
    click($('save'));
    await sleep(40);
    expect(Array.from(saved.text)).toHaveLength(100);
    expect(saved.pinyin.split(' ')).toHaveLength(100);
    expect($('status').textContent).toBe('✓ Saved (100 / 500) — first 100 characters saved.');
  });

  test('a text within the limit is saved whole, without a warning', async () => {
    let saved;
    global.fetch = jest.fn(async (url, options) => { saved = JSON.parse(options.body); return { ok: true, status: 200, json: async () => ({ used: 2 }) }; });
    await fillEditor('你好');
    click($('save'));
    await sleep(40);
    expect(saved).toMatchObject({ text: '你好', pinyin: 'nǐ hǎo', source: 'extension_popup' });
    expect($('status').textContent).toBe('✓ Saved (2 / 500)');
  });

  test('an over-long pinyin/hanzi mix counts characters, not only Hanzi', async () => {
    let saved;
    global.fetch = jest.fn(async (url, options) => { saved = JSON.parse(options.body); return { ok: true, status: 200, json: async () => ({ used: 1 }) }; });
    await fillEditor('你' + 'a'.repeat(150));
    click($('save'));
    await sleep(40);
    expect(Array.from(saved.text)).toHaveLength(100);
  });

  test('in Pinyin → Chinese mode, Save stores the converted result', async () => {
    let saved;
    global.fetch=jest.fn(async(url,options)=>{saved=JSON.parse(options.body);return{ok:true,status:200,json:async()=>({used:2})};});
    await enterComposer();
    typeIntoComposer('ni3 hao3');
    click($('save'));
    await sleep(40);
    expect(saved).toMatchObject({text:'你好',pinyin:'nǐ hǎo',meaning:'',source:'extension_popup_pinyin_to_chinese'});
  });

  test('the active mode decides what Save stores; the hidden normal editor cannot override it', async () => {
    let saved;
    global.fetch=jest.fn(async(url,options)=>{saved=JSON.parse(options.body);return{ok:true,status:200,json:async()=>({used:2})};});
    await fillEditor('中国');
    await enterComposer();
    typeIntoComposer('ni3 hao3');
    click($('save'));
    await sleep(40);
    expect(saved).toMatchObject({text:'你好',pinyin:'nǐ hǎo',source:'extension_popup_pinyin_to_chinese'});
    click($('pinyin-input-toggle'));
    click($('save'));
    await sleep(40);
    expect(saved).toMatchObject({text:'中国',pinyin:'zhōng guó',source:'extension_popup'});
  });
});
