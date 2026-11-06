/**
 * The welcome and uninstall pages of the extension, as they are published on
 * https://pinyin.hsk-tutor.com (deploy/static): the REAL html + scripts in jsdom. They are a static copy
 * of the two Next.js pages that lived on hsk-tutor.com, so what matters is that the copy sends the very
 * same analytics and behaves the same.
 */
const fs = require('fs');
const path = require('path');
// jest's jsdom environment hides these Node globals, and requiring jsdom itself needs them.
Object.assign(global, { TextEncoder: require('util').TextEncoder, TextDecoder: require('util').TextDecoder });
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', 'deploy', 'static', file), 'utf8');
const TRACK = read('assets/track.js');
const WELCOME_JS = read('assets/welcome.js');
const UNINSTALL_JS = read('assets/uninstall.js');
const WELCOME_URL = 'https://pinyin.hsk-tutor.com/welcome-page/chinese-to-pinyin';
const UNINSTALL_URL = 'https://pinyin.hsk-tutor.com/uninstall-page/chinese-to-pinyin';
const AMPLITUDE = 'https://api2.amplitude.com/2/httpapi';
const KEY = '916679c660861c2c9888b2f93f0675f2';

// Opens one page. Timers are captured instead of run (run(ms) fires the ones due at or before ms).
function open(file, url, scripts, { visible = true } = {}) {
  const html = read(file).replace(/<script src="[^"]*"><\/script>/g, '');
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = jest.fn(() => Promise.resolve({}));
  if (!visible) Object.defineProperty(w.document, 'visibilityState', { value: 'hidden' });
  if (!w.crypto.randomUUID) w.crypto.randomUUID = () => 'uuid-from-test';
  w.HTMLCanvasElement.prototype.getContext = () => ({ clearRect() {}, save() {}, restore() {}, translate() {}, rotate() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, closePath() {} });
  w.requestAnimationFrame = () => 0;
  w.timers = [];
  w.setTimeout = (fn, ms) => { w.timers.push({ fn, ms }); return w.timers.length; };
  w.run = ms => w.timers.filter(timer => timer.ms <= ms).forEach(timer => timer.fn());
  for (const script of scripts) w.eval(script);
  return w;
}
const sentEvents = w => w.fetch.mock.calls
  .filter(([url]) => url === AMPLITUDE)
  .map(([, options]) => JSON.parse(options.body).events[0]);
const eventNames = w => sentEvents(w).map(event => event.event_type);

