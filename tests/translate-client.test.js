/** translate/client.js: the engine runs in a worker, answers requests, and is closed when nobody has asked for a while (it holds ~100 MB of models). */
let workers, ensured;
class FakeWorker {
  constructor(url) { this.url = url; this.terminated = false; workers.push(this); }
  postMessage(m) { setTimeout(() => this.onmessage && this.onmessage({ data: { type: 'result', id: m.id, text: `[${m.from}>${m.to}] ${m.text}` } }), 0); }
  terminate() { this.terminated = true; }
}
beforeEach(() => {
  workers = [];
  jest.useFakeTimers();
  global.Worker = FakeWorker;
  jest.resetModules(); delete self.CTPLocalMT;
  ensured = [];
  self.CTPModels = { ensure: jest.fn(async id => { ensured.push(id); }), has: jest.fn(async () => true) };   // the models are kept (downloaded once, lib/model-store.js)
  require('../extension/translate/client.js');
});
afterEach(() => { jest.useRealTimers(); delete global.Worker; });

const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };   // the model check comes first, then the engine is asked

test('translates through one worker that is started on the first request', async () => {
  const first = CTPLocalMT.translate('你好', 'zh', 'en'); await tick();
  jest.advanceTimersByTime(5);
  expect(await first).toBe('[zh>en] 你好');
  const second = CTPLocalMT.translate('Hello', 'en', 'zh'); await tick();
  jest.advanceTimersByTime(5);
  expect(await second).toBe('[en>zh] Hello');
  expect(workers).toHaveLength(1);
});

test('the engine is closed after a quiet minute and started again by the next request', async () => {
  const done = CTPLocalMT.translate('你好', 'zh', 'en'); await tick();
  jest.advanceTimersByTime(5); await done;
  expect(CTPLocalMT.isRunning()).toBe(true);
  jest.advanceTimersByTime(46000);
  expect(workers[0].terminated).toBe(true);
  expect(CTPLocalMT.isRunning()).toBe(false);
  const again = CTPLocalMT.translate('谢谢', 'zh', 'en'); await tick();
  jest.advanceTimersByTime(5);
  expect(await again).toBe('[zh>en] 谢谢');
  expect(workers).toHaveLength(2);
});

test('a new request before the minute is over keeps the engine', async () => {
  const a = CTPLocalMT.translate('一', 'zh', 'en'); await tick(); jest.advanceTimersByTime(5); await a;
  jest.advanceTimersByTime(30000);
  const b = CTPLocalMT.translate('二', 'zh', 'en'); await tick(); jest.advanceTimersByTime(5); await b;
  jest.advanceTimersByTime(30000);
  expect(workers[0].terminated).toBe(false);
});

test('no Worker: it says so instead of throwing from nowhere', async () => {
  delete global.Worker;
  expect(CTPLocalMT.available()).toBe(false);
  await expect(CTPLocalMT.translate('你好', 'zh', 'en')).rejects.toThrow();
});

test('each direction asks for its own model before the engine is asked, once per request (the store keeps the downloads apart)', async () => {
  const a = CTPLocalMT.translate('你好', 'zh', 'en');
  const b = CTPLocalMT.translate('hello', 'en', 'zh');
  await tick();
  jest.advanceTimersByTime(5);
  await Promise.all([a, b]);
  expect(ensured.sort()).toEqual(['translate-enzh', 'translate-zhen']);
});

test('a model that cannot be downloaded rejects the translation, and the engine is not started', async () => {
  self.CTPModels.ensure = jest.fn(async () => { throw new Error('offline'); });
  await expect(CTPLocalMT.translate('你好', 'zh', 'en')).rejects.toThrow('offline');
  expect(workers).toHaveLength(0);
});

test('ready() says whether a direction needs no download any more', async () => {
  self.CTPModels.has = jest.fn(async id => id === 'translate-zhen');
  expect(await CTPLocalMT.ready('zh', 'en')).toBe(true);
  expect(await CTPLocalMT.ready('en', 'zh')).toBe(false);
});
