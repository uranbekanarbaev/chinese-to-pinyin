(() => {
  const $ = id => document.getElementById(id);
  // Must match the backend's OAuth redirect host exactly ("localhost", not "127.0.0.1" —
  // browsers treat them as different hosts, so the sign-in cookie only exists on whichever
  // one the OAuth callback actually ran on; the Google Cloud client is registered for localhost).
  const API = 'http://localhost:8787/api';
  let format='symbol', user=null, tab=null, domain='', siteSettings={}, translateDefault=true, job=0, timer=null;
  const source=$('source'), status=$('status');
  function metric(name,properties={}) { try { track(name,{...properties,version:'2.0.0',surface:'popup'}); } catch {} }
  function setStatus(text,error=false) {status.textContent=text;status.style.color=error?'#b74141':'#157a51';}
  async function id() {
    const data=await chrome.storage.local.get('ctpLocalUser');
    const stored=data.ctpLocalUser || null;
    // The extension has its own storage, separate from the website's localStorage, so a
    // Google sign-in (or sign-out) done on the website is invisible here unless we check the
    // shared identity cookie the backend sets/clears on /oauth/callback and /oauth/logout.
    // Read it with chrome.cookies (needs the "cookies" permission) rather than a credentialed
    // fetch: the cookie is SameSite=Lax, which browsers withhold from cross-site fetch/XHR
    // (only top-level navigations carry it) — chrome.cookies bypasses that entirely.
    // Re-check every time rather than only "upgrading" a cached guest id once: otherwise
    // signing out on the website would never be reflected here, and a stale google_ id
    // would keep passing the backend's save check forever.
    let cookie=null;
    try { cookie=await chrome.cookies.get({ url:'http://localhost:8787', name:'ctp_user' }); } catch {}
    if (cookie?.value && cookie.value.startsWith('google_')) user=cookie.value;
    else if (stored && !stored.startsWith('google_')) user=stored;
    else user='guest_'+crypto.randomUUID().replace(/-/g,'');
    if (user!==stored) await chrome.storage.local.set({ctpLocalUser:user});
  }
  async function api(path, method='GET', body) {
    let response;
    try { response=await fetch(API+path,{method,headers:{'content-type':'application/json','x-ctp-user':user},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)}); }
    catch { const offline=new Error('Cannot reach the local backend'); offline.offline=true; throw offline; }
    if(!response.ok){const detail=await response.json().catch(()=>({}));const err=new Error(detail.error || `Local API: ${response.status}`);err.status=response.status;throw err;}return response;
  }
  function pinyin(text) { return PinyinPro.pinyin(text,{toneType:format==='num'?'num':format==='none'?'none':'symbol',separator:format==='symbol-space'?'  ':' '}); }
  async function renderTranslation(text,token) {
    if(!text || $('translation-eye').getAttribute('aria-pressed')!=='true') return;
    $('translation').textContent='Translating…';
    metric('translation_requested',{length:text.length});
    const result=await CTPTranslator.translate(text,pct=>{if(token===job)$('translation').textContent=`Downloading translation model ${pct}%…`;});
    if(token!==job)return;
    $('translation').dataset.method=result.method;$('translation').textContent=result.text ? result.text+(result.method==='dictionary'?' (dictionary meaning)':''):'Sentence translation is not available on this browser.';
    metric('translation_result',{method:result.method,length:text.length});
  }
  function render() {
    const text=source.value; $('pinyin').textContent=text?pinyin(text):''; clearTimeout(timer); const token=++job;
    $('translation').textContent=''; if(text.trim()) timer=setTimeout(()=>renderTranslation(text.trim(),token),450);
  }
  function toggle(button,target) {const on=button.getAttribute('aria-pressed')!=='true';button.setAttribute('aria-pressed',String(on));button.classList.toggle('on',on);button.textContent=on?'◉':'◌';target.classList.toggle('hidden',!on);return on;}
  function setSwitch(el,on){el.classList.toggle('on',on);el.setAttribute('aria-pressed',String(on));}
  async function send(message,timeout=2500) {
    if(!tab?.id)return null;
    return new Promise(resolve=>{
      let settled=false;
      const t=setTimeout(()=>{if(!settled){settled=true;resolve(null);}},timeout);
      // Target frameId 0 (the top frame) explicitly: pages with iframes (ads, embeds) also run
      // content.js in each frame, and an untargeted sendMessage can race against an iframe's
      // reply — e.g. GET_STATE coming back from an unrelated empty iframe instead of the page.
      try {chrome.tabs.sendMessage(tab.id,message,{frameId:0},response=>{void chrome.runtime.lastError;if(!settled){settled=true;clearTimeout(t);resolve(response||null);}});}catch{if(!settled){settled=true;clearTimeout(t);resolve(null);}}
    });
  }
  async function recoverScript() {
    if(!tab?.id || !/^https?:/.test(tab.url||''))return false;
    const ping=await send({type:'PING'},1000); if(ping?.alive)return true;
    try {await chrome.scripting.executeScript({target:{tabId:tab.id},files:['lib/pinyin-pro.js','lib/dict.js','lib/segment.js','lib/translator-v2.js','content.js','panel-v2.js']});
      metric('content_script_recovered',{domain});return !!(await send({type:'PING'},1800))?.alive;
    }catch(e){metric('content_script_recovery_failed',{reason:e.message?.slice(0,80)});return false;}
  }
  async function loadTab() {
    const tabs=await chrome.tabs.query({active:true,currentWindow:true});tab=tabs[0]||null;
    if(!tab || !/^https?:/.test(tab.url||'')) {setStatus('This page cannot be annotated. Paste Chinese text above.',true);return;}
    domain=new URL(tab.url).hostname; const all=await chrome.storage.sync.get(['pinyinFormat','autoSites','autoVideo','selectionIcon','translateDefault']);
    format=all.pinyinFormat||'symbol';siteSettings=all.autoSites||{};translateDefault=all.translateDefault!==false;
    document.querySelectorAll('[data-format]').forEach(b=>b.classList.toggle('active',b.dataset.format===format));
    setSwitch($('auto-page'),!!siteSettings[domain]);setSwitch($('auto-video'),!!all.autoVideo);setSwitch($('selection-icon'),all.selectionIcon!==false);setSwitch($('translation-default'),translateDefault);
    if(!translateDefault)toggle($('translation-eye'),$('translation'));
    await recoverScript();
  }
  async function play(text) {
    if(!text)return; metric('tts_requested',{length:text.length});
    try {const response=await api('/tts','POST',{text});const blob=await response.blob();const url=URL.createObjectURL(blob);const audio=new Audio(url);audio.onended=()=>URL.revokeObjectURL(url);await audio.play();metric('tts_played',{provider:'local_backend'});}
    catch {if('speechSynthesis' in self){const utterance=new SpeechSynthesisUtterance(text);utterance.lang='zh-CN';speechSynthesis.speak(utterance);metric('tts_played',{provider:'browser_fallback'});}else setStatus('Audio unavailable on this device.',true);}
  }
  source.oninput=()=>{render();metric('text_input_changed',{length:source.value.length});};
  $('clear').onclick=()=>{source.value='';render();source.focus();metric('converter_cleared');};
  $('close').onclick=()=>window.close();
  $('settings-open').onclick=()=>{$('settings').classList.remove('hidden');metric('popup_settings_opened');};$('settings-close').onclick=()=>$('settings').classList.add('hidden');
  $('pinyin-eye').onclick=()=>{toggle($('pinyin-eye'),$('pinyin'));metric('field_toggled',{field:'pinyin'});};
  $('translation-eye').onclick=()=>{const on=toggle($('translation-eye'),$('translation'));if(on)render();metric('field_toggled',{field:'translation',on});};
  document.querySelectorAll('[data-format]').forEach(b=>b.onclick=async()=>{format=b.dataset.format;document.querySelectorAll('[data-format]').forEach(x=>x.classList.toggle('active',x===b));await chrome.storage.sync.set({pinyinFormat:format});await send({type:'SET_FORMAT',format});render();metric('pinyin_format_changed',{format});});
  $('translation-default').onclick=async()=>{translateDefault=!translateDefault;setSwitch($('translation-default'),translateDefault);await chrome.storage.sync.set({translateDefault});metric('translation_default_changed',{on:translateDefault});};
  $('selection-icon').onclick=async()=>{const on=!$('selection-icon').classList.contains('on');setSwitch($('selection-icon'),on);await chrome.storage.sync.set({selectionIcon:on});metric('selection_icon_changed',{on});};
  $('copy-pinyin').onclick=async()=>{await navigator.clipboard.writeText($('pinyin').textContent);setStatus('Copied pinyin');metric('copy_clicked',{type:'pinyin'});};
  $('copy-both').onclick=async()=>{await navigator.clipboard.writeText(source.value+'\n'+$('pinyin').textContent);setStatus('Copied Chinese + pinyin');metric('copy_clicked',{type:'both'});};
  $('listen').onclick=()=>play(source.value.trim());
  $('save').onclick=async()=>{
    const text=source.value.trim();if(!text)return;
    try{
      const meaning=$('translation').dataset.method==='unavailable'?'':$('translation').textContent.replace(/ \(dictionary meaning\)$/,'');
      const response=await api('/vocabulary','POST',{text,pinyin:pinyin(text),meaning,source:'extension_popup'});
      const result=await response.json();
      setStatus(`✓ Saved (${result.used} / 500)`);
      $('save').classList.add('saved');$('save').firstChild.textContent='★';
      metric('vocabulary_saved',{length:text.length,used:result.used,has_translation:!!meaning});
    }catch(e){
      if(e.status===401){
        // Not signed in — the popup shows no standing "signed in" state (identity only
        // ever matters at the moment of saving), so react to it here: send the user to
        // sign in and let them press Save again once they're back.
        setStatus('Opening Google sign-in…');
        chrome.tabs.create({url:'http://localhost:8787/api/oauth/login'});
        metric('login_clicked',{state:'oauth',surface:'popup',trigger:'save_401'});
      } else {
        setStatus(e.message+(e.offline?' — start the local backend.':''),true);
      }
      metric('vocabulary_save_failed',{reason:e.message});
    }
  };
  $('dictionary').onclick=()=>{const u=new URL('http://localhost:8787/');u.searchParams.set('tab','dictionary');u.searchParams.set('text',source.value);u.searchParams.set('user',user);u.searchParams.set('source','popup_dictionary');chrome.tabs.create({url:u.toString()});metric('website_opened_from_extension',{button:'my_dictionary',length:source.value.length});};
  $('annotate').onclick=async()=>{if(!(await recoverScript())){setStatus('Cannot access this page. Refresh it and retry.',true);metric('annotation_failed',{reason:'injection'});return;}const state=await send({type:'GET_STATE'});if(state?.annotated){await send({type:'REMOVE_ANNOTATIONS'});$('annotate').textContent='Annotate page';metric('annotation_toggled',{state:'off',domain});return;}const result=await send({type:'ANNOTATE_PAGE',format});if(result?.ok){$('annotate').textContent='Remove pinyin';setStatus(result.count?`Annotated ${result.count} characters`:'No Chinese text found on this page.');metric('annotation_received',{count:result.count||0,domain});}else{setStatus('Annotation did not respond. Refresh this page.',true);metric('annotation_failed',{reason:'no_response',domain});}};
  $('auto-page').onclick=async()=>{if(!domain)return;const on=!siteSettings[domain];siteSettings[domain]=on;setSwitch($('auto-page'),on);await chrome.storage.sync.set({autoSites:siteSettings});if(await recoverScript()){if(on)await send({type:'ANNOTATE_PAGE',format});else await send({type:'REMOVE_ANNOTATIONS'});}metric('auto_annotation_site_toggled',{domain,on});};
  const videoToggle=async()=>{const on=!$('subtitles').classList.contains('on');$('subtitles').classList.toggle('on',on);$('subtitles').setAttribute('aria-pressed',String(on));setSwitch($('auto-video'),on);await chrome.storage.sync.set({autoVideo:on});if(await recoverScript())await send({type:on?'ANNOTATE_VIDEO_SUBTITLES':'REMOVE_VIDEO_ANNOTATIONS',format});metric('video_subtitles_toggled',{on,domain});};
  $('subtitles').onclick=videoToggle;$('auto-video').onclick=videoToggle;
  id().then(async()=>{await loadTab();const pending=await chrome.storage.local.get('pendingText');if(pending.pendingText){source.value=pending.pendingText;await chrome.storage.local.remove('pendingText');}render();metric('popup_opened',{domain});}).catch(e=>setStatus(e.message,true));
})();