describe('analytics (assets/track.js)', () => {
  test('an event keeps the analytics schema and uses the website visitor identity', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL + '?amp_did=device-42', [TRACK]);
    w.fetch.mockClear();
    w.ctpTrack('some_event', { extra: 1 });
    const [url, options] = w.fetch.mock.calls[0];
    expect(url).toBe(AMPLITUDE);
    expect(options).toMatchObject({ method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' } });
    const body = JSON.parse(options.body);
    expect(body.api_key).toBe(KEY);
    expect(body.events).toHaveLength(1);
    expect(body.events[0]).toMatchObject({
      event_type: 'some_event',
      device_id: 'web_uuid-from-test',
      platform: 'Web',
      language: expect.any(String),
      event_properties: { route: '/welcome-page/chinese-to-pinyin', entry_from_extension: true, extra: 1 },
    });
    expect(typeof body.events[0].time).toBe('number');
  });

  test('an extension visit preserves attribution without reusing its device id; web identity stays stable', () => {
    const fromExtension = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL + '?amp_did=device-42', [TRACK]);
    expect(fromExtension.localStorage.getItem('ctp_amp_device_id')).toBe('web_uuid-from-test');
    expect(sentEvents(fromExtension).every(event => event.device_id !== 'device-42')).toBe(true);
    expect(fromExtension.sessionStorage.getItem('cso_from_extension')).toBe('1');

    const plain = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL, [TRACK]);
    plain.ctpTrack('a');
    plain.ctpTrack('b');
    const ids = sentEvents(plain).map(event => event.device_id);
    expect(ids[0]).toMatch(/^web_/);
    expect(new Set(ids).size).toBe(1);
    expect(sentEvents(plain).every(event => event.event_properties.entry_from_extension === false)).toBe(true);
  });

  test('every page view is reported, and "still reading" after 15, 30 and 60 seconds while the tab is visible', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL, [TRACK]);
    expect(sentEvents(w)[0]).toMatchObject({ event_type: 'page_viewed', event_properties: { page: '/welcome-page/chinese-to-pinyin' } });
    expect(w.timers.map(timer => timer.ms)).toEqual([15000, 30000, 60000]);
    w.run(60000);
    expect(sentEvents(w).filter(event => event.event_type === 'page_engaged').map(event => event.event_properties.elapsed_seconds)).toEqual([15, 30, 60]);
    expect(sentEvents(w).filter(event => event.event_type === 'page_engaged').every(event => event.event_properties.engagement_evidence === 'timer_only')).toBe(true);
  });

  test('...but not while the tab is in the background', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL, [TRACK], { visible: false });
    w.run(60000);
    expect(eventNames(w)).toEqual(['page_viewed']);
  });

  test('Google Analytics gets the same page_view the site sends, under the same measurement id', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL + '?amp_did=device-42', [TRACK]);
    const queue = Array.from(w.dataLayer, entry => Array.from(entry));
    expect(queue[0][0]).toBe('js');
    expect(queue[1]).toEqual(['config', 'G-FDPQDVEKR0', { send_page_view: false, cookie_flags: 'SameSite=None;Secure' }]);
    expect(queue[2]).toEqual(['event', 'page_view', {
      page_path: '/welcome-page/chinese-to-pinyin',
      page_location: 'https://pinyin.hsk-tutor.com/welcome-page/chinese-to-pinyin',
      page_title: '/welcome-page/chinese-to-pinyin | Chinese to Pinyin',
      send_to: 'G-FDPQDVEKR0',
    }]);
    expect(w.document.head.querySelector('script[src="https://www.googletagmanager.com/gtag/js?id=G-FDPQDVEKR0"]')).not.toBeNull();
  });

  test.each([
    ['a developer machine (localhost)', 'http://localhost:8788/welcome-page/chinese-to-pinyin'],
    ['a developer machine (127.0.0.1)', 'http://127.0.0.1:8788/welcome-page/chinese-to-pinyin'],
    ['a Pages preview address', 'https://chinese-to-pinyin.pages.dev/welcome-page/chinese-to-pinyin'],
    ['a preview of one deployment', 'https://3f2a1c9e.chinese-to-pinyin.pages.dev/welcome-page/chinese-to-pinyin'],
  ])('nothing is sent from %s', (_, url) => {
    const w = open('welcome-page/chinese-to-pinyin.html', url + '?amp_did=x', [TRACK, WELCOME_JS]);
    w.ctpTrack('anything');
    w.run(60000);
    expect(w.fetch).not.toHaveBeenCalled();
    expect(w.dataLayer).toBeUndefined();
  });

  test('blocked storage does not break the page', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL, [TRACK]);
    w.Storage.prototype.getItem = () => { throw new Error('blocked'); };
    w.Storage.prototype.setItem = () => { throw new Error('blocked'); };
    expect(() => w.ctpTrack('event')).not.toThrow();
    expect(sentEvents(w).at(-1).device_id).toMatch(/^web_/);
  });
});

describe('welcome page', () => {
  test('shows the accepted value-first welcome and both instruction screenshots', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL, [TRACK, WELCOME_JS]);
    expect(w.document.title).toBe('Chinese to Pinyin — Try it');
    expect(w.document.querySelector('h1').textContent).toBe('Read it in pinyin.');
    expect(w.document.querySelector('#try').textContent).toBe('Show pinyin');
    expect(w.document.querySelector('#pin-step').hidden).toBe(false);
    expect([...w.document.querySelectorAll('#guide figcaption')].map(p => p.textContent)).toEqual([
      '1Pin it if you need to',
      '2Open the extension',
    ]);
    expect([...w.document.images].map(img => img.getAttribute('src'))).toEqual([
      '/onboarding-v2/assets/pinyin-1.png',
      '/onboarding-v2/assets/pinyin-2.png',
    ]);
  });

  test('reports that the page was opened', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL + '?amp_did=device-42', [TRACK, WELCOME_JS]);
    expect(eventNames(w)).toEqual(['page_viewed', 'приветственная_страница_открыта']);
    expect(sentEvents(w)[1].event_properties).toMatchObject({ route: '/welcome-page/chinese-to-pinyin', entry_from_extension: true });
  });

  test('the confetti canvas covers the page without catching clicks and removes itself', () => {
    const w = open('welcome-page/chinese-to-pinyin.html', WELCOME_URL, [TRACK, WELCOME_JS]);
    const canvas = w.document.querySelector('canvas');
    expect(canvas.style.pointerEvents).toBe('none');
    expect(canvas.style.position).toBe('fixed');
    w.run(2000);
    expect(w.document.querySelector('canvas')).toBeNull();
  });
});

