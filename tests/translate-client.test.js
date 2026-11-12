/** translate/client.js: the engine runs in a worker, answers requests, and is closed when nobody has asked for a while (it holds ~100 MB of models). */
let workers;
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
  require('../extension/translate/client.js');
});
afterEach(() => { jest.useRealTimers(); delete global.Worker; });

test('translates through one worker that is started on the first request', async () => {
  const first = CTPLocalMT.translate('你好', 'zh', 'en');
  jest.advanceTimersByTime(5);
  expect(await first).toBe('[zh>en] 你好');
  const second = CTPLocalMT.translate('Hello', 'en', 'zh');
  jest.advanceTimersByTime(5);
  expect(await second).toBe('[en>zh] Hello');
  expect(workers).toHaveLength(1);
});

test('the engine is closed after a quiet minute and started again by the next request', async () => {
  const done = CTPLocalMT.translate('你好', 'zh', 'en');
  jest.advanceTimersByTime(5); await done;
  expect(CTPLocalMT.isRunning()).toBe(true);
  jest.advanceTimersByTime(46000);
  expect(workers[0].terminated).toBe(true);
  expect(CTPLocalMT.isRunning()).toBe(false);
  const again = CTPLocalMT.translate('谢谢', 'zh', 'en');
  jest.advanceTimersByTime(5);
  expect(await again).toBe('[zh>en] 谢谢');
  expect(workers).toHaveLength(2);
});

test('a new request before the minute is over keeps the engine', async () => {
  const a = CTPLocalMT.translate('一', 'zh', 'en'); jest.advanceTimersByTime(5); await a;
  jest.advanceTimersByTime(30000);
  const b = CTPLocalMT.translate('二', 'zh', 'en'); jest.advanceTimersByTime(5); await b;
  jest.advanceTimersByTime(30000);
  expect(workers[0].terminated).toBe(false);
});

test('no Worker: it says so instead of throwing from nowhere', async () => {
  delete global.Worker;
  expect(CTPLocalMT.available()).toBe(false);
  await expect(CTPLocalMT.translate('你好', 'zh', 'en')).rejects.toThrow();
});
