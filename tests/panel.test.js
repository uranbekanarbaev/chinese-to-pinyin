/**
 * Tests for the in-page panel (panel.js)
 * Panel uses IIFE pattern so we test by loading it in jsdom context
 */

// Mock chrome APIs (already done in setup.js)
// Mock PinyinPro, CDICT, segmentChinese (already in setup.js)

describe('Panel DOM injection', () => {
  let panelCode;

  beforeAll(() => {
    const fs = require('fs');
    const path = require('path');
    panelCode = fs.readFileSync(
      path.join(__dirname, '../extension/panel.js'), 'utf-8'
    );
  });

  beforeEach(() => {
    // Reset DOM
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    // Remove panel root if exists
    const existing = document.getElementById('ctp-panel-root');
    if (existing) existing.remove();
    // Remove any style elements added by panel
    document.querySelectorAll('style').forEach(s => s.remove());
  });

  test('panel.js can be parsed without errors', () => {
    expect(() => { new Function(panelCode)(); }).not.toThrow(); // eslint-disable-line no-new-func
  });

  test('injects #ctp-panel-root into document', () => {
    eval(panelCode); // eslint-disable-line no-eval
    expect(document.getElementById('ctp-panel-root')).not.toBeNull();
  });

  test('does not double-inject if run twice', () => {
    eval(panelCode); // eslint-disable-line no-eval
    eval(panelCode); // eslint-disable-line no-eval
    expect(document.querySelectorAll('#ctp-panel-root').length).toBe(1);
  });

  test('#ctp-panel is visible by default', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const panel = document.getElementById('ctp-panel');
    expect(panel).not.toBeNull();
    expect(panel.classList.contains('hidden')).toBe(false);
  });

  test('#ctp-launcher is not visible by default', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const launcher = document.getElementById('ctp-launcher');
    expect(launcher).not.toBeNull();
    expect(launcher.classList.contains('visible')).toBe(false);
  });

  test('has TEXT field with eye-on by default', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const eye = document.getElementById('ctp-eye-text');
    expect(eye).not.toBeNull();
    expect(eye.classList.contains('active')).toBe(true);
  });

  test('has PINYIN field with eye-on by default', () => {
    eval(panelCode); // eslint-disable-line no-eval
    expect(document.getElementById('ctp-eye-pinyin').classList.contains('active')).toBe(true);
  });

  test('has TRANSLATION field with eye-off by default', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const eye = document.getElementById('ctp-eye-translation');
    expect(eye.classList.contains('active')).toBe(false);
  });

  test('translation body is hidden by default', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const translBody = document.getElementById('ctp-translation-body');
    expect(translBody.hidden).toBe(true);
  });

  test('text body shows placeholder text initially', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const textEl = document.getElementById('ctp-text-body');
    expect(textEl.textContent).toContain('Select Chinese text');
  });

  test('has Annotate Page button', () => {
    eval(panelCode); // eslint-disable-line no-eval
    expect(document.getElementById('ctp-annotate-btn')).not.toBeNull();
  });

  test('has Auto-annotate toggle', () => {
    eval(panelCode); // eslint-disable-line no-eval
    expect(document.getElementById('ctp-auto-toggle')).not.toBeNull();
  });

  test('close button hides panel and shows launcher', () => {
    eval(panelCode); // eslint-disable-line no-eval
    document.getElementById('ctp-close').click();
    expect(document.getElementById('ctp-panel').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('ctp-launcher').classList.contains('visible')).toBe(true);
  });

  test('launcher button shows panel and hides launcher', () => {
    eval(panelCode); // eslint-disable-line no-eval
    document.getElementById('ctp-close').click(); // close first
    document.getElementById('ctp-launcher').click(); // then re-open
    expect(document.getElementById('ctp-panel').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('ctp-launcher').classList.contains('visible')).toBe(false);
  });

  test('clicking eye-text toggles text body visibility', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const textBody = document.getElementById('ctp-text-body');
    const eye = document.getElementById('ctp-eye-text');
    expect(textBody.hidden).toBe(false); // ON by default
    eye.click();
    expect(textBody.hidden).toBe(true);  // now hidden
    eye.click();
    expect(textBody.hidden).toBe(false); // back to visible
  });

  test('clicking eye-translation shows translation body', () => {
    eval(panelCode); // eslint-disable-line no-eval
    const translBody = document.getElementById('ctp-translation-body');
    expect(translBody.hidden).toBe(true);
    document.getElementById('ctp-eye-translation').click();
    expect(translBody.hidden).toBe(false);
  });
});