describe('uninstall page', () => {
  const FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSc0H7hTMex3YSAk5xhlCMA5V-3qEHHv-IElPZBEtqz4z7qSLQ/formResponse';
  const type = (w, value) => {
    const answer = w.document.getElementById('answer');
    answer.value = value;
    answer.dispatchEvent(new w.Event('input', { bubbles: true }));
  };

  test('asks why, with the box focused and Send disabled until something is written', () => {
    const w = open('uninstall-page/chinese-to-pinyin.html', UNINSTALL_URL, [TRACK, UNINSTALL_JS]);
    expect(w.document.title).toBe('Uninstalled — Chinese to Pinyin | HSK Tutor');
    expect(w.document.querySelector('meta[name=robots]').content).toBe('noindex, nofollow');
    expect(w.document.querySelector('h1').textContent).toBe('Sorry to see you go');
    expect(w.document.querySelector('.page_subtitle__o2vmz').textContent).toBe('Why did you remove Chinese to Pinyin?');
    expect(w.document.activeElement).toBe(w.document.getElementById('answer'));
    const send = w.document.getElementById('send');
    expect(send.disabled).toBe(true);
    type(w, '   ');
    expect(send.disabled).toBe(true);
    type(w, 'too slow');
    expect(send.disabled).toBe(false);
    type(w, '');
    expect(send.disabled).toBe(true);
  });

  test('reports that the page was opened', () => {
    const w = open('uninstall-page/chinese-to-pinyin.html', UNINSTALL_URL, [TRACK, UNINSTALL_JS]);
    expect(eventNames(w)).toEqual(['page_viewed', 'страница_удаления_открыта']);
  });

  test('Send feedback: posts the trimmed answer to the Google Form, reports it, and says thank you', () => {
    const w = open('uninstall-page/chinese-to-pinyin.html', UNINSTALL_URL, [TRACK, UNINSTALL_JS]);
    type(w, '  Too slow on long pages  ');
    w.fetch.mockClear();
    w.document.getElementById('send').click();

    const [formCall] = w.fetch.mock.calls.filter(([url]) => url === FORM);
    expect(formCall[1].method).toBe('POST');
    expect(formCall[1].mode).toBe('no-cors');
    expect(formCall[1].body.toString()).toBe('entry.751837837=Too+slow+on+long+pages+%28Chrome+Extension%29');
    const feedback = sentEvents(w).find(event => event.event_type === 'отзыв_отправлен');
    expect(feedback.event_properties['длина_ответа']).toBe('Too slow on long pages'.length);

    const shown = w.document.getElementById('page').textContent;
    expect(shown).toContain('Thank you');
    expect(shown).toContain('Your feedback helps us improve the extension.');
    expect(w.document.getElementById('answer')).toBeNull();
  });

  test('an empty answer is never sent', () => {
    const w = open('uninstall-page/chinese-to-pinyin.html', UNINSTALL_URL, [TRACK, UNINSTALL_JS]);
    w.fetch.mockClear();
    const send = w.document.getElementById('send');
    send.disabled = false;              // even if something enabled the button
    type(w, '   ');
    send.disabled = false;
    send.click();
    expect(w.fetch).not.toHaveBeenCalled();
    expect(w.document.getElementById('answer')).not.toBeNull();
  });

  test('a failing Google Form request does not get in the way', async () => {
    const w = open('uninstall-page/chinese-to-pinyin.html', UNINSTALL_URL, [TRACK, UNINSTALL_JS]);
    w.fetch = jest.fn(() => Promise.reject(new Error('offline')));
    type(w, 'anything');
    expect(() => w.document.getElementById('send').click()).not.toThrow();
    await Promise.resolve();
    expect(w.document.getElementById('page').textContent).toContain('Thank you');
  });
});
