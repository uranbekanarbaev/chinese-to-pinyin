/**
 * @jest-environment node
 *
 * What is published as https://pinyin.hsk-tutor.com: the build (deploy/build.js) and the Pages worker
 * (deploy/static/_worker.js) that hands /api/* and /oauth/* over to the backend.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'deploy', 'dist');
const dist = file => path.join(DIST, file);
const listing = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => (
  entry.isDirectory() ? listing(path.join(dir, entry.name)).map(file => `${entry.name}/${file}`) : [entry.name]
));

describe('the built site (deploy/dist)', () => {
  let files;
  beforeAll(() => {
    execFileSync('node', [path.join(ROOT, 'deploy', 'build.js')], { cwd: ROOT });
    files = listing(DIST);
  });

  test('has the website, the two extension pages, a real 404 page and the Pages files', () => {
    expect(files).toEqual(expect.arrayContaining([
      'index.html', 'app.js', 'style.css', 'account.css', '404.html',
      'welcome-page/chinese-to-pinyin.html', 'uninstall-page/chinese-to-pinyin.html',
      '_worker.js', '_routes.json', '_headers',
    ]));
  });

  test('every file the website page loads is in the build', () => {
    const html = fs.readFileSync(dist('index.html'), 'utf8');
    const app = fs.readFileSync(dist('app.js'), 'utf8');
    const wanted = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(match => match[1]);
    wanted.push(...[...app.matchAll(/'(\/vendor\/[^']+)'/g)].map(match => match[1]));
    expect(wanted.length).toBeGreaterThan(6);
    for (const url of wanted) expect(fs.existsSync(dist(url.slice(1)))).toBe(true);
  });

  test('both extension pages load only files that are in the build', () => {
    for (const page of ['welcome-page/chinese-to-pinyin.html', 'uninstall-page/chinese-to-pinyin.html']) {
      const html = fs.readFileSync(dist(page), 'utf8');
      for (const [, url] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) expect(fs.existsSync(dist(url.slice(1)))).toBe(true);
    }
  });

  test('nothing private can be in it: no env files, databases, keys, or the backend', () => {
    const forbidden = /(^|\/)(\.env[^/]*|\.DS_Store|node_modules|[^/]*\.sqlite[^/]*|[^/]*\.pem|[^/]*\.key|backend|tests?)(\/|$)/;
    expect(files.filter(file => forbidden.test(file))).toEqual([]);
    const text = files.filter(file => /\.(html|js|css|json)$/.test(file)).map(file => fs.readFileSync(dist(file), 'utf8')).join('\n');
    expect(text).not.toMatch(/AWS_SECRET|GOOGLE_CLIENT_SECRET|BAIDU_SECRET|TENCENT_SECRET|IFLYTEK_API_SECRET|BEGIN (RSA |EC )?PRIVATE KEY/);
  });

  test('nothing in the site points at a developer machine', () => {
    const text = files.filter(file => /\.(html|css|json)$/.test(file) || file === '_worker.js').map(file => fs.readFileSync(dist(file), 'utf8')).join('\n');
    expect(text).not.toMatch(/localhost|127\.0\.0\.1|8787/);
  });

  test('only /api/* and /oauth/* run the worker — pages and files are served without it', () => {
    expect(JSON.parse(fs.readFileSync(dist('_routes.json'), 'utf8'))).toEqual({ version: 1, include: ['/api/*', '/oauth/*'], exclude: [] });
  });

  test('every Pages file stays under the 25 MiB limit', () => {
    for (const file of files) expect(fs.statSync(dist(file)).size).toBeLessThan(25 * 1024 * 1024);
  });
});

describe('the Pages worker (_worker.js)', () => {
  const source = fs.readFileSync(path.join(ROOT, 'deploy', 'static', '_worker.js'), 'utf8');
  const worker = new Function(source.replace('export default', 'return'))();
  const assets = { fetch: jest.fn(async () => new Response('static file')) };
  const call = (url, init, env = {}) => worker.fetch(new Request(url, init), { ASSETS: assets, ...env });
  let upstream;

  beforeEach(() => {
    assets.fetch.mockClear();
    upstream = jest.fn(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
    global.fetch = upstream;
  });

  test('/api goes to the backend with the same path, query, method, headers and body', async () => {
    const response = await call('https://pinyin.hsk-tutor.com/api/vocabulary?x=1', {
      method: 'POST', headers: { 'x-ctp-user': 'guest_1', 'content-type': 'application/json' }, body: '{"text":"你"}',
    });
    expect(response.status).toBe(200);
    const sent = upstream.mock.calls[0][0];
    expect(sent.url).toBe('https://api-pinyin.hsk-tutor.com/api/vocabulary?x=1');
    expect(sent.method).toBe('POST');
    expect(sent.headers.get('x-ctp-user')).toBe('guest_1');
    expect(await sent.text()).toBe('{"text":"你"}');
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  test('/oauth/callback goes to the backend too (Google returns there)', async () => {
    await call('https://pinyin.hsk-tutor.com/oauth/callback?code=abc&state=s');
    expect(upstream.mock.calls[0][0].url).toBe('https://api-pinyin.hsk-tutor.com/oauth/callback?code=abc&state=s');
  });

  test('the answer comes back untouched: status, cookie and redirect included', async () => {
    upstream.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://pinyin.hsk-tutor.com/?oauth_user=google_1', 'set-cookie': 'ctp_user=google_1; Path=/; HttpOnly' } }));
    const response = await call('https://pinyin.hsk-tutor.com/oauth/callback?code=abc');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://pinyin.hsk-tutor.com/?oauth_user=google_1');
    expect(response.headers.get('set-cookie')).toContain('ctp_user=google_1');
  });

  test('the backend address is the API_ORIGIN setting of the Pages project when there is one', async () => {
    await call('https://pinyin.hsk-tutor.com/api/health', {}, { API_ORIGIN: 'https://backend.example.net' });
    expect(upstream.mock.calls[0][0].url).toBe('https://backend.example.net/api/health');
  });

  test('everything else is a static file', async () => {
    for (const url of ['https://pinyin.hsk-tutor.com/', 'https://pinyin.hsk-tutor.com/welcome-page/chinese-to-pinyin', 'https://pinyin.hsk-tutor.com/apiary', 'https://pinyin.hsk-tutor.com/oauthx/y']) {
      expect(await (await call(url)).text()).toBe('static file');
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  test('a path cannot be bent to reach another host', async () => {
    for (const url of ['https://pinyin.hsk-tutor.com//evil.example/api/x', 'https://pinyin.hsk-tutor.com/api/../../x', 'https://pinyin.hsk-tutor.com/%2e%2e/api/x']) {
      await call(url);
    }
    for (const [request] of upstream.mock.calls) expect(new URL(request.url).host).toBe('api-pinyin.hsk-tutor.com');
  });

  test('a backend that is down gives a short JSON message, not a Cloudflare error page', async () => {
    for (const status of [520, 521, 522, 523, 524, 525, 526, 530]) {
      upstream.mockResolvedValue(new Response('<html>Cloudflare error</html>', { status }));
      const response = await call('https://pinyin.hsk-tutor.com/api/health');
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect((await response.json()).error).toMatch(/not reachable right now/);
    }
    upstream.mockRejectedValue(new TypeError('network'));
    expect((await call('https://pinyin.hsk-tutor.com/api/tts', { method: 'POST', body: '{}' })).status).toBe(503);
  });

  test("the backend's own errors (400, 401, 404, 429, 500) reach the caller as they are", async () => {
    for (const status of [400, 401, 404, 429, 500]) {
      upstream.mockResolvedValue(new Response(`{"error":"e${status}"}`, { status }));
      const response = await call('https://pinyin.hsk-tutor.com/api/vocabulary');
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: `e${status}` });
    }
  });
});
