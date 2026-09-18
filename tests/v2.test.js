const fs = require('fs');
const path = require('path');

describe('v2 local translator', () => {
  const code = fs.readFileSync(path.join(__dirname, '../extension/lib/translator-v2.js'), 'utf8');
  beforeEach(() => {
    delete self.CTPTranslator;
    global.Translator.availability.mockReset().mockResolvedValue('available');
    global.Translator.create.mockReset().mockResolvedValue({ translate: jest.fn().mockResolvedValue('Hello world') });
    eval(code); // eslint-disable-line no-eval
  });
  test('exposes a translation service', () => expect(typeof self.CTPTranslator.translate).toBe('function'));
  test('uses the browser sentence translator', async () => expect(await self.CTPTranslator.translate('你好世界')).toEqual({ text:'Hello world', method:'browser_model' }));
  test('reuses one translator session', async () => { await self.CTPTranslator.translate('你好'); await self.CTPTranslator.translate('世界'); expect(global.Translator.create).toHaveBeenCalledTimes(1); });
  test('uses an exact dictionary meaning when API is missing', async () => { delete global.Translator; delete self.CTPTranslator; eval(code); expect(await self.CTPTranslator.translate('你好')).toEqual({ text:'hello; hi', method:'dictionary' }); });
  test('does not present word-by-word gloss as sentence translation', async () => { delete global.Translator; delete self.CTPTranslator; eval(code); expect(await self.CTPTranslator.translate('你好世界')).toEqual({ text:null, method:'unavailable' }); });
  afterEach(() => { global.Translator = { availability:jest.fn(), create:jest.fn() }; });
});

describe('v2 page artifact', () => {
  const code = fs.readFileSync(path.join(__dirname, '../extension/panel-v2.js'), 'utf8');
  beforeEach(() => {
    jest.restoreAllMocks();
    document.documentElement.innerHTML = '<head></head><body><p id="sample">你好世界</p></body>';
    global.CTPTranslator = { translate:jest.fn().mockResolvedValue({ text:'Hello world', method:'browser_model' }) };
    global.SpeechSynthesisUtterance = function(text) { this.text=text; };
    global.speechSynthesis = { speak:jest.fn() };
    global.crypto.randomUUID = () => '12345678-1234-1234-1234-123456789012';
  });
  test('parses and injects exactly one root', () => { expect(() => eval(code)).not.toThrow(); eval(code); expect(document.querySelectorAll('#ctp-v2-root')).toHaveLength(1); }); // eslint-disable-line no-eval
  test('starts fully closed rather than leaving a launcher', () => { eval(code); expect(document.querySelector('.ctp2-panel').classList.contains('ctp2-hidden')).toBe(true); expect(document.querySelector('.ctp2-select').classList.contains('ctp2-hidden')).toBe(true); }); // eslint-disable-line no-eval
  test('has Chinese, pinyin and English fields', () => { eval(code); expect(document.querySelector('.ctp2-textarea')).not.toBeNull(); expect(document.querySelector('.ctp2-pinyin')).not.toBeNull(); expect(document.querySelector('.ctp2-translation')).not.toBeNull(); }); // eslint-disable-line no-eval
  test('selection icon is only 29px square', () => { eval(code); const css=document.querySelector('#ctp-v2-root style').textContent; expect(css).toContain('width:29px;height:29px'); }); // eslint-disable-line no-eval
  test('selection icon setting defaults to enabled', () => { eval(code); expect(chrome.storage.sync.get).toHaveBeenCalledWith(expect.arrayContaining(['selectionIcon']),expect.any(Function)); }); // eslint-disable-line no-eval
  test('clicking the selection icon opens and fills the panel', async () => { eval(code); const button=document.querySelector('.ctp2-select'); const selection={toString:()=> '你好',rangeCount:1,getRangeAt:()=>({getBoundingClientRect:()=>({right:10,bottom:10})})}; jest.spyOn(window,'getSelection').mockReturnValue(selection); document.getElementById('sample').dispatchEvent(new MouseEvent('mouseup',{bubbles:true})); await new Promise(r=>setTimeout(r,5)); button.click(); expect(document.querySelector('.ctp2-textarea').value).toBe('你好'); expect(document.querySelector('.ctp2-panel').classList.contains('ctp2-hidden')).toBe(false); }); // eslint-disable-line no-eval
  test('selection strips ruby pronunciation from annotated text', async () => { document.getElementById('sample').innerHTML='<ruby>你<rt>nǐ</rt></ruby><ruby>好<rt>hǎo</rt></ruby>'; eval(code); const range=document.createRange();range.selectNodeContents(document.getElementById('sample'));range.getBoundingClientRect=()=>({right:10,bottom:10});const selection=getSelection();selection.removeAllRanges();selection.addRange(range);document.getElementById('sample').dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));await new Promise(r=>setTimeout(r,5));document.querySelector('.ctp2-select').click();expect(document.querySelector('.ctp2-textarea').value).toBe('你好'); }); // eslint-disable-line no-eval
  test('close button removes the panel without a persistent pill', () => { eval(code); const panel=document.querySelector('.ctp2-panel'); panel.classList.remove('ctp2-hidden'); document.querySelector('.ctp2-close').click(); expect(panel.classList.contains('ctp2-hidden')).toBe(true); expect(document.querySelector('.ctp2-select').classList.contains('ctp2-hidden')).toBe(true); }); // eslint-disable-line no-eval
  test('pinyin eye independently hides pinyin', () => { eval(code); const eye=document.querySelector('[data-eye="py"]'); eye.click(); expect(document.querySelector('.ctp2-pinyin').classList.contains('ctp2-hidden')).toBe(true); expect(document.querySelector('.ctp2-translation').classList.contains('ctp2-hidden')).toBe(false); }); // eslint-disable-line no-eval
  test('English eye independently hides translation', () => { eval(code); document.querySelector('[data-eye="en"]').click(); expect(document.querySelector('.ctp2-translation').classList.contains('ctp2-hidden')).toBe(true); }); // eslint-disable-line no-eval
  test('listen uses browser speech fallback', () => { eval(code); const area=document.querySelector('.ctp2-textarea'); area.value='你好'; document.querySelector('[data-action="listen"]').click(); expect(speechSynthesis.speak).toHaveBeenCalledTimes(1); }); // eslint-disable-line no-eval
});
