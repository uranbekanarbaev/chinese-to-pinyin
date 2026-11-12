const fs = require('fs');
const path = require('path');
const { TextEncoder, TextDecoder } = require('util');
global.TextEncoder ||= TextEncoder;
global.TextDecoder ||= TextDecoder;
const { JSDOM } = require('jsdom');

const extension = file => path.join(__dirname, '..', 'extension', file);
const html = fs.readFileSync(extension('popup-v2.html'), 'utf8');
const bootstrap = fs.readFileSync(extension('popup-bootstrap.js'), 'utf8');
const css = fs.readFileSync(extension('popup-v2.css'), 'utf8');

describe('fast and visible popup startup', () => {
  test('the loading shell exists in the HTML before application scripts execute', () => {
    expect(html).toMatch(/<body class="loading">/);
    expect(html).toContain('id="startup-state"');
    expect(html).toContain('Opening…');
  });

  test('the 900 KB dictionary is not parsed during every popup opening', () => {
    const sources = [...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
    expect(sources.slice(0, 3)).toEqual(['i18n/catalog.js', 'lib/i18n.js', 'popup-bootstrap.js']);   // the words first, so even the first message is in the language of the person
    expect(sources).not.toContain('lib/dict.js');
    expect(sources.indexOf('lib/amplitude.js')).toBeLessThan(sources.indexOf('lib/ga4.js'));
    expect(sources.indexOf('lib/ga4.js')).toBeLessThan(sources.indexOf('popup-v2.js'));
    expect(sources.at(-1)).toBe('popup-v2.js');
    expect(sources.filter(file => !fs.existsSync(extension(file)))).toEqual([]);
  });

  test('successful startup removes the loading state', () => {
    const dom = new JSDOM('<body class="loading"><div id="startup-state"><i class="startup-spinner"></i><span id="startup-message">Opening…</span></div></body>', { runScripts: 'outside-only' });
    dom.window.eval(bootstrap);
    expect(dom.window.document.body.classList.contains('loading')).toBe(true);
    dom.window.__ctpPopupReady();
    expect(dom.window.document.body.classList.contains('loading')).toBe(false);
    expect(dom.window.document.getElementById('startup-state').hidden).toBe(true);
    dom.window.close();
  });

  test('a startup failure stays visible and tells the user how to recover', () => {
    const dom = new JSDOM('<body class="loading"><div id="startup-state"><i class="startup-spinner"></i><span id="startup-message">Opening…</span></div></body>', { runScripts: 'outside-only' });
    dom.window.eval(bootstrap);
    dom.window.__ctpPopupFail();
    expect(dom.window.document.body.classList.contains('failed')).toBe(true);
    expect(dom.window.document.getElementById('startup-message').textContent).toMatch(/refresh the page/i);
    dom.window.close();
  });

  test('height follows 80% of a short screen up to Chrome’s 600px limit, while width stays fixed', () => {
    const dom = new JSDOM('<body class="loading"><div id="startup-state"><span id="startup-message"></span></div></body>', { runScripts: 'outside-only' });
    Object.defineProperty(dom.window.screen, 'availHeight', { value: 700, configurable: true });
    dom.window.eval(bootstrap);
    expect(dom.window.document.documentElement.style.getPropertyValue('--ctp-popup-height')).toBe('560px');
    expect(css).toContain('width:500px');
    expect(css).toContain('height:var(--ctp-popup-height,600px)');
    dom.window.__ctpPopupReady();
    dom.window.close();
  });

  test('long reverse-mode output scrolls in normal document flow instead of overlapping', () => {
    expect(html).toMatch(/class="composer-output"[\s\S]*id="pinyin-preview"[\s\S]*id="composer-pinyin"[\s\S]*id="composer-english"[\s\S]*id="pinyin-candidates"/);
    expect(css).toMatch(/\.composer-output\{[^}]*overflow-y:auto/);
    expect(css).toMatch(/main\.pinyin-input-mode \.composer-output\{[^}]*flex:1 1 auto/);
    expect(css).toMatch(/main\.pinyin-input-mode>\.composer\{[^}]*min-height:150px[^}]*max-height:230px/);
  });
});
