/**
 * The REAL website (website/index.html + website/app.js) in jsdom, against a fake API: Listen in
 * portions within the daily allowance, Save's 100-character limit, copying clean pinyin, and the
 * correct answer shown all three ways.
 */
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const click = element => element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const html = fs.readFileSync(path.join(__dirname, '..', 'website', 'index.html'), 'utf8');

let calls, routes, audios;
const reply = (status, value) => ({
  ok: status < 400, status,
  headers: { get: name => (name.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null) },
  json: async () => value,
});
const audioReply = () => ({ ok: true, status: 200, headers: { get: () => 'audio/mpeg' }, blob: async () => 'audio' });

class FakeAudio {
  constructor(url) { this.url = url; this.paused = false; audios.push(this); }
  play() { setTimeout(() => this.onended && !this.paused && this.onended(), 30); return Promise.resolve(); }
  pause() { this.paused = true; }
}

async function openWebsite(user = 'guest_12345678') {
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.clear();
  localStorage.setItem('ctpLocalUser', user);
  jest.isolateModules(() => require('../website/app.js'));
  await sleep(10);
}

beforeEach(() => {
  calls = []; audios = []; routes = {};
  global.PinyinPro = require('pinyin-pro');
  global.PinyinIME = require('../extension/lib/pinyin-ime.js');
  global.Audio = FakeAudio;
  global.URL.createObjectURL = jest.fn(() => 'blob:audio');
  global.URL.revokeObjectURL = jest.fn();
  global.SpeechSynthesisUtterance = function (text) { this.text = text; };
  global.speechSynthesis = { speak: jest.fn() };
  window.crypto.randomUUID = window.crypto.randomUUID || (() => '12345678-1234-1234-1234-123456789012');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: jest.fn(async () => {}) }, configurable: true });
  global.fetch = jest.fn(async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ url: String(url), body });
    const route = Object.keys(routes).find(prefix => String(url).startsWith(prefix));
    if (route) return routes[route](body, options);
    if (String(url).startsWith('/api/tts')) return audioReply();
    return reply(200, { ok: true });
  });
});

const speech = () => calls.filter(c => c.url.startsWith('/api/tts')).map(c => c.body.text);
const listenLabel = () => $('listen').querySelector('span').textContent;
const setText = value => { $('source').value = value; $('source').dispatchEvent(new Event('input', { bubbles: true })); };
const enterPinyinComposer = async value => {
  if (!PinyinIME.isLoaded()) { require('../extension/lib/ime-data.js'); PinyinIME.load(self.PINYIN_IME_DATA); }
  if ($('pinyin-input-panel').classList.contains('hidden')) click($('pinyin-input-toggle'));
  await sleep(10);
  $('pinyin-input').value=value;
  $('pinyin-input').dispatchEvent(new Event('input',{bubbles:true}));
};

describe('Listen', () => {
  test('a long text goes out in portions of at most 100 characters, one after the other, with the button as Stop', async () => {
    await openWebsite();
    const text = '这是第一句话。'.repeat(30);
    setText(text);
    click($('listen'));
    await sleep(20);
    expect(listenLabel()).toBe('Stop');
    expect($('listen').getAttribute('aria-pressed')).toBe('true');
    await sleep(250);
    expect(speech().map(t => Array.from(t).length)).toEqual([98, 98, 14]);
    expect(speech().join('')).toBe(text);
    expect(listenLabel()).toBe('Listen');
    expect($('converter-status').textContent).toBe('');
    expect(speechSynthesis.speak).not.toHaveBeenCalled();
  });

  test('a second click stops the reading', async () => {
    await openWebsite();
    setText('这是第一句话。'.repeat(40));
    click($('listen'));
    await sleep(20);
    click($('listen'));
    await sleep(60);
    expect(listenLabel()).toBe('Listen');
    expect(speech().length).toBeLessThan(6);
    expect(audios.some(a => a.paused)).toBe(true);
  });

  test('out of allowance (HTTP 429): the server message is shown and the browser voice does not take over', async () => {
    const message = 'Daily voice limit reached (3,000 characters). Try again tomorrow.';
    routes['/api/tts'] = () => reply(429, { error: message, used: 3000, limit: 3000, remaining: 0 });
    await openWebsite();
    setText('你好');
    click($('listen'));
    await sleep(30);
    expect($('converter-status').textContent).toBe(message);
    expect(speechSynthesis.speak).not.toHaveBeenCalled();
    expect(listenLabel()).toBe('Listen');
  });

  test('a voice service that is not running falls back to the browser voice', async () => {
    routes['/api/tts'] = () => { throw new TypeError('Failed to fetch'); };
    await openWebsite();
    setText('你好');
    click($('listen'));
    await sleep(30);
    expect(speechSynthesis.speak).toHaveBeenCalledTimes(1);
    expect($('converter-status').textContent).toMatch(/browser voice/);
  });

  test('an empty field asks for text without contacting the server', async () => {
    await openWebsite();
    setText('');
    click($('listen'));
    await sleep(10);
    expect($('converter-status').textContent).toMatch(/Enter Chinese text first/);
    expect(speech()).toEqual([]);
  });
});

