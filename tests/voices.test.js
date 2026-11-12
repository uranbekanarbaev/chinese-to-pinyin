/** lib/voices.js: finding and choosing the voices the device already has, and splitting text by language. */
const voice = (name, lang, extra = {}) => ({ name, lang, voiceURI: name, localService: true, default: false, ...extra });
let listeners;

function install(voices, { late = false } = {}) {
  listeners = [];
  let current = late ? [] : voices;
  global.speechSynthesis = {
    getVoices: () => current,
    addEventListener: (type, fn) => { if (type === 'voiceschanged') listeners.push(fn); },
    removeEventListener: () => {},
  };
  if (late) setTimeout(() => { current = voices; listeners.forEach(fn => fn()); }, 20);
  jest.resetModules();
  delete self.CTPVoices;
  require('../extension/lib/voices.js');
}
afterEach(() => { delete global.speechSynthesis; });

const VOICES = [
  voice('Samantha', 'en-US', { default: true }),
  voice('Daniel', 'en-GB'),
  voice('Google 普通话（中国大陆）', 'zh-CN', { localService: false }),
  voice('Tingting', 'zh-CN'),
  voice('Sinji', 'zh-HK'),
  voice('Meijia', 'zh-TW'),
  voice('Kyoko', 'ja-JP'),
];

test('finds the Chinese voices of the device: zh-CN first, the ones that work offline and sound better first', async () => {
  install(VOICES);
  const names = (await CTPVoices.chinese()).map(v => v.name);
  expect(names[0]).toBe('Tingting');
  expect(names).toEqual(expect.arrayContaining(['Google 普通话（中国大陆）', 'Sinji', 'Meijia']));
  expect(names).not.toContain('Kyoko');
  expect(names.indexOf('Tingting')).toBeLessThan(names.indexOf('Sinji'));
});

test('finds the English voices, American first', async () => {
  install(VOICES);
  expect((await CTPVoices.english()).map(v => v.name)).toEqual(['Samantha', 'Daniel']);
});

test('pick(): the voice the user chose if the device has it, otherwise the best for the language', async () => {
  install(VOICES);
  expect((await CTPVoices.pick('zh', 'Meijia')).name).toBe('Meijia');
  expect((await CTPVoices.pick('zh', 'a voice of another computer')).name).toBe('Tingting');
  expect((await CTPVoices.pick('zh')).name).toBe('Tingting');
  expect((await CTPVoices.pick('en')).name).toBe('Samantha');
});

test('a device without a Chinese voice gives null and the browser chooses by language', async () => {
  install([voice('Samantha', 'en-US')]);
  expect(await CTPVoices.pick('zh')).toBeNull();
  expect(await CTPVoices.chinese()).toEqual([]);
});

test('voices that arrive late are waited for', async () => {
  install(VOICES, { late: true });
  expect((await CTPVoices.chinese()).length).toBe(4);
});

test('a browser without speech synthesis has no voices and nothing breaks', async () => {
  delete global.speechSynthesis;
  jest.resetModules(); delete self.CTPVoices; require('../extension/lib/voices.js');
  expect(await CTPVoices.list()).toEqual([]);
  expect(await CTPVoices.pick('zh')).toBeNull();
});

test('text is split into Chinese and English runs in reading order; marks alone are not spoken', () => {
  install([]);
  expect(CTPVoices.segments('你好 coffee 谢谢')).toEqual([{ lang: 'zh', text: '你好' }, { lang: 'en', text: 'coffee' }, { lang: 'zh', text: '谢谢' }]);
  expect(CTPVoices.segments('Where is the station? 在那里。')).toEqual([{ lang: 'en', text: 'Where is the station?' }, { lang: 'zh', text: '在那里。' }]);
  expect(CTPVoices.segments('我有 2 个 iPhone，')).toEqual([{ lang: 'zh', text: '我有 2 个' }, { lang: 'en', text: 'iPhone' }]);
  expect(CTPVoices.segments('Hello')).toEqual([{ lang: 'en', text: 'Hello' }]);
  expect(CTPVoices.segments('，。')).toEqual([]);
});
