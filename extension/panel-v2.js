(() => {
  if (window.top !== window || document.getElementById('ctp-v2-root')) return;
  const CHINESE=/[\u3400-\u9fff\uf900-\ufaff]/u;
  const root=document.createElement('div');root.id='ctp-v2-root';
  const style=document.createElement('style');style.textContent=`#ctp-v2-root{all:initial;position:fixed;z-index:2147483640;right:18px;top:18px;font-family:Inter,system-ui,sans-serif;color:#172033}#ctp-v2-root *{box-sizing:border-box}.ctp2-panel{width:352px;border:1px solid #dce4f0;border-radius:17px;background:#fff;box-shadow:0 20px 52px rgba(31,54,104,.22);overflow:hidden}.ctp2-head{height:45px;display:flex;align-items:center;gap:8px;padding:0 10px;cursor:grab;border-bottom:1px solid #dce4f0;font-size:12px;font-weight:750}.ctp2-mark{width:23px;height:23px;display:grid;place-items:center;border-radius:7px;background:#2458d6;color:#fff}.ctp2-close{margin-left:auto;border:0;background:transparent;color:#68758a;font-size:19px}.ctp2-body{padding:13px}.ctp2-textarea{width:100%;height:76px;resize:vertical;border:0;border-bottom:2px solid #2458d6;outline:0;font:18px/1.5 "PingFang SC",sans-serif}.ctp2-row{padding:10px 0;border-bottom:1px solid #dce4f0}.ctp2-label{display:flex;justify-content:space-between;color:#68758a;font-size:10px;font-weight:750;text-transform:uppercase;letter-spacing:.06em}.ctp2-eye{border:1px solid #9eabc2;border-radius:7px;background:#e8efff;color:#2458d6}.ctp2-result{padding-top:6px;line-height:1.45}.ctp2-pinyin{color:#2458d6;font-size:18px;font-weight:650}.ctp2-actions{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;padding-top:11px}.ctp2-actions button{min-height:35px;border:1px solid #dce4f0;border-radius:8px;background:#fff;color:#53627a;font-size:11px}.ctp2-actions button:hover{background:#e8efff;color:#2458d6}.ctp2-hidden{display:none!important}.ctp2-select{position:fixed;z-index:2147483641;width:29px;height:29px;border:1px solid #8eb0ff;border-radius:8px;background:#2458d6;color:#fff;box-shadow:0 4px 13px rgba(36,88,214,.3);font:750 15px "PingFang SC",sans-serif}.ctp2-toast{min-height:16px;padding-top:6px;color:#157a51;font-size:11px}`;root.append(style);
  const panel=document.createElement('section');panel.className='ctp2-panel ctp2-hidden';panel.innerHTML=`<div class="ctp2-head"><span class="ctp2-mark">拼</span><span>Chinese to Pinyin</span><button class="ctp2-close" aria-label="Close">×</button></div><div class="ctp2-body"><textarea class="ctp2-textarea" aria-label="Chinese text"></textarea><div class="ctp2-row"><div class="ctp2-label">Pinyin <button class="ctp2-eye" data-eye="py">◉</button></div><div class="ctp2-result ctp2-pinyin"></div></div><div class="ctp2-row"><div class="ctp2-label">English translation <button class="ctp2-eye" data-eye="en">◉</button></div><div class="ctp2-result ctp2-translation"></div></div><div class="ctp2-actions"><button data-action="copy">Copy</button><button data-action="listen">🔊 Listen</button><button data-action="save"><span class="ctp2-star">☆</span> Save</button><button data-action="dictionary">Saved words ↗</button></div><div class="ctp2-toast"></div></div>`;root.append(panel);
  const selectionButton=document.createElement('button');selectionButton.className='ctp2-select ctp2-hidden';selectionButton.textContent='拼';selectionButton.setAttribute('aria-label','Open Chinese to Pinyin');root.append(selectionButton);
  const textarea=panel.querySelector('textarea'),pyEl=panel.querySelector('.ctp2-pinyin'),enEl=panel.querySelector('.ctp2-translation'),toast=panel.querySelector('.ctp2-toast');let selected='',format='symbol',selectionEnabled=true,translateToken=0,user=null;
  const metric=(event,props={})=>{try{chrome.runtime.sendMessage({type:'AMP_TRACK',event,props:{...props,surface:'page_panel'}},()=>void chrome.runtime.lastError);}catch{}};
  function py(text){return PinyinPro.pinyin(text,{toneType:format==='num'?'num':format==='none'?'none':'symbol',separator:format==='symbol-space'?'  ':' '});}
  async function render(){const text=textarea.value;pyEl.textContent=text?py(text):'';const token=++translateToken;enEl.textContent=text?'Translating…':'';if(!text)return;const result=await CTPTranslator.translate(text,p=>{if(token===translateToken)enEl.textContent=`Downloading ${p}%…`;});if(token!==translateToken)return;enEl.dataset.method=result.method;enEl.textContent=result.text?result.text+(result.method==='dictionary'?' (dictionary meaning)':''):'Translation unavailable on this browser.';metric('panel_translation_result',{method:result.method,length:text.length});}
  function open(text){panel.classList.remove('ctp2-hidden');selectionButton.classList.add('ctp2-hidden');if(text){textarea.value=text.slice(0,2000);render();}metric('page_panel_opened',{from_selection:!!text,length:text?.length||0});}
  function selectedTextWithoutRuby(){const sel=getSelection();if(!sel||!sel.rangeCount)return '';try{const fragment=sel.getRangeAt(0).cloneContents();fragment.querySelectorAll?.('rt').forEach(node=>node.remove());return (fragment.textContent||'').trim();}catch{return sel.toString().trim();}}
  function close(){panel.classList.add('ctp2-hidden');selectionButton.classList.add('ctp2-hidden');metric('page_panel_closed');}
  async function getUser(){
    const data=await chrome.storage.local.get('ctpLocalUser');
    const stored=data.ctpLocalUser||null;
    // Pick up a Google identity set by the website's OAuth flow (separate storage context).
    // Read via chrome.cookies (not a credentialed fetch): the cookie is SameSite=Lax, which
    // browsers withhold from cross-site fetch/XHR entirely — and it's set on "localhost",
    // which the browser treats as a different host from "127.0.0.1" regardless.
    // Re-check every time instead of only ever "upgrading" a cached id: otherwise signing
    // out on the website would never be reflected here.
    let cookie=null;
    try{cookie=await chrome.cookies.get({url:'http://localhost:8787',name:'ctp_user'});}catch{}
    if(cookie?.value&&cookie.value.startsWith('google_'))user=cookie.value;
    else if(stored&&!stored.startsWith('google_'))user=stored;
    else user='guest_'+crypto.randomUUID().replace(/-/g,'');
    if(user!==stored)await chrome.storage.local.set({ctpLocalUser:user});
    return user;
  }
  async function save(){
    if(!textarea.value.trim())return;
    await getUser();
    const meaning=enEl.dataset.method==='unavailable'?'':enEl.textContent.replace(/ \(dictionary meaning\)$/,'');
    let response;
    try{response=await fetch('http://localhost:8787/api/vocabulary',{method:'POST',headers:{'content-type':'application/json','x-ctp-user':user},body:JSON.stringify({text:textarea.value.trim(),pinyin:py(textarea.value),meaning,source:location.hostname}),signal:AbortSignal.timeout(8000)});}
    catch{toast.textContent='Start the local app to save vocabulary.';metric('vocabulary_save_failed',{source:'page_panel',reason:'offline'});return;}
    if(response.status===401){
      // No standing "signed in" indicator in this UI — identity only matters at the moment
      // of saving, so react here: send the user to sign in and let them press Save again.
      toast.textContent='Opening Google sign-in…';
      window.open('http://localhost:8787/api/oauth/login','_blank','noopener');
      metric('login_clicked',{state:'oauth',surface:'page_panel',trigger:'save_401'});
      return;
    }
    try{
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||`HTTP ${response.status}`);
      toast.textContent=`✓ Saved (${result.used} / 500)`;
      const star=panel.querySelector('.ctp2-star');star.textContent='★';star.style.color='#2458d6';
      metric('vocabulary_saved',{source:'page_panel',used:result.used,has_translation:!!meaning});
    }catch(e){toast.textContent=e.message;metric('vocabulary_save_failed',{source:'page_panel',reason:e.message});}
  }
  async function speak(){const text=textarea.value.trim();if(!text)return;try{const resp=await fetch('http://localhost:8787/api/tts',{method:'POST',headers:{'content-type':'application/json','x-ctp-user':user||'guest'},body:JSON.stringify({text,voice:'female',rate:1}),signal:AbortSignal.timeout(25_000)});if(!resp.ok)throw new Error('HTTP '+resp.status);const blob=await resp.blob();const url=URL.createObjectURL(blob);const audio=new Audio(url);audio.onended=()=>URL.revokeObjectURL(url);audio.play();const provider=resp.headers.get('x-tts-provider')||'api';metric('tts_played',{provider,source:'page_panel'});}catch{if('speechSynthesis'in self){const u=new SpeechSynthesisUtterance(text);u.lang='zh-CN';speechSynthesis.speak(u);metric('tts_played',{provider:'browser_fallback',source:'page_panel'});}}}
  panel.querySelector('.ctp2-close').onclick=close;textarea.oninput=render;selectionButton.onclick=()=>open(selected);
  panel.querySelector('[data-action="copy"]').onclick=()=>navigator.clipboard.writeText(textarea.value+'\n'+pyEl.textContent);panel.querySelector('[data-action="listen"]').onclick=speak;panel.querySelector('[data-action="save"]').onclick=save;
  panel.querySelector('[data-action="dictionary"]').onclick=async()=>{await getUser();const u=new URL('http://localhost:8787/');u.searchParams.set('tab','dictionary');u.searchParams.set('text',textarea.value);u.searchParams.set('user',user);u.searchParams.set('source','page_panel');window.open(u.toString(),'_blank','noopener');metric('website_opened_from_extension',{button:'panel_dictionary'});};
  panel.querySelectorAll('[data-eye]').forEach(button=>button.onclick=()=>{const target=button.dataset.eye==='py'?pyEl:enEl;const hidden=target.classList.toggle('ctp2-hidden');button.textContent=hidden?'◌':'◉';metric('panel_field_toggled',{field:button.dataset.eye,on:!hidden});});
  const head=panel.querySelector('.ctp2-head');let drag=null;head.onpointerdown=e=>{if(e.target.closest('button'))return;const box=root.getBoundingClientRect();drag={x:e.clientX-box.left,y:e.clientY-box.top};head.setPointerCapture(e.pointerId);};head.onpointermove=e=>{if(!drag)return;root.style.right='auto';root.style.bottom='auto';root.style.left=Math.max(0,Math.min(innerWidth-panel.offsetWidth,e.clientX-drag.x))+'px';root.style.top=Math.max(0,Math.min(innerHeight-panel.offsetHeight,e.clientY-drag.y))+'px';};head.onpointerup=async()=>{if(!drag)return;drag=null;await chrome.storage.local.set({ctpPanelPos:{left:root.style.left,top:root.style.top}});};
  document.addEventListener('mouseup',e=>{if(!selectionEnabled||root.contains(e.target))return;setTimeout(()=>{const sel=getSelection();selected=selectedTextWithoutRuby();if(!selected||!CHINESE.test(selected)){selectionButton.classList.add('ctp2-hidden');return;}const rect=sel.getRangeAt(0).getBoundingClientRect();selectionButton.style.left=Math.min(innerWidth-35,Math.max(4,rect.right+5))+'px';selectionButton.style.top=Math.min(innerHeight-35,Math.max(4,rect.bottom+5))+'px';selectionButton.classList.remove('ctp2-hidden');metric('selection_icon_shown',{length:selected.length});},0);},true);
  document.addEventListener('mousedown',e=>{if(!root.contains(e.target))selectionButton.classList.add('ctp2-hidden');},true);
  document.documentElement.append(root);
  try{chrome.storage.sync.get(['selectionIcon','pinyinFormat'],d=>{selectionEnabled=d.selectionIcon!==false;format=d.pinyinFormat||'symbol';});chrome.storage.local.get(['ctpPanelPos','pendingPanelText'],d=>{if(d.ctpPanelPos){root.style.right='auto';root.style.left=d.ctpPanelPos.left;root.style.top=d.ctpPanelPos.top;}if(d.pendingPanelText){open(d.pendingPanelText);chrome.storage.local.remove('pendingPanelText');}});}catch{}
  try{chrome.storage.onChanged.addListener((changes,area)=>{if(area!=='sync')return;if(changes.selectionIcon)selectionEnabled=changes.selectionIcon.newValue!==false;if(changes.pinyinFormat){format=changes.pinyinFormat.newValue||'symbol';render();}});}catch{}
  chrome.runtime.onMessage.addListener((msg,_sender,respond)=>{if(msg.type==='OPEN_PANEL'){open(msg.text||'');respond({ok:true});return true;}if(msg.type==='SET_FORMAT'){format=msg.format;render();}return false;});
})();
