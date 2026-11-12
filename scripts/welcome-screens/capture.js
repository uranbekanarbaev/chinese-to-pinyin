// Takes the real screens of the extension for the "how to use" steps of the welcome page (English interface), to be composed into
// browser-window pictures by compose.js.
//   npm i --no-save playwright-core@1.54   (and Chrome for Testing from the Playwright cache: npx playwright-core install chromium)
//   node scripts/welcome-screens/capture.js && node scripts/welcome-screens/compose.js   → deploy/static/welcome/img/step-1..6.jpg
const { chromium } = require('playwright-core');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..', '..');
const ext = ROOT + '/extension', PROFILE = path.join(os.tmpdir(), 'ctp-steps-profile'), OUT = __dirname + '/.parts';
fs.mkdirSync(OUT, { recursive: true });
const DEMO = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>北京的春天</title><style>
body{margin:0;font:19px/1.9 "PingFang SC","Noto Sans SC",sans-serif;color:#222;background:#f6f4ef}
header{background:#fff;color:#b3261e;border-bottom:4px solid #b3261e;padding:14px 40px;font-size:24px;font-weight:800;letter-spacing:.1em;display:flex;gap:28px;align-items:baseline}
header span{font-size:16px;font-weight:500;color:#555;letter-spacing:0}
main{max-width:760px;margin:0 auto;padding:36px 40px 60px;background:#fff;min-height:100vh}
h1{font-size:34px;margin:0 0 6px;line-height:1.35}.meta{color:#888;font-size:14px;margin:0 0 26px}
p{margin:0 0 18px}.pic{height:150px;border-radius:8px;margin:0 0 22px;background:linear-gradient(120deg,#cfe8d4,#f3d9e3 55%,#fbe7b8)}
</style></head><body><header>新闻网<span>首页　国内　生活　文化</span></header><main>
<h1>北京的春天</h1><p class="meta">2026年4月12日　来源：生活周刊</p><div class="pic"></div>
<p>春天是北京最美的季节。公园里的花都开了，很多人去散步、拍照。</p>
<p>周末我和朋友一起去了颐和园，天气很好，湖边的柳树又绿又软。我们走了两个小时，然后在一家小店吃了热腾腾的面条。</p>
<p>你喜欢哪个季节？欢迎告诉我们。</p></main></body></html>`;
const MENU = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;width:1100px;height:600px;background:#2b1b14;font-family:"PingFang SC","Songti SC",serif;display:grid;place-items:center}
.board{width:900px;height:520px;background:linear-gradient(160deg,#b3261e,#8d1a14);border:10px solid #e8c36a;border-radius:18px;color:#fbe7b8;padding:34px 60px;box-shadow:0 20px 50px rgba(0,0,0,.5)}
h1{margin:0 0 40px;font-size:54px;text-align:center;letter-spacing:.3em;color:#ffe9a8}
.row{display:flex;justify-content:space-between;font-size:40px;line-height:2;border-bottom:2px dashed rgba(232,195,106,.45)}
</style></head><body><div class="board"><h1>今日菜单</h1>
<div class="row"><span>红烧牛肉面</span><span>￥28</span></div><div class="row"><span>北京烤鸭</span><span>￥128</span></div><div class="row"><span>麻婆豆腐</span><span>￥26</span></div><div class="row"><span>热茶一壶</span><span>￥12</span></div></div></body></html>`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const exe = execSync('find ~/Library/Caches/ms-playwright/chromium-1254 -name "Google Chrome for Testing" -type f | head -1').toString().trim();
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(PROFILE, { executablePath: exe, headless: false, deviceScaleFactor: 2, args: ['--headless=new', '--lang=en-US', '--disable-extensions-except=' + ext, '--load-extension=' + ext], viewport: { width: 1144, height: 846 }, locale: 'en-US' });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  await ctx.route('https://example.test/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: DEMO }));
  await ctx.route(/amplitude|google-analytics/, r => r.abort());
  await sw.evaluate(() => chrome.storage.sync.set({ uiLang: 'en' }));
  for (const p of ctx.pages()) if (/pinyinconvert/.test(p.url())) await p.close();
  const demo = await ctx.newPage(); await demo.goto('https://example.test/'); await demo.waitForTimeout(1200);
  await demo.screenshot({ path: OUT + '/page-plain.png' });
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://example.test/*' }))[0].id);
  const rects = {};
  const rect = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel);
  async function panel(name, work, connect) {
    await sw.evaluate(async ([tab, c]) => { await chrome.storage.local.remove(['popupState', 'pendingText']); if (c) await chrome.storage.local.set({ pendingTabId: tab }); }, [tabId, !!connect]);
    const p = await ctx.newPage(); await p.setViewportSize({ width: 400, height: 756 });
    await p.goto('chrome-extension://' + id + '/popup-v2.html?panel=1'); await p.waitForTimeout(1800);
    await work(p);
    // in a real side panel the page in front is the one the person reads, so there is no "cannot annotate this page" line (here the panel is a tab of its own)
    await p.evaluate(() => { document.getElementById('status').textContent = ''; });
    await p.screenshot({ path: `${OUT}/panel-${name}.png` });
    await p.close();
  }
  await panel('annotate', async p => {
    rects.annotate = await rect(p, '#annotate');
    await p.click('#annotate'); await p.waitForTimeout(3000);
  }, true);
  await demo.bringToFront(); await demo.waitForTimeout(800); await demo.screenshot({ path: OUT + '/page-annotated.png' });
  await panel('empty', async p => { rects.emptyAnnotate = await rect(p, '#annotate'); }, true);
  await panel('text', async p => {
    await p.click('#source'); await p.keyboard.type('你好！我喜欢学习中文。');
    for (let i = 0; i < 40; i++) { const ok = await p.evaluate(() => { const en = [...document.querySelectorAll('.gloss-en')]; return en.length >= 2 && en.every(e => /[A-Za-z]{3}/.test(e.textContent) && !/Translating|unavailable/.test(e.textContent)); }); if (ok) break; await sleep(500); }
    await sleep(400);
  }, true);
  await panel('pinyin', async p => {
    await p.click('#pinyin-input-toggle'); await p.waitForTimeout(800);
    rects.pinyinToggle = await rect(p, '#pinyin-input-toggle');   // where the chip is once the mode is on
    await p.click('#pinyin-input'); await p.keyboard.type('wo xihuan zhongwen'); await p.waitForTimeout(1500);
  }, true);
  await panel('settings', async p => {
    await p.click('#settings-open'); await p.waitForTimeout(600);
    rects.voice = await rect(p, '#voice-select');
  }, true);
  // a picture with Chinese text, read by the reader page
  const m = await ctx.newPage(); await m.setViewportSize({ width: 1100, height: 600 }); await m.setContent(MENU); await m.waitForTimeout(500);
  await m.screenshot({ path: OUT + '/menu.png' }); await m.close();
  const rd = await ctx.newPage(); await rd.setViewportSize({ width: 1544, height: 560 });
  await rd.goto('chrome-extension://' + id + '/reader.html'); await rd.waitForTimeout(800);
  await rd.setInputFiles('#file', OUT + '/menu.png');
  for (let i = 0; i < 60; i++) { const n = await rd.evaluate(() => document.getElementById('raw').value.length); if (n > 20) break; await sleep(500); }
  await rd.waitForTimeout(1500);
  rects.readerOpen = await rect(rd, '#open');
  await rd.screenshot({ path: OUT + '/reader.png' });
  fs.writeFileSync(OUT + '/rects.json', JSON.stringify(rects, null, 1));
  console.log('parts:', fs.readdirSync(OUT).join(', '));
  await ctx.close();
})().catch(e => { console.error(e); process.exit(1); });