describe('Save to My dictionary: at most 100 characters', () => {
  test('a longer text is saved as its first 100 characters and the user is told', async () => {
    routes['/api/vocabulary'] = () => reply(200, { ok: true, used: 100, limit: 500 });
    await openWebsite('google_12345678');
    setText('你'.repeat(150));
    click($('save'));
    await sleep(30);
    const saved = calls.find(c => c.url === '/api/vocabulary' && c.body).body;
    expect(Array.from(saved.text)).toHaveLength(100);
    expect(saved.pinyin.split(' ')).toHaveLength(100);
    expect($('converter-status').textContent).toBe('✓ Saved (100 / 500 characters) — first 100 characters saved.');
  });

  test('a text within the limit is saved whole', async () => {
    routes['/api/vocabulary'] = () => reply(200, { ok: true, used: 2, limit: 500 });
    await openWebsite('google_12345678');
    setText('你好');
    click($('save'));
    await sleep(30);
    expect(calls.find(c => c.url === '/api/vocabulary' && c.body).body).toMatchObject({ text: '你好', pinyin: 'nǐ hǎo', source: 'website' });
    expect($('converter-status').textContent).toBe('✓ Saved (2 / 500 characters)');
  });

  test('with the main field empty, Save stores the Pinyin → Chinese result', async () => {
    routes['/api/vocabulary']=()=>reply(200,{ok:true,used:2,limit:500});
    await openWebsite('google_12345678');
    await enterPinyinComposer('ni3 hao3');
    click($('save'));
    await sleep(30);
    expect(calls.find(c=>c.url==='/api/vocabulary'&&c.body).body).toMatchObject({text:'你好',pinyin:'nǐ hǎo',meaning:'',source:'website_pinyin_to_chinese'});
  });

  test('when both fields have content, Save uses the main Chinese field', async () => {
    routes['/api/vocabulary']=()=>reply(200,{ok:true,used:2,limit:500});
    await openWebsite('google_12345678');
    setText('中国');
    await enterPinyinComposer('ni3 hao3');
    click($('save'));
    await sleep(30);
    expect(calls.find(c=>c.url==='/api/vocabulary'&&c.body).body).toMatchObject({text:'中国',pinyin:'zhōng guó',source:'website'});
  });
});

describe('Copy pinyin', () => {
  test('digits and Latin words stay whole', async () => {
    await openWebsite();
    setText('全國行政區域劃分為23個省[註 7]、5個自治區。Hello世界');
    click($('copy'));
    await sleep(10);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('quán guó xíng zhèng qū yù huá fēn wéi 23 gè shěng [zhù 7]、 5 gè zì zhì qū。 Hello shì jiè');
  });

  test('Chinese + pinyin: the text as typed, then the clean pinyin line', async () => {
    await openWebsite();
    setText('為23個省');
    click($('copy-both'));
    await sleep(10);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('為23個省\nwéi 23 gè shěng');
  });

  test('the interlinear output reads the sentence in context (银行 is yín háng) and keeps digits whole with 汉字 hidden', async () => {
    await openWebsite();
    setText('银行');
    expect([...$('interlinear-output').querySelectorAll('rt')].map(rt => rt.textContent)).toEqual(['yín', 'háng']);
    setText('為23個省');
    click($('hanzi-toggle'));
    expect($('interlinear-output').querySelector('.py-only').textContent).toBe('wéi 23 gè shěng');
  });

  test('Copy Chinese is shown only for a Pinyin → Chinese result and copies it', async () => {
    await openWebsite();
    expect($('pinyin-copy-chinese').classList.contains('hidden')).toBe(true);
    await enterPinyinComposer('ni3 hao3');
    expect($('pinyin-copy-chinese').classList.contains('hidden')).toBe(false);
    click($('pinyin-copy-chinese'));
    await sleep(10);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('你好');
    $('pinyin-input').value='';
    $('pinyin-input').dispatchEvent(new Event('input',{bubbles:true}));
    expect($('pinyin-copy-chinese').classList.contains('hidden')).toBe(true);
  });
});

