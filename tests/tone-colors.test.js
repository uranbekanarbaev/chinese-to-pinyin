/** Coloured tones are on by default, in the page annotation, the video subtitles, the OCR strips and the popup; a space keeps
    the pinyin of one character apart from the next. (extension/lib/line-overlay.js, content.js, popup-v2.js) */
const fs = require('fs');
const path = require('path');
const read = file => fs.readFileSync(path.join(__dirname, '..', 'extension', file), 'utf8');

beforeAll(() => { require('../extension/lib/line-overlay.js'); });

describe('the tone of a written syllable', () => {
  test.each([
    ['nǐ', 3], ['hǎo', 3], ['mā', 1], ['má', 2], ['mà', 4], ['lǜ', 4], ['nǚ', 3], ['ni3', 3], ['hao3', 3], ['ma5', 5], ['de', 5], ['ma', 5],
    ['ㄋㄧˇ', 3], ['ㄇㄚˊ', 2], ['ㄇㄚˋ', 4], ['ㄇㄚ', 1], ['˙ㄉㄜ', 5], ['', 0], ['，', 0],
  ])('%s → %s', (syllable, tone) => expect(CTPLines.toneOf(syllable)).toBe(tone));
  test('every tone has its own colour, and the page uses the same five as the popup', () => {
    expect(new Set([1, 2, 3, 4, 5].map(t => CTPLines.TONE_COLORS[t])).size).toBe(5);
    expect(CTPLines.toneColor('nǐ')).toBe('#2b8f55');
    expect(CTPLines.toneColor('mà')).toBe('#2f6fcf');
    expect(read('popup-v2.css')).toMatch(/\.tone-colors \.py-only \.t3\{color:#2b8f55\}/);
    expect(read('content.js')).toContain("3: '#2b8f55'");
  });
});

describe('the strips written over pictures (OCR frame, reader)', () => {
  const syllables = ['nǐ', 'hǎo'];
  const spans = () => {
    const box = CTPLines.lineElement({ text: '你好', x: 0, y: 40, w: 200, h: 40 }, 1, 1, 40, () => syllables);
    return [...box.querySelectorAll('span')];
  };
  test('are coloured by tone by default', () => expect(spans().map(s => s.style.color)).toEqual(['rgb(43, 143, 85)', 'rgb(43, 143, 85)']));
  test('and plain blue when the setting turns colours off', () => {
    CTPLines.setColors(false);
    expect(spans().map(s => s.style.color)).toEqual(['rgb(29, 78, 216)', 'rgb(29, 78, 216)']);
    CTPLines.setColors(true);
  });
  test('neighbouring syllables that would nearly touch go on another row instead', () => {
    const tight = CTPLines.lineElement({ text: '你好吗', x: 0, y: 60, w: 24, h: 20 }, 1, 1, 60, () => ['nǐ', 'hǎo', 'ma']);
    const tops = [...tight.querySelectorAll('span')].map(s => s.style.top);
    expect(new Set(tops).size).toBeGreaterThan(1);
  });
});

describe('the defaults', () => {
  test('the page annotation colours tones unless the setting says false, and keeps a space beside each pinyin', () => {
    const content = read('content.js');
    expect(content).toContain('let toneColorsOn = true;');
    expect(content).toContain('setToneColors(data.toneColors !== false);');
    expect(content).toMatch(/padding:0 \.1em;/);
  });
  test('a video caption keeps its line in one piece, so the pinyin never breaks it in two', () => {
    const content = read('content.js');
    expect(content).toContain("if (source === 'video') wrapper.style.whiteSpace = 'nowrap';");
  });
  test('the popup starts with coloured tones on, in the switch and in the page', () => {
    expect(read('popup-v2.js')).toContain('toneColors=true,');
    expect(read('popup-v2.js')).toContain('toneColors=all.toneColors!==false;');
    expect(read('popup-v2.html')).toMatch(/id="tone-colors" class="switch on"/);
  });
  test('the reader colours too, and the stored defaults say so', () => {
    expect(read('reader.js')).toContain('s.toneColors !== false');
    expect(read('background.js')).toContain('if (data.toneColors === undefined) defaults.toneColors = true;');
  });
  test('the pinyin of neighbouring characters is apart in the popup and the reader', () => {
    expect(read('popup-v2.css')).toContain('.gloss-zh rt{font-size:var(--ctp-pinyin-size);color:var(--blue);font-weight:650;padding:0 3px}');
    expect(read('reader.css')).toContain('.zh rt{font:700 11px Arial,sans-serif;color:var(--blue);padding:0 3px}');
  });
});
