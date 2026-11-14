/**
 * Listen: a voice of the device reads (the Chinese and the English); Xiao Ya, whose model is downloaded once, reads the Chinese when the
 * person chose it in Settings, or when the device has no Chinese voice at all. REAL popup (popup-v2.html + popup-v2.js) with the real lib/voices.js.
 */
const fs = require('fs');
const path = require('path');

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const html = fs.readFileSync(path.join(__dirname, '..', 'extension', 'popup-v2.html'), 'utf8');
const voice = (name, lang) => ({ name, lang, voiceURI: name, localService: true, default: false });
let store, spoken, kit, models;

async function openPopup(initial = {}, kept = []) {
  store = { ...initial }; spoken = [];
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  global.PinyinPro = require('pinyin-pro');
  global.CTPTranslator = { translate: jest.fn(async () => ({ text: 'Hello', method: 'stub' })) };
  global.track = jest.fn(); global.__ctpPopupReady = jest.fn();
  if (!window.crypto.randomUUID) window.crypto.randomUUID = () => '00000000-0000-0000-0000-000000000000';
  global.SpeechSynthesisUtterance = function (text) { this.text = text; };
  global.speechSynthesis = {
    getVoices: () => [voice('Samantha', 'en-US'), voice('Tingting', 'zh-CN'), voice('Meijia', 'zh-TW')],
    addEventListener() {}, removeEventListener() {}, cancel: jest.fn(),
    speak: u => { spoken.push({ by: 'device', text: u.text, voice: u.voice && u.voice.name, lang: u.lang }); setTimeout(() => u.onend && u.onend(), 0); },
  };
  delete self.CTPVoices; jest.resetModules(); require('../extension/lib/voices.js');
  kit = { speak: jest.fn(async text => { spoken.push({ by: 'xiaoya', text }); return true; }), stop: jest.fn(), ttsEngine: 'local', subscribe: jest.fn(), getState: () => ({ tts: { phase: 'ready' } }) };
  self.CTPSpeech = kit;
  models = { kept: new Set(kept), ensure: jest.fn(async id => { models.kept.add(id); }), has: jest.fn(async id => models.kept.has(id)) };
  self.CTPModels = models;
  chrome.action = { setBadgeText: jest.fn(async () => {}) };
  chrome.storage.local.get = jest.fn((keys, cb) => { const value = {}; for (const k of [].concat(keys)) if (k in store) value[k] = store[k]; if (cb) cb(value); return Promise.resolve(value); });
  chrome.storage.local.set = jest.fn(values => { Object.assign(store, values); return Promise.resolve(); });
  chrome.storage.local.remove = jest.fn(() => Promise.resolve());
  require('../extension/lib/text-tools.js');
  jest.isolateModules(() => require('../extension/popup-v2.js'));
  await sleep(100);
  $('source').contentEditable = 'true';
}
const listen = async text => { $('source').textContent = text; $('listen').dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(120); };

test('the voice list offers the best voice of the device first, every Chinese voice the device has, and Xiao Ya (a download of 20 MB)', async () => {
  await openPopup();
  const options = [...$('voice-select').options].map(o => o.textContent);
  expect(options[0]).toMatch(/Best voice/);
  expect(options.join('|')).toMatch(/Tingting \(zh-CN\)/);
  expect(options.join('|')).toMatch(/Meijia \(zh-TW\)/);
  expect(options.join('|')).not.toMatch(/Samantha/);
  expect(options[options.length - 1]).toBe('Xiao Ya (offline, 20 MB download)');
  expect($('voice-select').value).toBe('browser');
});

test('by default a voice of the device reads everything, and nothing is downloaded', async () => {
  await openPopup();
  await listen('你好 coffee 谢谢');
  expect(spoken.map(s => [s.by, s.text])).toEqual([['device', '你好'], ['device', 'coffee'], ['device', '谢谢']]);
  expect(spoken[1]).toMatchObject({ voice: 'Samantha', lang: 'en-US' });
  expect(kit.speak).not.toHaveBeenCalled();
  expect(models.ensure).not.toHaveBeenCalled();
});

test('Xiao Ya chosen in Settings: its model is downloaded then, and it reads the Chinese; a voice of the device reads the English', async () => {
  await openPopup();
  $('voice-select').value = 'xiaoya';
  $('voice-select').dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(40);
  expect(models.ensure).toHaveBeenCalledWith('voice-xiaoya');
  expect(store.listenVoice).toBe('xiaoya');
  await listen('你好 coffee 谢谢');
  expect(spoken.map(s => [s.by, s.text])).toEqual([['xiaoya', '你好'], ['device', 'coffee'], ['xiaoya', '谢谢']]);
});

test('a failed download of Xiao Ya leaves the voice of the device chosen', async () => {
  await openPopup();
  models.ensure = jest.fn(async () => { throw new Error('offline'); });
  $('voice-select').value = 'xiaoya';
  $('voice-select').dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(40);
  expect($('voice-select').value).toBe('browser');
  await listen('你好');
  expect(spoken.map(s => s.by)).toEqual(['device']);
});

test('once the model is on the device the list says Xiao Ya is offline, without a download', async () => {
  await openPopup({ listenVoice: 'xiaoya' }, ['voice-xiaoya']);
  expect([...$('voice-select').options].map(o => o.textContent)).toContain('Xiao Ya (offline)');
});

test('a device with no Chinese voice at all: Listen downloads Xiao Ya (the person asked to listen) and reads with it', async () => {
  await openPopup();
  global.speechSynthesis.getVoices = () => [voice('Samantha', 'en-US')];
  delete self.CTPVoices; jest.resetModules(); require('../extension/lib/voices.js');
  await listen('你好');
  expect(models.ensure).not.toHaveBeenCalled();     // the kit asks its provider for the model, which asks the store
  expect(kit.speak).toHaveBeenCalled();
  expect(spoken.map(s => s.by)).toEqual(['xiaoya']);
});

test('a voice of the device chosen in the settings reads the Chinese too, and is remembered', async () => {
  await openPopup();
  $('voice-select').value = 'Meijia';
  $('voice-select').dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(20);
  expect(store.listenVoice).toBe('Meijia');
  await listen('你好');
  expect(kit.speak).not.toHaveBeenCalled();
  expect(spoken).toEqual([expect.objectContaining({ by: 'device', text: '你好', voice: 'Meijia', lang: 'zh-TW' })]);
});

test('the choice is there the next time the popup opens', async () => {
  await openPopup({ listenVoice: 'Tingting' });
  expect($('voice-select').value).toBe('Tingting');
});

test('a choice of a voice this computer does not have falls back to the best voice of the device', async () => {
  await openPopup({ listenVoice: 'Voice of another computer' });
  expect($('voice-select').value).toBe('browser');
  await listen('你好');
  expect(spoken.map(s => s.by)).toEqual(['device']);
});