describe('Text-size settings', () => {
  test('changes Chinese, pinyin and English independently and keeps the preference', async () => {
    await openWebsite();
    click(document.querySelector('[data-tab="settings"]'));
    click(document.querySelector('[data-site-size="hanzi"][data-delta="1"]'));
    click(document.querySelector('[data-site-size="pinyin"][data-delta="1"]'));
    click(document.querySelector('[data-site-size="english"][data-delta="-1"]'));
    expect($('site-size-hanzi').textContent).toBe('27 px');
    expect($('site-size-pinyin').textContent).toBe('13 px');
    expect($('site-size-english').textContent).toBe('12 px');
    expect(document.documentElement.style.getPropertyValue('--ctp-hanzi-size')).toBe('27px');
    expect(JSON.parse(localStorage.getItem('ctpWebsiteSettings')).textSizes).toEqual({ hanzi:27, pinyin:13, english:12 });
  });
});

describe('the correct answer is shown all three ways pinyin can be written', () => {
  const ways = () => [...$('exercise-reveal').querySelectorAll('.reveal-way')].map(way => [way.querySelector('code').textContent, way.querySelector('small').textContent]);

  test('tone marks, tone numbers and no tones — after a right answer and after a wrong one', async () => {
    routes['/api/exercises/next'] = () => reply(200, { text: '你好', pinyin: 'nǐ hǎo', meaning: 'hello; hi', mode: 'pinyin' });
    routes['/api/exercises/answer'] = body => reply(200, {
      correct: body.answer === 'ni hao',
      answer: { text: '你好', pinyin: 'nǐ hǎo', meaning: 'hello; hi', variants: { marks: 'nǐ hǎo', numbers: 'ni3 hao3', plain: 'ni hao' } },
    });
    await openWebsite('google_12345678');
    click(document.querySelector('[data-tab="exercises"]'));
    await sleep(30);
    $('exercise-answer').value = 'ni hao';
    click($('check'));
    await sleep(30);
    expect($('exercise-feedback').textContent).toBe('Correct ✓');
    expect(ways()).toEqual([['nǐ hǎo', 'tone marks'], ['ni3 hao3', 'tone numbers'], ['ni hao', 'no tones']]);
    expect($('exercise-reveal').querySelector('.reveal-meaning').textContent).toBe('hello; hi');
    expect($('exercise-reveal').classList.contains('hidden')).toBe(false);

    $('exercise-answer').value = 'nope';
    click($('check'));
    await sleep(30);
    expect($('exercise-feedback').textContent).toBe('Try again next time');
    expect(ways()).toEqual([['nǐ hǎo', 'tone marks'], ['ni3 hao3', 'tone numbers'], ['ni hao', 'no tones']]);
  });

  test('a server that sends only the pinyin still shows it (older backend)', async () => {
    routes['/api/exercises/next'] = () => reply(200, { text: '你好', pinyin: 'nǐ hǎo', meaning: 'hello; hi', mode: 'pinyin' });
    routes['/api/exercises/answer'] = () => reply(200, { correct: true, answer: { text: '你好', pinyin: 'nǐ hǎo', meaning: 'hello; hi' } });
    await openWebsite('google_12345678');
    click(document.querySelector('[data-tab="exercises"]'));
    await sleep(30);
    $('exercise-answer').value = 'x';
    click($('check'));
    await sleep(30);
    expect(ways()).toEqual([['nǐ hǎo', 'tone marks']]);
  });
});

test('context tools appear for Chinese input and pass the text to slow listening', async () => {
  await openWebsite();
  expect($('context-tools').hidden).toBe(true);
  $('source').value = '你好 & 再见';
  $('source').dispatchEvent(new Event('input', { bubbles: true }));
  expect($('context-tools').hidden).toBe(false);
  const handoff = new URLSearchParams(new URL($('context-tts').href).hash.slice(1));
  expect(handoff.get('text')).toBe('你好 & 再见');
  expect(handoff.get('intent')).toBe('slow-listening');
  expect(new URL($('context-writing').href).pathname).toBe('/%E4%BD%A0');
  $('source').value = '';
  $('source').dispatchEvent(new Event('input', { bubbles: true }));
  expect($('context-tools').hidden).toBe(true);
});

test('writing link follows a selected Chinese character', async () => {
  await openWebsite();
  $('source').value = '你好';
  $('source').setSelectionRange(1, 2);
  $('source').dispatchEvent(new Event('select'));
  expect($('context-character').textContent).toBe('好');
  expect(new URL($('context-writing').href).pathname).toBe('/%E5%A5%BD');
});
