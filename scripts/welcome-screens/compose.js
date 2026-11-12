// Puts the real screens into the window of a browser: the page, the side panel of the extension, a red ring where to click.
const { chromium } = require('playwright-core');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
// node compose.js [code …]: English goes to img/step-N.jpg, every other language to img/<code>/step-N.jpg (what capture.js left in .parts/<code>/)
const P = __dirname + '/.parts', OUT = ROOT + '/deploy/static/welcome/img';
const ALL = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/i18n/langs.json'), 'utf8')).map(l => l.code);
const codes = process.argv.slice(2).length ? process.argv.slice(2) : ALL.filter(c => fs.existsSync(`${P}/${c}/rects.json`));
fs.mkdirSync(OUT, { recursive: true });
const data = f => 'data:image/' + (f.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + fs.readFileSync(f).toString('base64');
const ICON = data(ROOT + '/extension/icons/icon_128.png');
const svg = (d, s = 20, c = '#5f6368') => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="${c}"><path d="${d}"/></svg>`;
const I = { back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z', fwd: 'M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8-8-8z', reload: 'M17.65 6.35A7.96 7.96 0 0012 4a8 8 0 108 8h-2a6 6 0 11-1.76-4.24L13 11h7V4l-2.35 2.35z',
  star: 'M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z',
  puzzle: 'M20.5 11H19V7a2 2 0 00-2-2h-4V3.5a2.5 2.5 0 00-5 0V5H4a2 2 0 00-2 2v3.8h1.5a2.7 2.7 0 010 5.4H2V20a2 2 0 002 2h3.8v-1.5a2.7 2.7 0 015.4 0V22H17a2 2 0 002-2v-4h1.5a2.5 2.5 0 000-5z',
  panel: 'M3 5v14a2 2 0 002 2h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2zm12 0v14H5V5h10zm4 14h-2V5h2v14z', dots: 'M12 8a2 2 0 100-4 2 2 0 000 4zm0 2a2 2 0 100 4 2 2 0 000-4zm0 6a2 2 0 100 4 2 2 0 000-4z', lock: 'M18 8h-1V6a5 5 0 00-10 0v2H6a2 2 0 00-2 2v10a2 2 0 002 2h12a2 2 0 002-2V10a2 2 0 00-2-2zm-6 9a2 2 0 110-4 2 2 0 010 4zM9 8V6a3 3 0 016 0v2H9z' };
const M = 28, WW = 1544, TAB = 40, BAR = 48, PANEL_W = 400;

function html({ tab, favicon, url, page, panel, height = 884, ring, cursor, sideActive }) {
  const content = height - TAB - BAR;
  const pageW = panel ? WW - PANEL_W : WW;
  return `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;width:${WW + 2 * M}px;height:${height + 2 * M}px;background:linear-gradient(145deg,#dde8fb,#f3f6fc 60%,#e6f1fb);font:13px/1 -apple-system,"Segoe UI",Inter,sans-serif;color:#202124;position:relative;overflow:hidden}
.win{position:absolute;left:${M}px;top:${M}px;width:${WW}px;height:${height}px;border-radius:12px;overflow:hidden;background:#fff;border:1px solid #c4cad4;box-shadow:0 26px 70px rgba(30,50,90,.28),0 2px 6px rgba(30,50,90,.12)}
.tabs{height:${TAB}px;background:#dee1e6;position:relative}.lights{position:absolute;left:16px;top:14px;display:flex;gap:8px}.lights i{width:12px;height:12px;border-radius:50%;display:block}
.tab{position:absolute;left:86px;bottom:0;width:250px;height:32px;background:#fff;border-radius:9px 9px 0 0;display:flex;align-items:center;gap:8px;padding:0 10px;font-size:12.5px}
.tab:before,.tab:after{content:"";position:absolute;bottom:0;width:10px;height:10px}.tab:before{left:-10px;background:radial-gradient(circle at 0 0,transparent 10px,#fff 10.5px)}.tab:after{right:-10px;background:radial-gradient(circle at 100% 0,transparent 10px,#fff 10.5px)}
.tab img,.tab .fav{width:16px;height:16px;border-radius:50%;flex:none}.tab .fav{background:#b3261e;color:#fff;display:grid;place-items:center;font-size:10px}.tab b{font-weight:400;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.tab span{font-size:16px;color:#5f6368}
.plus{position:absolute;left:346px;top:9px;font-size:20px;color:#5f6368}
.bar{height:${BAR}px;background:#fff;display:flex;align-items:center;gap:6px;padding:0 12px;border-bottom:1px solid #e3e6ea}
.bar .ic{width:32px;height:32px;display:grid;place-items:center;border-radius:50%}
.omni{flex:1;height:34px;border-radius:17px;background:#eef1f6;display:flex;align-items:center;gap:10px;padding:0 14px;font-size:14px;color:#3c4043;margin:0 6px}.omni .url{flex:1}.omni .url em{color:#80868b;font-style:normal}
.ext{width:32px;height:32px;border-radius:50%;display:grid;place-items:center}.ext img{width:24px;height:24px;border-radius:50%}
.sp{width:32px;height:32px;border-radius:8px;display:grid;place-items:center}.sp.on{background:#d3e3fd}
.avatar{width:28px;height:28px;border-radius:50%;background:#8ab4f8;margin:0 4px;display:grid;place-items:center;color:#fff;font-size:15px}
.body{position:relative;display:flex;height:${content}px}.page{width:${pageW}px;height:${content}px;overflow:hidden;position:relative}.page img{display:block;width:${pageW}px;height:auto}
.side{width:${PANEL_W}px;height:${content}px;border-left:1px solid #dadce0;background:#fff;position:relative;overflow:hidden}.side .head{height:40px;display:flex;align-items:center;gap:8px;padding:0 12px;border-bottom:1px solid #e3e6ea;font-size:14px;font-weight:500}
.side .head img{width:18px;height:18px;border-radius:50%}.side .head .x{margin-left:auto;font-size:20px;color:#5f6368;font-weight:400}.side .shot{display:block;width:${PANEL_W}px;height:auto}
.ring{position:absolute;pointer-events:none;border-radius:50%;border:4px solid #e0281f;box-shadow:0 0 0 5px rgba(224,40,31,.22),0 0 18px rgba(224,40,31,.45)}
.ring.box{border-radius:14px}
.cursor{position:absolute;filter:drop-shadow(0 3px 4px rgba(0,0,0,.35))}
</style><body><div class="win">
<div class="tabs"><div class="lights"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div>
 <div class="tab">${favicon === 'ext' ? `<img src="${ICON}">` : '<div class="fav">新</div>'}<b>${tab}</b><span>×</span></div><div class="plus">+</div></div>
<div class="bar"><div class="ic">${svg(I.back)}</div><div class="ic">${svg(I.fwd, 20, '#bdc1c6')}</div><div class="ic">${svg(I.reload)}</div>
 <div class="omni">${svg(I.lock, 14, '#5f6368')}<div class="url">${url}</div>${svg(I.star, 18, '#5f6368')}</div>
 <div class="ext" id="ext"><img src="${ICON}"></div><div class="ic">${svg(I.puzzle, 20)}</div><div class="sp${sideActive ? ' on' : ''}">${svg(I.panel, 20, sideActive ? '#0b57d0' : '#5f6368')}</div><div class="avatar">●</div><div class="ic">${svg(I.dots)}</div></div>
<div class="body"><div class="page"><img src="${page}"></div>${panel ? `<div class="side"><div class="head"><img src="${ICON}"><span>Chinese to Pinyin</span><span class="x">×</span></div><img class="shot" src="${panel}"></div>` : ''}</div></div>
<script>
const win=document.querySelector('.win').getBoundingClientRect();
const place=(el,x,y,w,h)=>{el.style.left=(x-w/2)+'px';el.style.top=(y-h/2)+'px';el.style.width=w+'px';el.style.height=h+'px';document.body.appendChild(el)};
const ring=${JSON.stringify(ring || null)};
if(ring){const r=document.createElement('div');r.className='ring'+(ring.box?' box':'');
 if(ring.ext){const b=document.getElementById('ext').getBoundingClientRect();place(r,b.left+b.width/2,b.top+b.height/2,50,50);ring.cx=b.left+b.width/2;ring.cy=b.top+b.height/2}
 else{const ox=win.left+${WW - PANEL_W}, oy=win.top+${TAB + BAR + 40};place(r,ox+ring.x+ring.w/2,oy+ring.y+ring.h/2,ring.w+16,ring.h+16);ring.cx=ox+ring.x+ring.w/2;ring.cy=oy+ring.y+ring.h/2}
 if(${cursor ? 'true' : 'false'}){const c=document.createElement('div');c.className='cursor';c.style.left=(ring.cx+8)+'px';c.style.top=(ring.cy+8)+'px';c.innerHTML='<svg width="30" height="34" viewBox="0 0 24 28"><path d="M3 1l17 14-8 1.5L16 26l-4 1.5L8 18l-5 5z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';document.body.appendChild(c)}}
</script></body>`;
}
const stepsFor = (D, rects) => [
  { n: 1, tab: '北京的春天 - 新闻网', url: 'example.test<em>/news/beijing-spring</em>', page: P + '/shared/page-plain.png', panel: D + '/panel-empty.png', ring: { ext: true }, cursor: true, sideActive: true },
  { n: 2, tab: '北京的春天 - 新闻网', url: 'example.test<em>/news/beijing-spring</em>', page: P + '/shared/page-plain.png', panel: D + '/panel-text.png', sideActive: true },
  { n: 3, tab: '北京的春天 - 新闻网', url: 'example.test<em>/news/beijing-spring</em>', page: P + '/shared/page-annotated.png', panel: D + '/panel-annotate.png', ring: Object.assign({ box: true }, rects.annotate), cursor: true, sideActive: true },
  { n: 4, tab: 'menu.png - Chinese to Pinyin', favicon: 'ext', url: 'chrome-extension://<em>…/reader.html</em>', page: D + '/reader.png', panel: null, height: 640 },
  { n: 5, tab: '北京的春天 - 新闻网', url: 'example.test<em>/news/beijing-spring</em>', page: P + '/shared/page-plain.png', panel: D + '/panel-pinyin.png', ring: Object.assign({ box: true }, rects.pinyinToggle), cursor: true, sideActive: true },
  { n: 6, tab: '北京的春天 - 新闻网', url: 'example.test<em>/news/beijing-spring</em>', page: P + '/shared/page-plain.png', panel: D + '/panel-settings.png', ring: Object.assign({ box: true }, rects.voice), cursor: true, sideActive: true },
];
(async () => {
  const exe = execSync('find ~/Library/Caches/ms-playwright/chromium-1254 -name "Google Chrome for Testing" -type f | head -1').toString().trim();
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  for (const code of codes) {
    const D = `${P}/${code}`, dir = code === 'en' ? OUT : `${OUT}/${code}`;
    fs.mkdirSync(dir, { recursive: true });
    const rects = JSON.parse(fs.readFileSync(D + '/rects.json', 'utf8'));
    const sizes = [];
    for (const s of stepsFor(D, rects)) {
      const height = s.height || 884;
      const ctx = await browser.newContext({ viewport: { width: WW + 2 * M, height: height + 2 * M }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await page.setContent(html({ ...s, height, page: data(s.page), panel: s.panel && data(s.panel) }));
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${dir}/step-${s.n}.jpg`, type: 'jpeg', quality: 84 });
      await ctx.close();
      sizes.push(Math.round(fs.statSync(`${dir}/step-${s.n}.jpg`).size / 1024));
    }
    console.log(code.padEnd(6), sizes.join(' / ') + ' KB');
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
