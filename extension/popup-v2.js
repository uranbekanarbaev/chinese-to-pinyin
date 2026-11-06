(() => {
  const $ = id => document.getElementById(id);
  const CHINESE_RE = /[㐀-鿿豈-﫿]/u;
  // The published site and its API. The sign-in cookie (ctp_user) is set on this exact origin by the
  // OAuth callback, which is why the popup reads it from here.
  const ORIGIN = 'https://pinyin.hsk-tutor.com';
  const API = ORIGIN + '/api';
  let format='symbol', user=null, tab=null, domain='', autoAnnotate=false, translationDefault=true, renderTimer=null, renderToken=0, composing=false;
  const SIZE_LIMITS={hanzi:[14,40],pinyin:[8,24],english:[10,28],pagePinyin:[8,32],videoPinyin:[10,40]};
  let popupTextSizes={hanzi:22,pinyin:10,english:12},pagePinyinSize=14,videoPinyinSize=18;
  const translationCache=new Map();
  const source=$('source'), status=$('status');
  const popupBootAt=Number(self.__ctpPopupBootAt)||performance.now();
  function metric(name,properties={}) { try { track(name,{...properties,version:'2.0.0',surface:'popup'}); } catch {} }
  function setStatus(text,error=false) {status.textContent=text;status.style.color=error?'#b74141':'#157a51';}
  metric('popup_opened');
  const clampSize=(name,value)=>Math.max(SIZE_LIMITS[name][0],Math.min(SIZE_LIMITS[name][1],Number(value)||SIZE_LIMITS[name][0]));
  function applyPopupTextSizes(){
    for(const [name,value] of Object.entries(popupTextSizes)){
      document.documentElement.style.setProperty(`--ctp-${name}-size`,`${value}px`);
      const output=$(`popup-size-${name}`);if(output)output.textContent=`${value} px`;
    }
    const output=$('page-pinyin-size');if(output)output.textContent=`${pagePinyinSize} px`;
    const videoOutput=$('video-pinyin-size');if(videoOutput)videoOutput.textContent=`${videoPinyinSize} px`;
  }
  async function changePopupTextSize(name,delta){
    popupTextSizes={...popupTextSizes,[name]:clampSize(name,popupTextSizes[name]+delta)};
    applyPopupTextSizes();await chrome.storage.sync.set({popupTextSizes});
    metric('text_size_changed',{target:`popup_${name}`,value:popupTextSizes[name]});
  }
  async function changePagePinyinSize(delta){
    pagePinyinSize=clampSize('pagePinyin',pagePinyinSize+delta);applyPopupTextSizes();
    await chrome.storage.sync.set({pagePinyinSize});await send({type:'SET_PAGE_PINYIN_SIZE',size:pagePinyinSize});
    metric('text_size_changed',{target:'annotated_page_pinyin',value:pagePinyinSize,domain});
  }
  async function changeVideoPinyinSize(delta){
    videoPinyinSize=clampSize('videoPinyin',videoPinyinSize+delta);applyPopupTextSizes();
    await chrome.storage.sync.set({videoPinyinSize});await send({type:'SET_VIDEO_PINYIN_SIZE',size:videoPinyinSize});
    metric('text_size_changed',{target:'video_subtitle_pinyin',value:videoPinyinSize,domain});
  }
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
    try { cookie=await chrome.cookies.get({ url:ORIGIN, name:'ctp_user' }); } catch {}
    if (cookie?.value && cookie.value.startsWith('google_')) user=cookie.value;
    else if (stored && !stored.startsWith('google_')) user=stored;
    else user='guest_'+crypto.randomUUID().replace(/-/g,'');
    if (user!==stored) await chrome.storage.local.set({ctpLocalUser:user});
  }
  async function api(path, method='GET', body) {
    let response;
    try { response=await fetch(API+path,{method,headers:{'content-type':'application/json','x-ctp-user':user},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)}); }
    catch { const offline=new Error('Cannot reach the Chinese to Pinyin service'); offline.offline=true; throw offline; }
    if(!response.ok){const detail=await response.json().catch(()=>({}));const err=new Error(detail.error || `Service error: ${response.status}`);err.status=response.status;throw err;}return response;
  }

  // ---- interlinear source editor: pinyin + translation rendered inline, above the
  // Chinese text itself, instead of duplicating the text into separate result blocks ----
  // Lossless: the segments always concatenate back to the exact input (the editor is rebuilt
  // from its own text on every render, so dropping or trimming anything would delete what the
  // user typed). A "." only ends a sentence when it isn't glued to a letter/digit (3.5, a.com).
  const SENTENCE_RE=/(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))*(?:[。！？!?]|\.(?![A-Za-z0-9]))+[”’」』）)"']*|(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))+/g;
  const splitSentences=text=>text.match(SENTENCE_RE)||[];
  const translatable=text=>splitSentences(text).map(s=>s.trim()).filter(s=>s&&CHINESE_RE.test(s));
  // Pinyin comes from lib/text-tools.js: read over the whole sentence (so 行 in 银行 is háng) and
  // with digits, Latin words and punctuation left as written — see CTPText.pinyinLine.
  const pinyinOptions=()=>({toneType:format==='num'?'num':format==='none'?'none':'symbol',separator:format==='symbol-space'?'  ':' '});
  const fullPinyin=text=>CTPText.pinyinLine(text,pinyinOptions());
  // rt / .py-only (pinyin) and .gloss-en (translation) are generated annotations, not typed
  // content — excluded here so plain-text extraction and caret math only see what the user typed.
  const isAnnotation = node => !!node.parentElement?.closest('rt,.py-only,.gloss-en');
  function extractPlainText(root) {
    let text='';
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:node=>isAnnotation(node)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
    let node; while((node=walker.nextNode()))text+=node.textContent;
    return text;
  }
  function getCaretOffset(root) {
    const sel=window.getSelection(); if(!sel.rangeCount)return null;
    const range=sel.getRangeAt(0); if(!root.contains(range.startContainer))return null;
    let offset=0;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:node=>isAnnotation(node)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
    let node;
    while((node=walker.nextNode())){
      if(node===range.startContainer){offset+=range.startOffset;return offset;}
      offset+=node.textContent.length;
    }
    return offset;
  }
  function setCaretOffset(root,target) {
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:node=>isAnnotation(node)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
    let node,count=0,last=null;
    while((node=walker.nextNode())){
      last=node; const len=node.textContent.length;
      if(count+len>=target){
        const range=document.createRange();range.setStart(node,Math.max(0,target-count));range.collapse(true);
        const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);return;
      }
      count+=len;
    }
    const sel=window.getSelection();
    if(last){const range=document.createRange();range.setStart(last,last.textContent.length);range.collapse(true);sel.removeAllRanges();sel.addRange(range);}
    else root.focus();
  }
  function buildChunk(sentence,showHanzi,showPinyin,showEnglish) {
    const chunk=document.createElement('span');chunk.className='chunk';
    if(showEnglish&&CHINESE_RE.test(sentence)){
      const en=document.createElement('div');en.className='gloss-en';en.contentEditable='false';
      const cached=translationCache.get(sentence.trim());
      en.textContent=cached?cached:(cached===undefined?'···':'');
      if(!cached)en.classList.add('placeholder');
      chunk.appendChild(en);
    }
    const zh=document.createElement('span');zh.className='gloss-zh';
    if(!showHanzi){
      // Characters stay in the DOM, just hidden: they are the source text that the next
      // render (and copy/save) reads back. Only the pinyin syllables are displayed.
      const hidden=document.createElement('span');hidden.hidden=true;hidden.textContent=sentence;zh.appendChild(hidden);
      if(showPinyin){
        const py=document.createElement('span');py.className='py-only';py.contentEditable='false';py.textContent=fullPinyin(sentence);zh.appendChild(py);
      }
    } else if(showPinyin){
      const readings=CTPText.syllables(sentence,pinyinOptions());
      let at=0;
      for(const ch of sentence){
        if(CHINESE_RE.test(ch)){
          const ruby=document.createElement('ruby');ruby.appendChild(document.createTextNode(ch));
          const rt=document.createElement('rt');rt.contentEditable='false';rt.textContent=readings[at];
          ruby.appendChild(rt);zh.appendChild(ruby);
        } else zh.appendChild(document.createTextNode(ch));
        at++;
      }
    } else {
      zh.appendChild(document.createTextNode(sentence));
    }
    chunk.appendChild(zh);
    return chunk;
  }
  function rebuildEditor(text,showHanzi,showPinyin,showEnglish) {
    source.replaceChildren();
    for(const sentence of splitSentences(text)) source.appendChild(buildChunk(sentence,showHanzi,showPinyin,showEnglish));
  }
  async function scheduleRender() {
    const token=++renderToken;
    const text=extractPlainText(source);
    const showHanzi=$('hanzi-toggle').classList.contains('on');
    const showPinyin=$('pinyin-toggle').classList.contains('on');
    const showEnglish=$('translation-toggle').classList.contains('on');
    // With the characters hidden the field is read-only, so there is no caret to preserve.
    const caret=showHanzi?getCaretOffset(source):null;
    rebuildEditor(text,showHanzi,showPinyin,showEnglish);
    if(caret!==null)setCaretOffset(source,caret);
    if(!showEnglish||!text.trim())return;
    const missing=[...new Set(translatable(text))].filter(s=>!translationCache.has(s));
    if(!missing.length)return;
    const started=performance.now();
    metric('translation_requested',{length:text.length,sentence_count:missing.length});
    let lastProgress=-10;
    const onProgress=progress=>{
      if(!Number.isFinite(progress)||progress-lastProgress<10)return;
      lastProgress=progress;
      metric('translation_download_progress',{progress});
    };
    const results=await Promise.all(missing.map(s=>CTPTranslator.translate(s,onProgress).catch(()=>({text:null,method:'error'}))));
    if(token!==renderToken)return; // a newer keystroke/toggle superseded this pass
    missing.forEach((s,i)=>translationCache.set(s,results[i].text));
    const caret2=showHanzi?getCaretOffset(source):null;
    rebuildEditor(text,showHanzi,showPinyin,showEnglish);
    if(caret2!==null)setCaretOffset(source,caret2);
    const methods=[...new Set(results.map(result=>result.method||'unknown'))];
    const successCount=results.filter(result=>result.text).length;
    metric('translation_result',{length:text.length,sentence_count:missing.length,success_count:successCount,methods,duration_ms:Math.round(performance.now()-started)});
    if(!successCount)metric('translation_failed',{error_type:methods.includes('error')?'error':'unavailable'});
  }
  function queueRender(){clearTimeout(renderTimer);renderTimer=setTimeout(scheduleRender,180);}
  let inputMetricTimer=null;
  function queueInputMetric(){clearTimeout(inputMetricTimer);inputMetricTimer=setTimeout(()=>metric('text_input_changed',{length:extractPlainText(source).length}),900);}
  source.addEventListener('compositionstart',()=>{composing=true;});
  source.addEventListener('compositionend',()=>{composing=false;queueRender();queueInputMetric();});
  // IME composition (typing pinyin romanization to pick a Chinese character) fires its own
  // input events mid-composition — rebuilding the DOM then would break the IME's own overlay,
  // so only queue a render once composition finishes (compositionend, handled above).
  source.addEventListener('input',()=>{if(!composing){queueRender();queueInputMetric();}});
  // Both directions are plain text only. Pasting in takes text/plain (never the source's HTML:
  // its fonts, colours and background) minus invisible/odd-width characters that web pages
  // sprinkle in; copying out sends just the typed characters (see selectedSource).
  const INVISIBLE_RE=/[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
  const cleanPasted=text=>text.replace(/\r\n?/g,'\n').replace(INVISIBLE_RE,'').replace(/[\t\u00A0\u1680\u2000-\u200A\u202F\u205F]/g,' ').replace(/\n+$/,'');
  source.addEventListener('paste',e=>{
    e.preventDefault();
    const text=cleanPasted((e.clipboardData||window.clipboardData).getData('text/plain'));
    const sel=window.getSelection();if(!text||!sel.rangeCount)return;
    const range=sel.getRangeAt(0);range.deleteContents();
    const node=document.createTextNode(text);range.insertNode(node);
    range.setStartAfter(node);range.collapse(true);sel.removeAllRanges();sel.addRange(range);
    queueRender();
  });
  // Left to the browser, Ctrl+C copies the rendered markup: the popup's fonts, colours and
  // background as inline styles, and the pinyin as extra letters between the characters.
  function selectedSource() {
    const sel=window.getSelection();
    if(!sel.rangeCount||sel.isCollapsed||!source.contains(sel.getRangeAt(0).commonAncestorContainer))return null;
    const holder=document.createElement('div');holder.appendChild(sel.getRangeAt(0).cloneContents());
    // With 汉字 hidden the characters are not on screen, so copy what is (pinyin / English).
    return source.contentEditable==='true'?extractPlainText(holder)||sel.toString():sel.toString();
  }
  source.addEventListener('copy',e=>{const text=selectedSource();if(text===null)return;e.preventDefault();e.clipboardData.setData('text/plain',text);});
  source.addEventListener('cut',e=>{
    const text=source.contentEditable==='true'?selectedSource():null;if(text===null)return;
    e.preventDefault();e.clipboardData.setData('text/plain',text);
    window.getSelection().getRangeAt(0).deleteContents();queueRender();
  });
  source.addEventListener('keydown',e=>{
    if(e.key!=='Enter')return;
    e.preventDefault();
    const sel=window.getSelection();if(!sel.rangeCount)return;
    const range=sel.getRangeAt(0);range.deleteContents();
    const node=document.createTextNode('\n');range.insertNode(node);
    range.setStartAfter(node);range.collapse(true);sel.removeAllRanges();sel.addRange(range);
    queueRender();
  });
  const inPinyinInputMode=()=>document.querySelector('main').classList.contains('pinyin-input-mode');
  function activeChineseText(){return inPinyinInputMode()?composedText():extractPlainText(source);}
  function computeParts() {
    const text=activeChineseText();
    const english=inPinyinInputMode()?(translationCache.get(text.trim())||''):translatable(text).map(s=>translationCache.get(s)).filter(Boolean).join(' ');
    return { hanzi:text, pinyin:fullPinyin(text), english };
  }
  // The server enforces the same limits: a saved item is at most 100 characters, and the voice
  // reads a text in portions of 100 characters within a daily allowance (see lib/text-tools.js).
  const SAVE_LIMIT=100;

  function setSwitch(el,on){el.classList.toggle('on',on);el.setAttribute('aria-pressed',String(on));}
  // 汉字 / Pinyin / English are display layers over the same text. At least one must stay on,
  // otherwise the field would go blank and look like the text was lost.
  const layers=()=>[$('hanzi-toggle'),$('pinyin-toggle'),$('translation-toggle')];
  function toggleLayer(button) {
    const on=button.getAttribute('aria-pressed')!=='true';
    if(!on&&!layers().some(b=>b!==button&&b.getAttribute('aria-pressed')==='true')){setStatus('Keep at least one of 汉字 / Pinyin / English on.',true);return null;}
    setSwitch(button,on);return on;
  }
  // The characters are what you type, so with them hidden the field is read-only.
  function applyEditability() {
    const hanziOn=$('hanzi-toggle').getAttribute('aria-pressed')==='true';
    source.contentEditable=String(hanziOn&&!inPinyinInputMode());
    source.dataset.placeholder=hanziOn?'输入中文':'Turn on 汉字 to type';
  }
  async function send(message,timeout=2500,allFrames=false) {
    if(!tab?.id)return null;
    return new Promise(resolve=>{
      let settled=false;
      const t=setTimeout(()=>{if(!settled){settled=true;resolve(null);}},timeout);
      const reply=response=>{void chrome.runtime.lastError;if(!settled){settled=true;clearTimeout(t);resolve(response||null);}};
      // Target frameId 0 (the top frame) explicitly: pages with iframes (ads, embeds) also run
      // content.js in each frame, and an untargeted sendMessage can race against an iframe's
      // reply — e.g. GET_STATE coming back from an unrelated empty iframe instead of the page.
      // Only removing the annotations goes to every frame (allFrames): auto-annotation put pinyin
      // in the iframes too, and the page is only back to how it was once those are clean as well.
      try {if(allFrames)chrome.tabs.sendMessage(tab.id,message,reply);else chrome.tabs.sendMessage(tab.id,message,{frameId:0},reply);}catch{if(!settled){settled=true;clearTimeout(t);resolve(null);}}
    });
  }
  // The button says what a click does to the page as it is right now, whoever annotated it — this
  // button, "Auto-annotate pages" or an earlier visit: no pinyin on the page → "Annotate page",
  // pinyin on it → "Remove annotation", which puts the page back exactly as it was.
  const REMOVAL_CHECK_MS=450;
  function setAnnotateLabel(annotated) {$('annotate').textContent=annotated?'Remove annotation':'Annotate page';}
  async function pageAnnotated() {return !!(await send({type:'GET_STATE'}))?.annotated;}
  async function syncAnnotateLabel() {const state=await send({type:'GET_STATE'});if(state)setAnnotateLabel(!!state.annotated);}
  async function removeAnnotations() {
    await send({type:'REMOVE_ANNOTATIONS'},2500,true);
    setAnnotateLabel(false);
    if(/^(Annotated \d|No Chinese text found)/.test(status.textContent))setStatus('');
    // Another copy of the extension (an older one installed next to this one, or one left running
    // in the tab from before a reload) uses the same markup and puts the pinyin straight back —
    // so look again shortly after, instead of showing a page that is clean only for an instant.
    await new Promise(resolve=>setTimeout(resolve,REMOVAL_CHECK_MS));
    if(await pageAnnotated()){
      setAnnotateLabel(true);
      setStatus('Pinyin is still on this page: another copy of the extension keeps adding it. Refresh the page or turn the other copy off.',true);
      metric('annotation_came_back',{domain});
    }
  }
  async function recoverScript() {
    if(!tab?.id || !/^https?:/.test(tab.url||''))return false;
    const ping=await send({type:'PING'},1000); if(ping?.alive)return true;
    try {
      // A same-version extension reload can leave the old isolated-world marker in the tab.
      // Clear it before reinjecting, otherwise content.js may mistake the stale copy for a live one.
      await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{try{window.__ctpContentTeardown?.();}catch{}delete window.__ctpContentLoaded;delete window.__ctpContentVersion;}});
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:['lib/pinyin-pro.js','lib/zhuyin.js','lib/readings.js','lib/readings-hsk.js','lib/lexicon.js','content.js','selection-icon.js']});
      metric('content_script_recovered',{domain});return !!(await send({type:'PING'},1800))?.alive;
    }catch(e){metric('content_script_recovery_failed',{reason:e.message?.slice(0,80)});return false;}
  }
  async function loadTab(preferredTabId=null) {
    const all=await chrome.storage.sync.get(['pinyinFormat','autoAnnotate','autoVideo','selectionIcon','translationDefault','popupTextSizes','pagePinyinSize','videoPinyinSize']);
    format=all.pinyinFormat||'symbol';autoAnnotate=!!all.autoAnnotate;translationDefault=all.translationDefault!==false;
    for(const name of Object.keys(popupTextSizes))popupTextSizes[name]=clampSize(name,all.popupTextSizes?.[name]??popupTextSizes[name]);
    pagePinyinSize=clampSize('pagePinyin',all.pagePinyinSize??pagePinyinSize);
    videoPinyinSize=clampSize('videoPinyin',all.videoPinyinSize??videoPinyinSize);applyPopupTextSizes();
    document.querySelectorAll('[data-format]').forEach(b=>b.classList.toggle('active',b.dataset.format===format));
    setSwitch($('auto-page'),autoAnnotate);setSwitch($('subtitles'),!!all.autoVideo);setSwitch($('selection-icon'),all.selectionIcon!==false);setSwitch($('translation-toggle'),translationDefault);

    tab=null;
    if(Number.isInteger(preferredTabId)&&typeof chrome.tabs.get==='function'){
      try{tab=await chrome.tabs.get(preferredTabId);}catch{}
    }
    if(!tab){const tabs=await chrome.tabs.query({active:true,currentWindow:true});tab=tabs[0]||null;}
    if(!tab || !/^https?:/.test(tab.url||'')) {
      setStatus('This browser page cannot be annotated. Paste Chinese text above.',true);
      metric('popup_page_unavailable',{reason:'restricted_page'});
      return false;
    }
    domain=new URL(tab.url).hostname;
    if(await recoverScript()){await syncAnnotateLabel();return true;}
    setStatus('The page connection did not start. Refresh the page and reopen the extension.',true);
    metric('popup_page_unavailable',{reason:'content_script_unavailable',domain});
    return false;
  }
  // The service voice is optional. Browser speech is a clear fallback when the production voice
  // endpoint is unavailable, and it keeps the same 100-character portions and Stop control.
  const speaker=CTPText.createSpeaker(async portion=>(await api('/tts','POST',{text:portion})).blob());
  let browserVoice=null;
  function stopBrowserVoice(){if(browserVoice){browserVoice.stopped=true;if(typeof speechSynthesis?.cancel==='function')speechSynthesis.cancel();}}
  async function playBrowserVoice(text,onProgress){
    if(!('speechSynthesis' in window))throw new Error('Browser voice is not available on this device.');
    const portions=CTPText.splitForSpeech(text);const result={played:0,total:portions.length,stopped:false};
    const session={stopped:false};browserVoice=session;
    try{
      for(let index=0;index<portions.length&&!session.stopped;index++){
        onProgress?.(index+1,portions.length);
        await new Promise((resolve,reject)=>{
          const utterance=new SpeechSynthesisUtterance(portions[index]);utterance.lang='zh-CN';
          utterance.onend=resolve;utterance.onerror=event=>reject(new Error(event.error||'Browser voice failed'));
          speechSynthesis.speak(utterance);
        });
        if(!session.stopped)result.played=index+1;
      }
      result.stopped=session.stopped;return result;
    }finally{if(browserVoice===session)browserVoice=null;}
  }
  function setListening(on) {
    const button=$('listen');
    button.classList.toggle('on',on);button.setAttribute('aria-pressed',String(on));
    button.firstChild.textContent=on?'■':'🔊';button.querySelector('span').textContent=on?'Stop':'Listen';
  }
  async function play(text) {
    if(speaker.busy||browserVoice){speaker.stop();stopBrowserVoice();return;}
    const spoken=String(text||'').trim();
    if(!CTPText.splitForSpeech(spoken).length){setStatus('Enter Chinese text first.',true);return;}
    metric('tts_requested',{length:spoken.length});
    setListening(true);setStatus('');
    try {
      const result=await speaker.play(spoken,(n,total)=>{if(total>1)setStatus(`Listening… ${n} / ${total}`);});
      if(result.total>1)setStatus('');
      metric('tts_played',{provider:'local_backend',portions:result.played,total:result.total,stopped:result.stopped,characters_read:CTPText.splitForSpeech(spoken).slice(0,result.played).join('').length});
    } catch(e) {
      // A response from the API (including a limit or provider error) must remain visible to
      // the user. Browser voice is only a fallback when the API cannot be reached at all.
      if(!e.played&&e.offline&&'speechSynthesis' in window){
        try{
          setStatus('The local voice service is unavailable; using your browser voice instead.');
          const result=await playBrowserVoice(spoken,(n,total)=>{if(total>1)setStatus(`Listening in browser… ${n} / ${total}`);});
          if(result.total>1)setStatus('The local voice service is unavailable; using your browser voice instead.');
          metric('tts_played',{provider:'browser_fallback',portions:result.played,total:result.total,stopped:result.stopped,characters_read:CTPText.splitForSpeech(spoken).slice(0,result.played).join('').length});
        }catch(browserError){setStatus(browserError.message||'Browser voice is not available on this device.',true);metric('tts_failed',{reason:browserError.message});}
      }else{
        const limit=e.status===429, played=e.played>0?` (${e.played} of ${e.total} portions were read)`:'';
        setStatus((e.message||'Could not play audio')+(e.offline?' — please try again later.':'')+played,true);
        metric(limit?'tts_limit_reached':'tts_failed',{reason:e.message,played:e.played,total:e.total});
        if(limit){
          const u=new URL(ORIGIN+'/');u.searchParams.set('notice','tts_limit');u.searchParams.set('source','popup_tts_limit');
          chrome.tabs.create({url:u.toString()});metric('tts_limit_website_opened',{played:e.played||0,total:e.total||0});
        }
      }
    } finally { setListening(false); }
  }
  $('clear').onclick=()=>{
    source.replaceChildren();translationCache.clear();
    resetComposer();
    // Clearing means "start over", so bring the characters back — otherwise the field stays read-only.
    setSwitch($('hanzi-toggle'),true);applyEditability();
    scheduleRender();(inPinyinInputMode() ? $('pinyin-input') : source).focus();metric('converter_cleared',{input_mode:inPinyinInputMode()?'pinyin_to_chinese':'chinese_to_pinyin'});
  };
  $('close').onclick=()=>window.close();
  $('settings-open').onclick=()=>{$('settings').classList.remove('hidden');metric('popup_settings_opened');};$('settings-close').onclick=()=>{$('settings').classList.add('hidden');metric('popup_settings_closed');};
  $('hanzi-toggle').onclick=()=>{if(inPinyinInputMode())return;const on=toggleLayer($('hanzi-toggle'));if(on===null)return;applyEditability();scheduleRender();metric('field_toggled',{field:'hanzi',on});};
  $('pinyin-toggle').onclick=()=>{const on=toggleLayer($('pinyin-toggle'));if(on===null)return;if(inPinyinInputMode())renderComposerDetails();else scheduleRender();metric('field_toggled',{field:'pinyin',on});};
  $('translation-toggle').onclick=async()=>{const on=toggleLayer($('translation-toggle'));if(on===null)return;translationDefault=on;await chrome.storage.sync.set({translationDefault:on});if(inPinyinInputMode())renderComposerDetails();else scheduleRender();metric('field_toggled',{field:'translation',on,persisted:true});};
  document.querySelectorAll('[data-format]').forEach(b=>b.onclick=async()=>{format=b.dataset.format;document.querySelectorAll('[data-format]').forEach(x=>x.classList.toggle('active',x===b));await chrome.storage.sync.set({pinyinFormat:format});await send({type:'SET_FORMAT',format});if(inPinyinInputMode())renderComposerDetails();else scheduleRender();metric('pinyin_format_changed',{format});});
  document.querySelectorAll('[data-popup-size]').forEach(button=>button.onclick=()=>changePopupTextSize(button.dataset.popupSize,+button.dataset.delta));
  $('page-pinyin-decrease').onclick=()=>changePagePinyinSize(-1);$('page-pinyin-increase').onclick=()=>changePagePinyinSize(1);
  $('video-pinyin-decrease').onclick=()=>changeVideoPinyinSize(-1);$('video-pinyin-increase').onclick=()=>changeVideoPinyinSize(1);
  $('selection-icon').onclick=async()=>{const on=!$('selection-icon').classList.contains('on');setSwitch($('selection-icon'),on);await chrome.storage.sync.set({selectionIcon:on});metric('selection_icon_changed',{on});};
  // ---- Pinyin → 汉字: type pinyin in any notation, get characters, insert them into the editor ----
  // The engine reads tone marks, tone numbers or no tones (ni3 hao3 · nǐ hǎo · nihao). Every word
  // it picks can be swapped for another candidate, or split into its syllables (a name like
  // "li ming" is not the word 黎明), before the text goes in — where the editor's caret last was,
  // or at the end.
  const CANDIDATES_SHOWN=10;
  let imeLoading=null, composed=null, picks={}, activeStart=null, breaks=[], lastPinyin='', composerRenderToken=0,composerTranslationTimer=null,composerInputMetricTimer=null;
  function loadIme() {
    if(PinyinIME.isLoaded())return Promise.resolve();
    if(imeLoading)return imeLoading;
    // ~1 MB of dictionary: fetched only the first time the mode is switched on.
    imeLoading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='lib/ime-data.js';
      script.onload=()=>{PinyinIME.load(self.PINYIN_IME_DATA);resolve();};
      script.onerror=()=>{imeLoading=null;reject(new Error('Could not load the pinyin dictionary.'));};
      document.head.appendChild(script);
    });
    return imeLoading;
  }
  // The word list (1.6 MB) that lets the reading engine cut text into words: loaded right after the popup is ready, so the
  // first screen never waits for it; the text is read again once it has arrived.
  let wordListLoading=null;
  function loadWordList() {
    if(!self.CTPReadings||CTPReadings.isLoaded()||wordListLoading)return;
    wordListLoading=new Promise(resolve=>{
      const add=(src,next)=>{const script=document.createElement('script');script.src=src;script.onload=next;script.onerror=()=>resolve(false);document.head.appendChild(script);};
      add('lib/hsk-words.js',()=>add('lib/lexicon-data.js',()=>{try{CTPReadings.load(CTPLexicon.entries());}catch{}resolve(true);if(inPinyinInputMode())renderComposerDetails();else scheduleRender();}));
    });
  }
  const isWord=part=>part.kind==='word';
  const pickedText=part=>isWord(part)&&picks[part.start]?picks[part.start].text:part.text;
  const composedText=()=>composed?composed.parts.map(pickedText).join(''):'';
  const activePart=()=>composed&&composed.parts.find(part=>isWord(part)&&part.start===activeStart);
  function resetComposer() {
    $('pinyin-input').value='';picks={};breaks=[];activeStart=null;
    convertComposer();
  }
  function convertComposer() {
    const value=$('pinyin-input').value;
    composed=value.trim()&&PinyinIME.isLoaded()?PinyinIME.convert(value,{breaks}):null;
    const words=composed?composed.parts.filter(isWord):[];
    // A choice only survives while the letters under it are unchanged.
    for(const key of Object.keys(picks)){const part=words.find(w=>w.start===+key);if(!part||part.raw!==picks[key].raw||!part.alts.includes(picks[key].text))delete picks[key];}
    if(!words.some(w=>w.start===activeStart))activeStart=words.length?words[words.length-1].start:null;
    lastPinyin=value;
    drawComposer();
  }
  function drawComposer() {
    const preview=$('pinyin-preview'), candidates=$('pinyin-candidates');
    preview.replaceChildren();candidates.replaceChildren();
    const text=composedText();
    renderComposerDetails(text);
    if(!composed)return;
    for(const part of composed.parts){
      if(!isWord(part)){preview.appendChild(document.createTextNode(part.text));continue;}
      const seg=document.createElement('button');seg.type='button';seg.className='seg'+(part.start===activeStart?' active':'');
      seg.textContent=pickedText(part);seg.dataset.start=part.start;seg.title=part.raw;
      preview.appendChild(seg);
    }
    const part=activePart();
    if(!part)return;
    const current=pickedText(part);
    const from=Math.floor(Math.max(part.alts.indexOf(current),0)/CANDIDATES_SHOWN)*CANDIDATES_SHOWN;
    const chip=(label,className)=>{const button=document.createElement('button');button.type='button';button.className='cand '+className;button.textContent=label;candidates.appendChild(button);return button;};
    if(part.alts.length>1)for(const alt of part.alts.slice(from,from+CANDIDATES_SHOWN))chip(alt,alt===current?'active':'').dataset.alt=alt;
    if(part.splits){const split=chip('Split','split');split.dataset.split='1';split.title='Convert each syllable on its own';}
  }
  function renderComposerDetails(text=composedText()) {
    const pinyin=$('composer-pinyin'),english=$('composer-english');
    pinyin.textContent=text&&$('pinyin-toggle').classList.contains('on')?fullPinyin(text):'';
    const showEnglish=!!text&&$('translation-toggle').classList.contains('on');
    english.textContent=showEnglish?(translationCache.has(text.trim())?(translationCache.get(text.trim())||'English translation unavailable'):'Translating…'):'';
    clearTimeout(composerTranslationTimer);
    if(!showEnglish||translationCache.has(text.trim()))return;
    const token=++composerRenderToken,key=text.trim();
    composerTranslationTimer=setTimeout(async()=>{
      const started=performance.now();metric('translation_requested',{length:key.length,sentence_count:1,input_mode:'pinyin_to_chinese'});
      let lastProgress=-10;
      const result=await CTPTranslator.translate(key,progress=>{if(Number.isFinite(progress)&&progress-lastProgress>=10){lastProgress=progress;metric('translation_download_progress',{progress,input_mode:'pinyin_to_chinese'});}}).catch(()=>({text:null,method:'error'}));
      if(token!==composerRenderToken||key!==composedText().trim())return;
      translationCache.set(key,result.text||null);
      english.textContent=result.text||'English translation unavailable';
      metric('translation_result',{length:key.length,sentence_count:1,success_count:result.text?1:0,methods:[result.method||'unknown'],duration_ms:Math.round(performance.now()-started),input_mode:'pinyin_to_chinese'});
      if(!result.text)metric('translation_failed',{error_type:result.method==='error'?'error':'unavailable',input_mode:'pinyin_to_chinese'});
    },180);
  }
  function pickCandidate(text) {
    const part=activePart();if(!part)return;
    picks[part.start]={raw:part.raw,text};drawComposer();
    metric('pinyin_input_candidate_picked');
  }
  function splitActive() {
    const part=activePart();if(!part||!part.splits)return;
    breaks=[...new Set([...breaks,...part.splits])].sort((a,b)=>a-b);
    convertComposer();
    metric('pinyin_input_word_split');
  }
  // Clicking a word or candidate must not pull focus out of the pinyin input.
  for(const id of ['pinyin-preview','pinyin-candidates'])$(id).addEventListener('mousedown',e=>e.preventDefault());
  $('pinyin-preview').addEventListener('click',e=>{const seg=e.target.closest('.seg');if(!seg)return;activeStart=+seg.dataset.start;drawComposer();});
  $('pinyin-candidates').addEventListener('click',e=>{const button=e.target.closest('.cand');if(!button)return;if(button.dataset.split)splitActive();else pickCandidate(button.dataset.alt);});
  $('pinyin-input').addEventListener('input',()=>{
    const value=$('pinyin-input').value;
    // Splits only refer to letters that are still there: keep those up to the first edit.
    let same=0;while(same<value.length&&same<lastPinyin.length&&value[same]===lastPinyin[same])same++;
    breaks=breaks.filter(at=>at<=same);
    activeStart=null;
    if(PinyinIME.isLoaded())convertComposer();
    clearTimeout(composerInputMetricTimer);composerInputMetricTimer=setTimeout(()=>metric('pinyin_input_changed',{length:value.length}),900);
  });
  $('pinyin-input').addEventListener('keydown',e=>{
    if(e.isComposing)return;   // a system IME is mid-composition in the box — leave its keys alone
    if(e.key==='Enter'){e.preventDefault();}
    else if(e.key==='Escape'&&$('pinyin-input').value){e.preventDefault();resetComposer();}
    else if((e.key==='ArrowDown'||e.key==='ArrowUp')&&activePart()&&activePart().alts.length>1){
      e.preventDefault();   // ↓/↑ step through the candidates of the highlighted word
      const part=activePart(), now=part.alts.indexOf(pickedText(part));
      pickCandidate(part.alts[(now+(e.key==='ArrowDown'?1:-1)+part.alts.length)%part.alts.length]);
    }
  });
  $('pinyin-input-toggle').onclick=async()=>{
    const button=$('pinyin-input-toggle'), on=button.getAttribute('aria-pressed')!=='true';
    setSwitch(button,on);$('pinyin-input-panel').classList.toggle('hidden',!on);document.querySelector('main').classList.toggle('pinyin-input-mode',on);
    source.setAttribute('aria-hidden',String(on));$('hanzi-toggle').disabled=on;if(on)setSwitch($('hanzi-toggle'),true);applyEditability();
    metric('input_mode_changed',{mode:on?'pinyin_to_chinese':'chinese_to_pinyin'});
    if(!on){scheduleRender();source.focus();return;}
    $('pinyin-input').focus();
    try{await loadIme();convertComposer();}catch(e){setStatus(e.message,true);}
  };
  async function copyResult(type,values,message){const text=values.filter(Boolean).join('\n');if(!text){setStatus(inPinyinInputMode()?'Enter pinyin first.':'Enter Chinese text first.',true);return;}try{await navigator.clipboard.writeText(text);setStatus(message);metric('copy_clicked',{type,input_mode:inPinyinInputMode()?'pinyin_to_chinese':'chinese_to_pinyin'});}catch{setStatus('Could not copy the result.',true);}}
  $('copy-pinyin').onclick=()=>{const p=computeParts();return copyResult('pinyin',[p.pinyin],'Copied pinyin');};
  $('copy-zh-py').onclick=()=>{const p=computeParts();return copyResult('zh_pinyin',[p.hanzi,p.pinyin],'Copied Chinese + pinyin');};
  $('copy-zh-py-en').onclick=()=>{const p=computeParts();return copyResult('zh_pinyin_en',[p.hanzi,p.pinyin,p.english],'Copied Chinese + pinyin + English');};
  $('listen').onclick=()=>play(activeChineseText().trim());
  $('save').onclick=async()=>{
    await id();
    const fromComposer=inPinyinInputMode(),parts=computeParts(),original=parts.hanzi.trim(),text=CTPText.firstCharacters(original,SAVE_LIMIT);if(!text){setStatus(fromComposer?'Enter pinyin first.':'Enter Chinese text first.',true);return;}
    const shortened=text!==original,savedParts={hanzi:text,pinyin:fullPinyin(text),english:parts.english};
    try{
      const response=await api('/vocabulary','POST',{text,pinyin:savedParts.pinyin,meaning:savedParts.english,source:fromComposer?'extension_popup_pinyin_to_chinese':'extension_popup'});
      const result=await response.json();
      setStatus(`✓ Saved (${result.used} / 500)${shortened?` — first ${SAVE_LIMIT} characters saved.`:''}`);
      $('save').classList.add('saved');$('save').firstChild.textContent='★';
      metric('vocabulary_saved',{length:text.length,used:result.used,shortened,has_translation:!!savedParts.english,input_mode:fromComposer?'pinyin_to_chinese':'chinese_to_pinyin'});
    }catch(e){
      if(e.status===401){
        // Not signed in — the popup shows no standing "signed in" state (identity only
        // ever matters at the moment of saving), so react to it here: send the user to
        // sign in and let them press Save again once they're back.
        setStatus('Opening Google sign-in…');
        chrome.tabs.create({url:ORIGIN+'/api/oauth/login'});
        metric('login_clicked',{state:'oauth',surface:'popup',trigger:'save_401'});
      } else {
        setStatus(e.message+(e.offline?' — please try again later.':''),true);
      }
      metric('vocabulary_save_failed',{reason:e.message});
    }
  };
  $('dictionary').onclick=async()=>{const text=activeChineseText();const u=new URL(ORIGIN+'/');u.searchParams.set('tab','dictionary');u.searchParams.set('text',text);u.searchParams.set('user',user);u.searchParams.set('source','popup_dictionary');if(typeof _ampGetDeviceId==='function')u.searchParams.set('amp_did',await _ampGetDeviceId());chrome.tabs.create({url:u.toString()});metric('website_opened_from_extension',{button:'my_dictionary',length:text.length,input_mode:inPinyinInputMode()?'pinyin_to_chinese':'chinese_to_pinyin'});};
  $('annotate').onclick=async()=>{if(!(await recoverScript())){setStatus('Cannot access this page. Refresh it and retry.',true);metric('annotation_failed',{reason:'injection',domain,source:'manual'});return;}if(await pageAnnotated()){await removeAnnotations();metric('annotation_toggled',{state:'off',domain,source:'manual'});return;}const result=await send({type:'ANNOTATE_PAGE',format});if(result?.ok){await syncAnnotateLabel();setStatus(result.count?`Annotated ${result.count} characters`:'No Chinese text found on this page.');metric(result.count?'annotation_received':'annotation_empty',{count:result.count||0,domain,format,source:'manual'});}else{setStatus('Annotation did not respond. Refresh this page.',true);metric('annotation_failed',{reason:'no_response',domain,source:'manual'});}};
  $('auto-page').onclick=async()=>{
    autoAnnotate=!autoAnnotate;setSwitch($('auto-page'),autoAnnotate);
    await chrome.storage.sync.set({autoAnnotate});
    const pageConnected=await recoverScript();
    if(pageConnected){
      if(!autoAnnotate) await removeAnnotations();
      else {
        // A page that already has pinyin on it stays as it is: doing it again would redo the whole page for nothing.
        if(!(await pageAnnotated())) await send({type:'ANNOTATE_PAGE',format});
        await syncAnnotateLabel();
      }
    }
    metric('auto_annotation_toggled',{on:autoAnnotate,domain,page_connected:pageConnected});
  };
  $('subtitles').onclick=async()=>{
    const enabled=!$('subtitles').classList.contains('on');setSwitch($('subtitles'),enabled);
    await chrome.storage.sync.set({autoVideo:enabled});
    const pageConnected=await recoverScript();
    const result=pageConnected?await send({type:enabled?'ANNOTATE_VIDEO_SUBTITLES':'REMOVE_VIDEO_ANNOTATIONS',format}):null;
    metric('video_subtitles_toggled',{on:enabled,domain,page_connected:pageConnected,applied:!!result?.ok});
  };
  const FORM_URL='https://forms.gle/9WpsTgVc8vbn2Yrs7';
  const STORE_REVIEW_URL='https://chromewebstore.google.com/detail/chinese-to-pinyin/ljjmbedihaoacgeedgbkmakoibkekimn/reviews';
  const stars=$('stars');
  function lightStars(rating=0){stars.querySelectorAll('button').forEach(star=>star.classList.toggle('lit',+star.dataset.rating<=rating));}
  stars.addEventListener('mouseover',event=>{const star=event.target.closest('button[data-rating]');if(star)lightStars(+star.dataset.rating);});
  stars.addEventListener('mouseleave',()=>lightStars());
  stars.addEventListener('click',event=>{const star=event.target.closest('button[data-rating]');if(!star)return;const rating=+star.dataset.rating;lightStars(rating);metric('rating_submitted',{rating,destination:rating>=4?'chrome_web_store':'feedback_form'});chrome.tabs.create({url:rating>=4?STORE_REVIEW_URL:FORM_URL});});
  id().then(async()=>{const pending=await chrome.storage.local.get(['pendingText','pendingTabId']);const pageConnected=await loadTab(pending.pendingTabId);if(pending.pendingText){source.textContent=pending.pendingText;}
    if(pending.pendingText!==undefined||pending.pendingTabId!==undefined)await chrome.storage.local.remove(['pendingText','pendingTabId']);
    // The "text is waiting" flag on the toolbar icon (see background.js) has done its job.
    try{await chrome.action.setBadgeText({text:''});}catch{}
    scheduleRender();
    self.__ctpPopupReady?.();
    setTimeout(loadWordList,150);
    metric('popup_ready',{domain,startup_ms:Math.round(performance.now()-popupBootAt),page_connected:pageConnected,signed_in:user?.startsWith('google_')||false});
  }).catch(e=>{
    setStatus('The popup could not finish loading. Refresh the page and reopen the extension.',true);
    metric('popup_startup_failed',{reason:e?.message?.slice(0,80)||'unknown',startup_ms:Math.round(performance.now()-popupBootAt)});
    self.__ctpPopupFail?.();
  });
})();
