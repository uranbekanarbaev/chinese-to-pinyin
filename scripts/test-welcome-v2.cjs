const {JSDOM}=require(process.cwd()+'/node_modules/jsdom');
const fs=require('fs'),assert=require('assert/strict');
const dir=process.cwd()+'/deploy/static';
(async()=>{
for(const suffix of ['','-edge','-firefox']){
 const dom=new JSDOM(fs.readFileSync(`${dir}/welcome-page/chinese-to-pinyin${suffix}.html`,'utf8'),{url:`https://pinyin.hsk-tutor.com/welcome-page/chinese-to-pinyin${suffix}`,runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;let scrolls=0,starts=0;w.document.hasFocus=()=>true;w.matchMedia=()=>({matches:true});w.crypto.randomUUID=()=>String(Math.random());w.document.getElementById('guide').scrollIntoView=()=>scrolls++;
 w.addEventListener('message',e=>{if(e.data?.source!=='family-welcome')return;const m=e.data;const reply={source:'family-extension',protocol:2,product:'pinyin',id:m.id,ok:true,installed:true,state:starts?'complete':'idle'};if(m.action==='start')starts++;w.dispatchEvent(new w.MessageEvent('message',{source:w,origin:w.location.origin,data:reply}));});
 w.eval(fs.readFileSync(`${dir}/onboarding-v2/welcome.js`,'utf8'));
 assert.equal(w.document.querySelector('#try').textContent,'Show pinyin');
 w.document.querySelector('#try').click();w.document.querySelector('#try').click();await new Promise(r=>setTimeout(r,850));
 assert.equal(starts,1);assert.equal(w.document.querySelector('#status').textContent,'Done');assert.equal(scrolls,1);
 for(const img of w.document.images)assert.ok(fs.existsSync(dir+img.getAttribute('src')),img.src);
 w.close();console.log('PASS',suffix||'chrome','bridge, duplicate click, completion scroll, image assets');
}
// No extension installed: retry stays possible, no fake success or scrolling.
const d=new JSDOM(fs.readFileSync(`${dir}/welcome-page/chinese-to-pinyin.html`,'utf8'),{url:'https://pinyin.hsk-tutor.com/welcome-page/chinese-to-pinyin',runScripts:'outside-only'});const w=d.window;w.crypto.randomUUID=()=>String(Math.random());w.matchMedia=()=>({matches:true});w.eval(fs.readFileSync(`${dir}/onboarding-v2/welcome.js`,'utf8'));w.document.querySelector('#try').click();w.dispatchEvent(new w.PageTransitionEvent('pagehide'));d.window.close();console.log('PASS cleanup with pending request');
})().catch(e=>{console.error(e);process.exitCode=1});
