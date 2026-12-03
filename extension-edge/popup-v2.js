(() => {
  const $ = id => document.getElementById(id);
  const CHINESE_RE = /[㐀-鿿豈-﫿]/u;
  // Opened as the side panel (manifest side_panel): it fills the panel and has no close button of its own.
  const PANEL=/(?:^|[?&])panel=1(?:&|$)/.test(location.search);
  if(PANEL)document.documentElement.classList.add('panel');
  // The site the one small link at the bottom leads to (its home page; see siteLink below).
  const SITE_ORIGIN = 'https://pinyinconvert.com';
  let format='symbol', sandhi=true, toneColors=true, listenSpeed=1, tab=null, domain='', autoAnnotate=false, translationDefault=true, renderTimer=null, renderToken=0, composing=false;
  const SIZE_LIMITS={hanzi:[14,40],pinyin:[8,24],english:[10,28],pagePinyin:[8,32],videoPinyin:[10,40]};
  let popupTextSizes={hanzi:22,pinyin:10,english:12},pagePinyinSize=14,videoPinyinSize=18;
  const translationCache=new Map();
  const source=$('source'), status=$('status');
  const popupBootAt=Number(self.__ctpPopupBootAt)||performance.now();
  function metric(name,properties={}) { try { const meta={version:chrome.runtime.getManifest?.().version||'',surface:'popup',ui:PANEL?'side_panel':'popup'}; track(name,{...properties,...meta}); if(self.CTPFeatures)CTPFeatures.record(name,properties,(n,p)=>track(n,{...p,...meta})); } catch {} }
  const t=(key,vars)=>self.CTPI18n?CTPI18n.t(key,vars):String(key).replace(/\{(\w+)\}/g,(m,name)=>vars&&name in vars?vars[name]:m);
  // The message is kept in English (data-k) and shown in the language of the person; the code below tests the English text.
  function setStatus(text,error=false) {status.dataset.k=text||'';status.textContent=text?t(text):'';status.style.color=error?'#b74141':'#157a51';}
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
  const pinyinOptions=()=>({toneType:format==='num'?'num':format==='none'?'none':format==='zhuyin'?'zhuyin':'symbol',separator:format==='symbol-space'?'  ':' ',sandhi});
  const fullPinyin=text=>CTPText.pinyinLine(text,pinyinOptions());
  // Colored tones: the tone of a syllable written as marks, numbers or zhuyin → class t1…t5 (CSS colors them when the switch is on).
  const toneClass=syllable=>{const engine=self.CTPReadings;if(!engine||format==='none')return '';const marked=/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(syllable);if(marked)return 't'+engine.toneOf(syllable);const digit=/([1-5])$/.exec(syllable);if(digit)return 't'+digit[1];if(format==='zhuyin')return /ˊ$/.test(syllable)?'t2':/ˇ$/.test(syllable)?'t3':/ˋ$/.test(syllable)?'t4':/^˙/.test(syllable)?'t5':'t1';return 't5';};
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
  // One sentence = the Chinese (the editable text) with the pinyin of every character right above it, then the English line.
  // When the characters are hidden the pinyin stands alone in a line of its own (read-only).
  const HANZI_ONE=/[\u3400-\u9fff\uf900-\ufaff]/;
  function buildChunk(sentence,showHanzi,showPinyin,showEnglish) {
    const chunk=document.createElement('div');chunk.className='chunk';
    const zh=document.createElement('div');zh.className='gloss-zh';
    const ruby=showHanzi&&showPinyin&&format!=='none'&&CHINESE_RE.test(sentence);
    if(ruby){
      // <ruby>字<rt>zì</rt></ruby> for every hanzi, everything else stays plain text; rt is a generated annotation (see isAnnotation)
      zh.classList.add('has-ruby');
      const characters=Array.from(sentence),readings=(self.CTPText&&CTPText.syllables(sentence,pinyinOptions()))||[];
      let plain='';
      const flush=()=>{if(plain){zh.appendChild(document.createTextNode(plain));plain='';}};
      characters.forEach((character,at)=>{
        const reading=readings[at];
        if(HANZI_ONE.test(character)&&reading&&reading!==character){
          flush();
          const unit=document.createElement('ruby');unit.appendChild(document.createTextNode(character));
          const rt=document.createElement('rt');rt.textContent=reading;rt.className=toneClass(reading);rt.contentEditable='false';unit.appendChild(rt);zh.appendChild(unit);
        }else plain+=character;
      });
      flush();
    } else if(showHanzi){
      zh.appendChild(document.createTextNode(sentence));
    } else {
      // Characters stay in the DOM, just hidden: they are the source text that the next
      // render (and copy/save) reads back. Only the pinyin syllables are displayed.
      const hidden=document.createElement('span');hidden.hidden=true;hidden.textContent=sentence;zh.appendChild(hidden);
    }
    chunk.appendChild(zh);
    if(showPinyin&&!ruby&&CHINESE_RE.test(sentence)){
      const py=document.createElement('div');py.className='py-only';py.contentEditable='false';
      const line=fullPinyin(sentence);
      line.split(/(\s+)/).forEach(piece=>{
        if(!piece||/^\s+$/.test(piece)){if(piece)py.appendChild(document.createTextNode(piece));return;}
        const syllable=document.createElement('span');syllable.className=toneClass(piece);syllable.textContent=piece;py.appendChild(syllable);
      });
      chunk.appendChild(py);
    }
    if(showEnglish&&CHINESE_RE.test(sentence)){
      const en=document.createElement('div');en.className='gloss-en';en.contentEditable='false';
      const cached=translationCache.get(sentence.trim());
      en.textContent=cached?cached:(cached===undefined?'···':'');
      if(!cached)en.classList.add('placeholder');
      chunk.appendChild(en);
    }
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
    metric('translation_result',{length:text.length,sentence_count:missing.length,success_count:successCount,methods,method:methods.length===1?methods[0]:'mixed',duration_ms:Math.round(performance.now()-started)});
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
  source.addEventListener('input',()=>{
    if(!composing){queueRender();queueInputMetric();}
    // typing or deleting in the field itself takes what was composed as it is: the helper starts again after it
    if(inPinyinInputMode()){modeBase=extractPlainText(source);$('pinyin-input').value='';picks={};breaks=[];activeStart=null;convertComposer();}
  });
  // Both directions are plain text only. Pasting in takes text/plain (never the source's HTML:
  // its fonts, colours and background) minus invisible/odd-width characters that web pages
  // sprinkle in; copying out sends just the typed characters (see selectedSource).
  const INVISIBLE_RE=/[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
  const cleanPasted=text=>text.replace(/\r\n?/g,'\n').replace(INVISIBLE_RE,'').replace(/[\t\u00A0\u1680\u2000-\u200A\u202F\u205F]/g,' ').replace(/\n+$/,'');
  // ---- a picture or a file instead of typing: text recognition, PDF, .txt/.srt/.lrc (docs/documents.js, ocr/) — on this device ----
  // A file is opened in the reader (reader.html): the document with the pinyin written over it, the text with pinyin and English, buttons to work with it.
  async function readFile(file,from){
    if(!self.CTPDocs||!CTPDocs.kindOf(file)){setStatus('This file type is not supported. Use a photo, a PDF, a Word (.docx) file, a text file or subtitles (.srt .vtt .lrc).',true);return;}
    try{
      await CTPReaderStore.put(file);
      chrome.tabs.create({url:chrome.runtime.getURL('reader.html')});
      setStatus('');metric('document_started',{kind:CTPDocs.kindOf(file),from,size_kb:Math.round(file.size/1024)});
    }catch(e){setStatus('The file could not be opened.',true);metric('document_failed',{reason:String(e.message).slice(0,80),from});}
  }
  $('open-file').onclick=()=>$('file-input').click();
  $('file-input').onchange=()=>{const file=$('file-input').files[0];$('file-input').value='';if(file)readFile(file,'picker');};
  for(const type of ['dragenter','dragover'])document.addEventListener(type,e=>{if([...(e.dataTransfer?.types||[])].includes('Files')){e.preventDefault();document.body.classList.add('dragging');}});
  document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('dragging');});
  document.addEventListener('drop',e=>{document.body.classList.remove('dragging');const file=e.dataTransfer?.files?.[0];if(!file)return;e.preventDefault();readFile(file,'drop');});
  source.addEventListener('paste',e=>{
    const file=[...((e.clipboardData||window.clipboardData).files||[])].find(f=>/^image\//.test(f.type));
    if(file){e.preventDefault();e.stopImmediatePropagation();readFile(file,'paste');}
  },true);
  // A picture from the right-click menu of a page (background.js leaves its address here).
  async function readPendingImage(url){
    try{const response=await fetch(url);const blob=await response.blob();await readFile(new File([blob],'picture',{type:blob.type||'image/png'}),'context_menu');}
    catch(e){setStatus('The picture could not be opened.',true);}
  }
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
    // Exactly what is selected, one line per block (Chinese, pinyin, English), as plain text. A selection of
    // characters only is copied as typed. Hidden characters are not copied.
    holder.querySelectorAll('[hidden]').forEach(node=>node.remove());
    if(!holder.querySelector('.py-only,.gloss-en'))return extractPlainText(holder)||sel.toString();
    const lines=[...holder.querySelectorAll('.gloss-zh,.py-only,.gloss-en')].map(node=>(node.classList.contains('gloss-zh')?extractPlainText(node):node.textContent).replace(/\s+$/,'')).filter(line=>line.trim());
    return lines.length?lines.join('\n'):sel.toString();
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
  // The Chinese is what is edited, so a click anywhere in the field lands there: on the pinyin or English line of a sentence (the caret
  // goes to the end of that sentence's Chinese, which flashes), on the pinyin above a character (before or after that character), or
  // on the empty part of the field (the end of the text).
  const textNodesOf=root=>{const nodes=[],walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:node=>isAnnotation(node)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});let node;while((node=walker.nextNode()))nodes.push(node);return nodes;};
  function caretAtEnd(root){
    const nodes=textNodesOf(root),last=nodes[nodes.length-1],range=document.createRange(),sel=window.getSelection();
    if(last)range.setStart(last,last.textContent.length);else range.setStart(root,0);
    range.collapse(true);sel.removeAllRanges();sel.addRange(range);
  }
  function flash(element){if(!element)return;element.classList.remove('pulse');void element.offsetWidth;element.classList.add('pulse');setTimeout(()=>element.classList.remove('pulse'),1100);}
  function focusSource(){if(source.contentEditable!=='true')return false;source.focus();return true;}
  source.addEventListener('mousedown',e=>{
    if(source.contentEditable!=='true'||e.button!==0)return;
    const target=e.target instanceof Element?e.target:null;if(!target)return;
    const note=target.closest('.py-only,.gloss-en');
    if(note){
      e.preventDefault();focusSource();
      const zh=note.closest('.chunk')?.querySelector('.gloss-zh');
      if(zh){caretAtEnd(zh);flash(zh);}
      return;
    }
    const rt=target.closest('rt');
    if(rt){
      e.preventDefault();focusSource();
      const unit=rt.closest('ruby'),base=unit&&unit.firstChild;
      if(base&&base.nodeType===3){
        const box=unit.getBoundingClientRect(),range=document.createRange(),sel=window.getSelection();
        range.setStart(base,e.clientX>box.left+box.width/2?base.textContent.length:0);range.collapse(true);sel.removeAllRanges();sel.addRange(range);
      }
      return;
    }
    if(target===source){e.preventDefault();focusSource();caretAtEnd(source);}
  });
  // Backspace / Delete with the caret inside the Chinese delete exactly one character each time (the pinyin above the characters and the
  // blocks of the sentences make the browser's own deletion skip a press at the joints). A selection is left to the browser.
  source.addEventListener('keydown',e=>{
    if((e.key!=='Backspace'&&e.key!=='Delete')||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||source.contentEditable!=='true')return;
    const sel=window.getSelection();
    if(!sel.rangeCount||!sel.isCollapsed||!source.contains(sel.getRangeAt(0).startContainer))return;
    const text=extractPlainText(source),at=getCaretOffset(source);
    if(at===null)return;
    e.preventDefault();
    let from=at,to=at;
    if(e.key==='Backspace'){
      if(at===0)return;
      from=at-1;if(from>0&&/[\uDC00-\uDFFF]/.test(text[from])&&/[\uD800-\uDBFF]/.test(text[from-1]))from--;
    }else{
      if(at>=text.length)return;
      to=at+1;if(/[\uD800-\uDBFF]/.test(text[at])&&/[\uDC00-\uDFFF]/.test(text[at+1]||''))to++;
    }
    source.textContent=text.slice(0,from)+text.slice(to);
    setCaretOffset(source,from);
    scheduleRender();queueInputMetric();
  });
  // Backspace / Delete / paste while nothing is being typed into (the page of the panel has the focus): they act on the Chinese text.
  const typingInto=el=>!!el&&(el.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)||!!el.closest?.('.settings:not(.hidden)'));
  document.addEventListener('keydown',e=>{
    if((e.key!=='Backspace'&&e.key!=='Delete')||e.ctrlKey||e.metaKey||e.altKey||e.defaultPrevented)return;
    if(typingInto(document.activeElement)||inPinyinInputMode()||inEnglishMode()||!focusSource())return;
    e.preventDefault();
    const sel=window.getSelection();
    if(sel.rangeCount&&!sel.isCollapsed&&source.contains(sel.getRangeAt(0).commonAncestorContainer)){sel.getRangeAt(0).deleteContents();queueRender();return;}
    caretAtEnd(source);deleteLastCharacter();
  });
  document.addEventListener('paste',e=>{
    if(e.defaultPrevented||typingInto(document.activeElement)||inPinyinInputMode()||inEnglishMode())return;
    const text=cleanPasted((e.clipboardData||window.clipboardData).getData('text/plain'));
    if(!text||!focusSource())return;
    e.preventDefault();caretAtEnd(source);
    const sel=window.getSelection(),range=sel.getRangeAt(0),node=document.createTextNode(text);
    range.insertNode(node);range.setStartAfter(node);range.collapse(true);sel.removeAllRanges();sel.addRange(range);
    queueRender();
  });
  const inPinyinInputMode=()=>document.querySelector('main').classList.contains('pinyin-input-mode');
  function activeChineseText(){return extractPlainText(source);}
  function computeParts() {
    const text=activeChineseText();
    const english=inPinyinInputMode()?(translationCache.get(text.trim())||''):translatable(text).map(s=>translationCache.get(s)).filter(Boolean).join(' ');
    return { hanzi:text, pinyin:fullPinyin(text), english };
  }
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
    source.contentEditable=String(hanziOn);
    source.dataset.placeholder=hanziOn?'':t('Turn on 汉字 to type');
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
  function setAnnotateLabel(annotated) {setSwitch($('annotate'),!!annotated||autoAnnotate);}
  async function pageAnnotated() {return !!(await send({type:'GET_STATE'}))?.annotated;}
  async function syncAnnotateLabel() {const state=await send({type:'GET_STATE'});if(state)setAnnotateLabel(!!state.annotated);}
  async function removeAnnotations() {
    await send({type:'REMOVE_ANNOTATIONS'},2500,true);
    setAnnotateLabel(false);
    if(/^(Annotated \d|No Chinese text found)/.test(status.dataset.k||''))setStatus('');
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
  // ---- why the page has no pinyin, and what the person can do instead (popup_page_unavailable: reason + page_kind, never the URL) ----
  const DEMO_URL='https://pinyinconvert.com/welcome/#usage';
  const PDF_VIEWER='chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';
  const isStore=u=>u.hostname==='chromewebstore.google.com'||(u.hostname==='chrome.google.com'&&u.pathname.startsWith('/webstore'))||(u.hostname==='microsoftedge.microsoft.com'&&u.pathname.startsWith('/addons'))||u.hostname==='addons.mozilla.org';
  function pageKind(url){
    if(!url)return 'other';
    if(url.startsWith(PDF_VIEWER))return 'pdf';
    let u;try{u=new URL(url);}catch{return 'other';}
    if(/^https?:$/.test(u.protocol))return isStore(u)?'store':/\.pdf$/i.test(u.pathname)?'pdf':'web';
    if(u.protocol==='file:')return /\.pdf$/i.test(u.pathname)?'pdf':'file';
    if(/^(chrome|edge|brave|opera|vivaldi|about|chrome-search):$/.test(u.protocol))return /newtab|new-tab-page|local-ntp|startpage|speeddial|^about:(home|blank)$/i.test(url)?'newtab':'browser_internal';
    if(/-extension:$|^extension:$/.test(u.protocol))return 'extension';
    return 'other';
  }
  // what chrome.scripting said when it could not start on the page
  function scriptFailure(error){
    const m=String(error?.message||error||'');
    if(/extensions gallery|webstore|microsoftedge\.microsoft\.com\/addons/i.test(m))return 'store_page';
    if(/ExtensionsSettings policy/i.test(m))return 'policy_blocked';
    if(/Frame with ID \d+ was removed|No tab with id/i.test(m))return 'navigating';
    if(/showing error page/i.test(m))return 'error_page';
    return 'unknown';
  }
  const S=text=>text;   // marks a text that is translated when it is shown (tests/i18n.test.js finds it)
  const isFirefox=/Firefox\//.test(navigator.userAgent);
  const pageNote=$('page-note');
  function hidePageNote(){if(!pageNote)return;pageNote.classList.add('hidden');pageNote.replaceChildren();delete pageNote.dataset.reason;}
  function showPageNote(reason,text,buttons=[]){
    if(!pageNote){setStatus(text);return;}
    const words=document.createElement('p');words.dataset.k=text;words.textContent=t(text);
    const row=document.createElement('div');row.className='page-note-actions';
    for(const b of buttons){const button=document.createElement('button');button.type='button';button.className=b.big?'page-note-big':'page-note-link';button.dataset.k=b.label;button.textContent=t(b.label);button.onclick=b.run;row.append(button);}
    pageNote.replaceChildren(words,...(buttons.length?[row]:[]));pageNote.dataset.reason=reason;pageNote.classList.remove('hidden');
  }
  const openDemo=from=>()=>{metric('popup_demo_opened',{from});chrome.tabs.create({url:DEMO_URL});if(!PANEL)window.close();};
  // after the reload content.js asks the background for this action and annotates the page by itself (background.js: CONTENT_READY)
  async function reloadPage(){
    const id=tab?.id;if(!id)return;
    metric('popup_reload_clicked',{domain});
    try{await chrome.runtime.sendMessage({type:'RELOAD_ACTION',tabId:id,action:'annotate'});}catch{}
    try{await chrome.tabs.reload(id);}catch{}
    if(!PANEL)window.close();else showPageNote('reloading',S('Opening…'));
  }
  function explain(kind,reason){
    if(kind==='newtab'||kind==='browser_internal'||kind==='extension'||kind==='other'){
      showPageNote('restricted',S('Type or paste Chinese above to see its pinyin.'),[{label:S('Try it on a page with Chinese text'),run:openDemo('restricted')}]);
      focusSource();return;
    }
    if(kind==='pdf'){showPageNote('pdf',S('Pinyin does not work inside PDF files yet. Copy the text into the field above.'));focusSource();return;}
    if(kind==='file'){
      if(isFirefox)showPageNote('file',S('Pinyin cannot be added to files on your computer in this browser. Copy the text into the field above.'));
      else showPageNote('file',S('To add pinyin to files on your computer, allow access to file URLs in the extension settings.'),[{label:S('Open extension settings'),run:()=>{metric('popup_file_settings_opened');chrome.tabs.create({url:'chrome://extensions/?id='+chrome.runtime.id});}}]);
      focusSource();return;
    }
    if(reason==='store_page'){showPageNote(reason,S('Extensions cannot work on store pages. Open any site with Chinese text, or paste text in the field above.'),[{label:S('Open a sample page'),run:openDemo('store')}]);focusSource();return;}
    if(reason==='policy_blocked'){showPageNote(reason,S('Your organization does not allow extensions on this site. Paste the text in the field above.'));focusSource();return;}
    if(reason==='error_page'){showPageNote(reason,S('The page did not load. Open it again.'));return;}
    showPageNote(reason||'unknown',S('This page is not connected yet.'),[{label:S('Reload the page'),big:true,run:reloadPage}]);
  }
  // → { ok: true } or { ok: false, reason }; a tab that is still navigating gets one more try
  async function recoverScript(retried=false) {
    if(!tab?.id)return {ok:false,reason:'restricted_page'};
    const kind=pageKind(tab.url);
    if(kind==='store')return {ok:false,reason:'store_page'};
    if(kind==='file'){let allowed=false;try{allowed=!!(await chrome.extension?.isAllowedFileSchemeAccess?.());}catch{}if(!allowed)return {ok:false,reason:'restricted_page'};}
    else if(kind!=='web')return {ok:false,reason:'restricted_page'};
    const ping=await send({type:'PING'},3500); if(ping?.alive)return {ok:true};
    try {
      // A same-version extension reload can leave the old isolated-world marker in the tab.
      // Clear it before reinjecting, otherwise content.js may mistake the stale copy for a live one.
      await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>{try{window.__ctpContentTeardown?.();}catch{}delete window.__ctpContentLoaded;delete window.__ctpContentVersion;}});
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:['lib/pinyin-pro.js','lib/zhuyin.js','lib/readings.js','lib/readings-hsk.js','lib/lexicon.js','lib/line-overlay.js','ocr-overlay.js','content.js','selection-icon.js','mini-tool.js']});
      const alive=!!(await send({type:'PING'},4000))?.alive;
      if(alive)metric('content_script_recovered',{domain,retried});
      else metric('content_script_recovery_failed',{reason:'no_answer',kind:'unknown',retried});
      return alive?{ok:true}:{ok:false,reason:'unknown'};
    }catch(e){
      const reason=scriptFailure(e);
      metric('content_script_recovery_failed',{reason:e.message?.slice(0,80),kind:reason,retried});
      if(reason==='navigating'&&!retried){
        await new Promise(r=>setTimeout(r,600));
        try{const fresh=await chrome.tabs.get(tab.id);if(fresh)tab=fresh;}catch{}
        return recoverScript(true);
      }
      return {ok:false,reason:reason==='navigating'?'unknown':reason};
    }
  }
  async function loadTab(preferredTabId=null) {
    const all=await chrome.storage.sync.get(['pinyinFormat','autoAnnotate','autoVideo','selectionIcon','translationDefault','popupTextSizes','pagePinyinSize','videoPinyinSize','sandhi','toneColors','listenSpeed']);
    format=all.pinyinFormat||'symbol';autoAnnotate=!!all.autoAnnotate;sandhi=all.sandhi!==false;toneColors=all.toneColors!==false;listenSpeed=[1,0.75,0.5].includes(all.listenSpeed)?all.listenSpeed:1;
    setSwitch($('sandhi'),sandhi);setSwitch($('tone-colors'),toneColors);document.documentElement.classList.toggle('tone-colors',toneColors);
    document.querySelectorAll('[data-speed]').forEach(b=>b.classList.toggle('active',+b.dataset.speed===listenSpeed));translationDefault=all.translationDefault!==false;
    for(const name of Object.keys(popupTextSizes))popupTextSizes[name]=clampSize(name,all.popupTextSizes?.[name]??popupTextSizes[name]);
    pagePinyinSize=clampSize('pagePinyin',all.pagePinyinSize??pagePinyinSize);
    videoPinyinSize=clampSize('videoPinyin',all.videoPinyinSize??videoPinyinSize);applyPopupTextSizes();
    document.querySelectorAll('[data-format]').forEach(b=>b.classList.toggle('active',b.dataset.format===format));
    setSwitch($('annotate'),autoAnnotate);setSwitch($('subtitles'),!!all.autoVideo);setSwitch($('selection-icon'),all.selectionIcon!==false);setSwitch($('translation-toggle'),translationDefault);

    tab=null;
    if(Number.isInteger(preferredTabId)&&typeof chrome.tabs.get==='function'){
      try{tab=await chrome.tabs.get(preferredTabId);}catch{}
    }
    if(!tab){const tabs=await chrome.tabs.query({active:true,currentWindow:true});tab=tabs[0]||null;}
    hidePageNote();
    const kind=pageKind(tab?.url);
    domain='';try{if(/^https?:/.test(tab?.url||''))domain=new URL(tab.url).hostname;}catch{}
    const result=await recoverScript();
    if(result.ok){await syncAnnotateLabel();return true;}
    explain(kind,result.reason);
    metric('popup_page_unavailable',{reason:result.reason,page_kind:kind,...(kind==='web'?{domain}:{})});
    return false;
  }
  // ---- Listen and dictation: local speech (speech/boot.js, same kit as the HSK Tutor site) ----
  // The browser's own voice speaks at once; the premium voice (Matcha, ~93 MB) downloads in the background — the plate at the
  // bottom right shows how much is left and has a Pause button — and is used from the next sentence and the next time.
  // Dictation: the press asks for the microphone, the browser's recognition listens now and the x-asr model (~169 MB) downloads
  // in the background. Nothing leaves the device.
  const speech=()=>self.CTPSpeech||null;
  // The voices are packaged with the extension: nothing is downloaded. A small note shows only while the engine
  // starts (a moment) and, if it cannot start on this device, says so in words — the voice of the browser keeps working.
  const modelNote=$('model-note');
  const MODEL_NAMES={tts:'Offline voice'};
  let modelWatching=false;
  // A model that is coming (translation, text in pictures, the voice Xiao Ya): its progress is in storage.local.modelProgress,
  // whichever page or worker is downloading it (lib/model-store.js).
  let modelProgress=null;
  const MODEL_LABELS={'Chinese → English translation':1,'English → Chinese translation':1,'Text in pictures':1,'Voice Xiao Ya (Chinese)':1};
  const modelLabel=name=>MODEL_LABELS[name]?t(name):name;
  function drawModelNote(state) {
    const rows=[];let bad=false;
    const mp=modelProgress;
    if(mp&&mp.state==='downloading'&&mp.total)rows.push({text:t('Downloading {name}… {percent}%',{name:modelLabel(mp.name),percent:Math.min(99,Math.floor(100*mp.loaded/mp.total))})});
    else if(mp&&mp.state==='failed'&&Date.now()-mp.ts<20000){bad=true;rows.push({text:t('Could not download {name}. Check the connection and try again.',{name:modelLabel(mp.name)})});}
    for(const key of ['tts']){
      const item=state&&state[key];if(!item)continue;
      // starting is not shown: the voice loads quietly; only a failure is worth a line
      if(item.phase==='failed'){bad=true;rows.push({text:t('{name} could not start on this device — the browser one is used. Click to try again.',{name:t(MODEL_NAMES[key])}),key});}
    }
    modelNote.replaceChildren();
    modelNote.classList.toggle('hidden',!rows.length);modelNote.classList.toggle('bad',bad);
    for(const row of rows){const line=document.createElement('div');line.textContent=row.text;if(row.key)line.dataset.retry=row.key;modelNote.appendChild(line);}
  }
  function watchModels() {
    const kit=speech();if(modelWatching||!kit||typeof kit.subscribe!=='function')return;
    modelWatching=true;
    kit.subscribe(drawModelNote);
    modelNote.addEventListener('click',event=>{const row=event.target.closest('[data-retry]');if(row&&kit.retry)kit.retry(row.dataset.retry);});
    drawModelNote(kit.getState());
  }
  self.addEventListener('ctp-speech-ready',watchModels);
  const showProgress=value=>{modelProgress=value||null;try{drawModelNote(speech()?speech().getState():null);}catch{}};
  try{chrome.storage.local.get('modelProgress').then(r=>showProgress(r.modelProgress));chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.modelProgress)showProgress(changes.modelProgress.newValue);});}catch{}
  if(speech())watchModels();
  let speaking=false, dictation=null, browserVoice=null;
  let serverVoice=null;
  function stopBrowserVoice(){if(serverVoice){serverVoice.stop();serverVoice=null;}if(browserVoice){browserVoice.stopped=true;if(typeof speechSynthesis?.cancel==='function')speechSynthesis.cancel();}}
  // ---- the voice: Xiao Ya (packaged, offline) for Chinese, or any voice the device has (lib/voices.js); English is always read by a voice of the device ----
  let listenVoice='browser', stopRequested=false;
  async function populateVoices() {
    const select=$('voice-select');if(!select||!self.CTPVoices)return;
    try{listenVoice=(await chrome.storage.local.get('listenVoice')).listenVoice||'browser';}catch{}
    const kept=!!(self.CTPModels&&await self.CTPModels.has('voice-xiaoya'));
    const add=(parent,value,label)=>{const option=document.createElement('option');option.value=value;option.textContent=label;parent.appendChild(option);};
    select.replaceChildren();
    add(select,'browser',t('Best voice of this device'));
    const voices=await CTPVoices.chinese();
    if(voices.length){const group=document.createElement('optgroup');group.label=t('Voices of this device');voices.forEach(voice=>add(group,voice.uri,`${voice.name} (${voice.lang}${voice.local?'':', '+t('online')})`));select.appendChild(group);}
    add(select,'xiaoya',kept?t('Xiao Ya (offline)'):t('Xiao Ya (offline, {size} MB download)',{size:20}));
    select.value=[...select.options].some(option=>option.value===listenVoice)?listenVoice:'browser';
    listenVoice=select.value;   // a voice this computer does not have is not used: the best voice of the device is
  }
  $('voice-select')&&$('voice-select').addEventListener('change',async()=>{
    listenVoice=$('voice-select').value;
    let downloaded=false;
    if(listenVoice==='xiaoya'&&self.CTPModels&&!(await self.CTPModels.has('voice-xiaoya'))){
      // chosen for the first time: download it now (once), the note shows how far it is
      try{await self.CTPModels.ensure('voice-xiaoya');downloaded=true;metric('model_downloaded',{model:'voice-xiaoya'});}
      catch{listenVoice='browser';$('voice-select').value='browser';metric('model_download_failed',{model:'voice-xiaoya'});}
    }
    try{await chrome.storage.local.set({listenVoice});}catch{}
    metric('listen_voice_changed',{choice:listenVoice==='xiaoya'||listenVoice==='browser'?listenVoice:'device_voice'});
    if(downloaded)populateVoices().catch(()=>{});
  });
  populateVoices().catch(()=>{});
  // the server's voice; if the server cannot answer either (offline, daily limit), the voice of this device still reads it
  async function playServerVoice(text,deviceTried=false){
    const playing=serverVoice=self.CTPCloud.speak(text,{rate:listenSpeed});
    try{await playing.done;}
    catch(error){
      if(stopRequested)return;
      metric('server_voice_failed',{reason:String(error&&(error.status||error.code||error.message)||'error'),device_tried:deviceTried});
      if(deviceTried||!('speechSynthesis' in window))throw error;
      await playBrowserVoice(text,'zh',true);
    }
    finally{if(serverVoice===playing)serverVoice=null;}
  }
  async function playBrowserVoice(text,lang='zh',noServer=false){
    if(!('speechSynthesis' in window))throw new Error('Browser voice is not available on this device.');
    const portions=CTPText.splitForSpeech(text);const session={stopped:false};browserVoice=session;
    let voice=null;
    try{if(self.CTPVoices)voice=await CTPVoices.pick(lang,lang==='zh'&&listenVoice!=='xiaoya'&&listenVoice!=='browser'?listenVoice:null);}catch{}
    const fallback=lang==='zh'&&self.CTPCloud&&!noServer;
    let index=0;
    try{
      for(;index<portions.length&&!session.stopped;index++){
        await new Promise((resolve,reject)=>{
          const utterance=new SpeechSynthesisUtterance(portions[index]);utterance.lang=voice?voice.lang:(lang==='zh'?'zh-CN':'en-US');if(voice)utterance.voice=voice;utterance.rate=listenSpeed;
          // a voice that never starts raises no error: after a few seconds it counts as broken
          const watchdog=fallback?setTimeout(()=>{reject(new Error('Browser voice did not start'));speechSynthesis.cancel();},4000):0;
          utterance.onstart=()=>clearTimeout(watchdog);
          utterance.onend=()=>{clearTimeout(watchdog);resolve();};utterance.onerror=event=>{clearTimeout(watchdog);reject(new Error(event.error||'Browser voice failed'));};
          speechSynthesis.speak(utterance);
        });
      }
    }catch(error){
      if(!fallback||session.stopped)throw error;
      metric('browser_voice_failed',{reason:error.message});
      await playServerVoice(portions.slice(index).join(''),true);
    }finally{if(browserVoice===session)browserVoice=null;}
  }
  function setListening(on) {
    const button=$('listen');
    button.classList.toggle('on',on);button.setAttribute('aria-pressed',String(on));
    button.firstChild.textContent=on?'■':'🔊';button.querySelector('span').textContent=t(on?'Stop':'Listen');
  }
  async function play(text) {
    if(speaking){stopRequested=true;speech()?.stop();stopBrowserVoice();return;}
    const spoken=String(text||'').trim();
    if(!CTPText.splitForSpeech(spoken).length){setStatus('Enter Chinese text first.',true);return;}
    metric('tts_requested',{length:spoken.length,speed:listenSpeed});
    speaking=true;stopRequested=false;setListening(true);setStatus('');
    try {
      const kit=speech();
      // Chinese and English runs of the text are read one after the other, each by its own voice.
      const parts=self.CTPVoices?CTPVoices.segments(spoken):[{lang:'zh',text:spoken}];
      let provider='browser',completed=true;
      // a device with no Chinese voice at all: Xiao Ya is downloaded (once) because the person asked to listen
      let noChineseVoice=false;
      try{noChineseVoice=listenVoice==='browser'&&!!kit&&(!self.CTPVoices||(await CTPVoices.chinese()).length===0);}catch{}
      for(const part of parts){
        if(stopRequested){completed=false;break;}
        let xiaoyaKept=true;
        if(self.CTPCloud&&(listenVoice==='xiaoya'||noChineseVoice)&&self.CTPModels){try{xiaoyaKept=await self.CTPModels.has('voice-xiaoya');}catch{}}
        if(part.lang==='zh'&&!xiaoyaKept){
          // the voice is not on the device yet: the server reads now, the download goes on for next time
          self.CTPCloud.keeper.keep('voice-xiaoya',()=>self.CTPModels.ensure('voice-xiaoya'));
          await playServerVoice(part.text);provider='server';
        }else if(part.lang==='zh'&&(listenVoice==='xiaoya'||noChineseVoice)&&kit){
          let done=false;
          try{done=await kit.speak(part.text,{speed:listenSpeed,lang:'zh-CN'});}catch(error){if(!self.CTPCloud)throw error;}
          provider=kit.ttsEngine==='local'?'xiao_ya':'browser';
          if(!done&&stopRequested){completed=false;break;}
          if(!done&&self.CTPCloud){await playServerVoice(part.text);provider='server';}
        }else{
          await playBrowserVoice(part.text,part.lang);provider='browser';
        }
      }
      metric('tts_played',{provider,completed,length:spoken.length});
    } catch(e) { setStatus(e.message||'Could not play audio',true);metric('tts_failed',{reason:e.message}); }
    finally { speaking=false;setListening(false); }
  }
  function setDictating(on){const b=$('dictate');b.classList.toggle('recording',on);b.setAttribute('aria-pressed',String(on));b.firstChild.textContent=on?'■':'🎙';b.querySelector('span').textContent=t(on?'Stop':'Dictate Chinese');}
  const MIC_MESSAGES={denied:'The microphone is blocked for this extension. Allow it in the page that just opened, then press Dictate again.',unavailable:'No microphone was found.',unsupported:'Dictation is not available in this browser.',network:'Dictation needs a moment: the voice recognition could not start.',nospeech:'Nothing was heard. Try again.'};
  async function micAllowed(){try{const state=await navigator.permissions.query({name:'microphone'});return state.state==='granted'?true:state.state==='denied'?false:null;}catch{return null;}}
  const addDictated=text=>{if(!text)return;const current=extractPlainText(source);source.textContent=current+text;scheduleRender();metric('dictation_text_added',{length:text.length});};
  // Chinese dictation uses the speech recognition of the browser (set to Mandarin) — the strongest available, and the one that needs no
  // download. The offline model of the speech kit is only the fallback for browsers without it.
  function startBrowserDictation(Recognition) {
    const recognition=new Recognition();
    recognition.lang='zh-CN';recognition.continuous=true;recognition.interimResults=true;recognition.maxAlternatives=1;
    let wanted=true;
    dictation={engine:'browser',stop:async()=>{wanted=false;try{recognition.stop();}catch{}return '';}};
    recognition.onresult=event=>{
      let interim='';
      for(let i=event.resultIndex;i<event.results.length;i++){const result=event.results[i];if(result.isFinal)addDictated(result[0].transcript);else interim+=result[0].transcript;}
      setStatus(interim?t('Listening…')+' '+interim:'Listening…');
    };
    recognition.onerror=event=>{
      if(event.error==='no-speech'||event.error==='aborted')return;
      wanted=false;
      if(event.error==='not-allowed'||event.error==='service-not-allowed'){chrome.tabs.create({url:chrome.runtime.getURL('mic-permission.html')});setStatus('Allow the microphone in the new tab, then press Dictate again.');}
      else if(event.error!=='audio-capture'&&self.CTPCloud){metric('dictation_failed',{reason:String(event.error),fallback:'server'});recognition.onend=null;startServerDictation();return;}
      else setStatus(MIC_MESSAGES[event.error==='audio-capture'?'unavailable':'network'],true);
      metric('dictation_failed',{reason:String(event.error)});
    };
    recognition.onend=()=>{if(wanted){try{recognition.start();}catch{wanted=false;}}if(!wanted){dictation=null;setDictating(false);}};
    setDictating(true);setStatus('Listening…');metric('dictation_started',{engine:'browser'});
    try{recognition.start();}catch(e){dictation=null;setDictating(false);setStatus(MIC_MESSAGES.network,true);}
  }
  // the recognition of the browser is missing or broken: record here, the server writes it down when the button is pressed again
  async function startServerDictation(){
    setDictating(true);setStatus('Listening…');metric('dictation_started',{engine:'server'});
    let ended=false;
    const handle=await self.CTPCloud.record({lang:'zh',onText:addDictated,
      onError:kind=>{setStatus(MIC_MESSAGES[kind]||'Dictation stopped.',true);metric('dictation_failed',{reason:'server_'+kind});},
      onEnd:()=>{ended=true;dictation=null;setDictating(false);if(status.dataset.k==='Listening…')setStatus('');}});
    if(handle&&!ended)dictation=handle;else setDictating(false);
  }
  async function toggleDictation(){
    if(dictation){const handle=dictation;dictation=null;try{await handle.stop();}catch{}setDictating(false);setStatus('');return;}
    // A popup closes when Chrome's permission bubble takes the focus, so the very first permission is asked in a tab of the extension.
    if((await micAllowed())!==true){chrome.tabs.create({url:chrome.runtime.getURL('mic-permission.html')});setStatus('Allow the microphone in the new tab, then press Dictate again.');metric('dictation_permission_page_opened');return;}
    const Recognition=self.SpeechRecognition||self.webkitSpeechRecognition;
    if(Recognition){startBrowserDictation(Recognition);return;}
    if(self.CTPCloud){await startServerDictation();return;}
    const kit=speech();
    if(!kit){setStatus('Dictation is not available in this browser.',true);return;}
    setDictating(true);setStatus('Listening…');metric('dictation_started',{engine:'local'});
    const handle=await kit.listen({lang:'zh',
      onPartial:text=>{if(text)setStatus(t('Listening…')+' '+text);},
      onFinal:text=>{addDictated(text);setStatus('Listening…');},
      onError:kind=>{setStatus(MIC_MESSAGES[kind]||'Dictation stopped.',true);metric('dictation_failed',{reason:String(kind)});},
      onEnd:()=>{dictation=null;setDictating(false);},
    });
    if(!handle){setDictating(false);return;}
    dictation=handle;
  }
  $('clear').onclick=async()=>{
    // In Pinyin → 汉字 or English → 汉字 the arrow goes back to the plain text view; in the plain view it clears the text.
    if(inPinyinInputMode()){metric('mode_back',{from:'pinyin_to_chinese'});await $('pinyin-input-toggle').onclick();return;}
    if(inEnglishMode()){metric('mode_back',{from:'english_to_chinese'});$('english-input').value='';setEnglishMode(false);source.focus();return;}
    modeBase='';source.replaceChildren();translationCache.clear();
    resetComposer();
    // Clearing means "start over", so bring the characters back — otherwise the field stays read-only.
    setSwitch($('hanzi-toggle'),true);applyEditability();
    scheduleRender();source.focus();metric('converter_cleared',{input_mode:inPinyinInputMode()?'pinyin_to_chinese':'chinese_to_pinyin'});
  };
  $('close').onclick=()=>window.close();
  $('settings-open').onclick=()=>{$('settings').classList.remove('hidden');metric('popup_settings_opened');};$('settings-close').onclick=()=>{$('settings').classList.add('hidden');metric('popup_settings_closed');};
  $('hanzi-toggle').onclick=()=>{if(inPinyinInputMode())return;const on=toggleLayer($('hanzi-toggle'));if(on===null)return;applyEditability();scheduleRender();metric('field_toggled',{field:'hanzi',on});};
  $('pinyin-toggle').onclick=()=>{const on=toggleLayer($('pinyin-toggle'));if(on===null)return;if(inPinyinInputMode())renderComposerDetails();else scheduleRender();metric('field_toggled',{field:'pinyin',on});};
  $('translation-toggle').onclick=async()=>{const on=toggleLayer($('translation-toggle'));if(on===null)return;translationDefault=on;await chrome.storage.sync.set({translationDefault:on});if(inPinyinInputMode())renderComposerDetails();else scheduleRender();metric('field_toggled',{field:'translation',on,persisted:true});};
  document.querySelectorAll('[data-format]').forEach(b=>b.onclick=async()=>{format=b.dataset.format;document.querySelectorAll('[data-format]').forEach(x=>x.classList.toggle('active',x===b));await chrome.storage.sync.set({pinyinFormat:format});await send({type:'SET_FORMAT',format});if(inPinyinInputMode())renderComposerDetails();else scheduleRender();metric('pinyin_format_changed',{format});});
  $('sandhi').onclick=async()=>{sandhi=!sandhi;setSwitch($('sandhi'),sandhi);await chrome.storage.sync.set({sandhi});await send({type:'SET_SANDHI',on:sandhi});if(inPinyinInputMode())renderComposerDetails();else scheduleRender();metric('sandhi_changed',{on:sandhi});};
  $('tone-colors').onclick=async()=>{toneColors=!toneColors;setSwitch($('tone-colors'),toneColors);document.documentElement.classList.toggle('tone-colors',toneColors);await chrome.storage.sync.set({toneColors});await send({type:'SET_TONE_COLORS',on:toneColors});metric('tone_colors_changed',{on:toneColors});};
  document.querySelectorAll('[data-speed]').forEach(b=>b.onclick=async()=>{listenSpeed=+b.dataset.speed;document.querySelectorAll('[data-speed]').forEach(x=>x.classList.toggle('active',x===b));await chrome.storage.sync.set({listenSpeed});metric('listen_speed_changed',{speed:listenSpeed});});
  document.querySelectorAll('[data-popup-size]').forEach(button=>button.onclick=()=>changePopupTextSize(button.dataset.popupSize,+button.dataset.delta));
  $('page-pinyin-decrease').onclick=()=>changePagePinyinSize(-1);$('page-pinyin-increase').onclick=()=>changePagePinyinSize(1);
  $('video-pinyin-decrease').onclick=()=>changeVideoPinyinSize(-1);$('video-pinyin-increase').onclick=()=>changeVideoPinyinSize(1);
  $('selection-icon').onclick=async()=>{const on=!$('selection-icon').classList.contains('on');setSwitch($('selection-icon'),on);await chrome.storage.sync.set({selectionIcon:on});metric('selection_icon_changed',{on});};
  // ---- Pinyin → 汉字: type pinyin in any notation, get characters, insert them into the editor ----
  // The engine reads tone marks, tone numbers or no tones (ni3 hao3 · nǐ hǎo · nihao). Every word
  // it picks can be swapped for another candidate, or split into its syllables (a name like
  // "li ming" is not the word 黎明), before the text goes in — where the editor's caret last was,
  // or at the end.
  const CANDIDATES_SHOWN=10;  // keys 1–9 and 0 pick a candidate of the current page; ‹ › (or - and =) turn the pages
  let imeLoading=null, composed=null, picks={}, activeStart=null, pageFrom=null, breaks=[], lastPinyin='', composerRenderToken=0,composerTranslationTimer=null,composerInputMetricTimer=null;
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
    if(!words.some(w=>w.start===activeStart)){activeStart=words.length?words[0].start:null;pageFrom=null;}   // candidates are for the first word that is not typed out yet
    lastPinyin=value;
    drawComposer();
  }
  // What is composed goes into the editor as it is composed, after the text that was there when the mode was switched on, so the
  // result is ordinary Chinese text: copy, Listen, export and the pinyin layers all work on it, and it stays when the mode is switched off.
  let modeBase='';
  function mirrorToEditor(text) {
    if(!inPinyinInputMode())return;
    const next=modeBase+text;
    if(extractPlainText(source)!==next){source.textContent=next;scheduleRender();}
  }
  function drawComposer() {
    const preview=$('pinyin-preview'), candidates=$('pinyin-candidates');
    preview.replaceChildren();candidates.replaceChildren();
    const text=composedText();
    mirrorToEditor(text);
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
    const cands=activeCandidates(part), from=shownFrom(),chosenEnd=part.start+part.raw.length;
    const chip=(label,className)=>{const button=document.createElement('button');button.type='button';button.className='cand '+className;button.textContent=label;candidates.appendChild(button);return button;};
    if(cands.length>1||(cands.length===1&&cands[0].text!==part.raw)){
      if(from>0){const back=chip('‹','more');back.dataset.page='-1';back.title=t('Earlier candidates (- or PageUp)');}
      cands.slice(from,from+CANDIDATES_SHOWN).forEach((cand,i)=>{
        const button=chip(cand.text,cand.text===current&&cand.end===chosenEnd?'active':'');
        button.dataset.index=String(from+i);button.dataset.n=String((i+1)%10);
        if(cand.end<chosenEnd)button.title=part.raw.slice(0,cand.end-part.start);
      });
      if(from+CANDIDATES_SHOWN<cands.length){const more=chip('›','more');more.dataset.page='1';more.title=t('More candidates (= or PageDown)');}
    }
    if(part.splits){const split=chip(t('Split'),'split');split.dataset.split='1';split.title=t('Convert each syllable on its own');}
  }
  // What can be typed for the letters of the highlighted word: the words for those letters first, then every shorter or longer word
  // that starts there, down to single characters (PinyinIME.candidates). Ten are shown at a time, with the keys 1–9 and 0.
  let candidateCache=null;
  function activeCandidates(part) {
    const value=$('pinyin-input').value,key=value+'|'+breaks.join(',')+'|'+part.start;
    if(candidateCache&&candidateCache.key===key)return candidateCache.list;
    let list=[];
    try{list=PinyinIME.candidates(value,{breaks},part.start,part.start+part.raw.length);}catch{}
    if(!list.length)list=part.alts.map(text=>({text,end:part.start+part.raw.length}));
    candidateCache={key,list};
    return list;
  }
  const hasManyCandidates=()=>{const part=activePart();return !!part&&activeCandidates(part).length>CANDIDATES_SHOWN;};
  function shownFrom() { return pageFrom||0; }
  function turnCandidatePage(step) {
    const part=activePart();if(!part)return;
    const total=activeCandidates(part).length;if(total<=CANDIDATES_SHOWN)return;
    const pages=Math.ceil(total/CANDIDATES_SHOWN), now=Math.floor(shownFrom()/CANDIDATES_SHOWN);
    pageFrom=((now+step+pages)%pages)*CANDIDATES_SHOWN;drawComposer();
  }
  // A candidate chosen with a key (or a click on a number) is typed into the editor, the letters it stood for leave the box and
  // the rest of what was typed stays, so a whole text can be written word after word: type pinyin, press 1…9, keep typing.
  function commitThrough(part,text,end) {
    const value=$('pinyin-input').value;
    const typed=composed.parts.filter(p=>p.start<part.start).map(pickedText).join('')+text;
    const consumed=end===undefined?part.start+part.raw.length:end;   // a shorter candidate leaves the rest of the letters to be converted
    modeBase+=typed;
    $('pinyin-input').value=value.slice(consumed).replace(/^[\s']+/,'');
    picks={};breaks=[];activeStart=null;pageFrom=null;
    convertComposer();
    metric('pinyin_input_candidate_committed');
  }
  function commitAll() {
    if(!composed)return;
    modeBase+=composedText();
    $('pinyin-input').value='';picks={};breaks=[];activeStart=null;pageFrom=null;
    convertComposer();
  }
  function pickByNumber(n) {
    const part=activePart();if(!part)return false;
    const cand=activeCandidates(part)[shownFrom()+n-1];
    if(!cand)return false;
    commitThrough(part,cand.text,cand.end);return true;
  }
  function renderComposerDetails(text=composedText()) {
    const pinyin=$('composer-pinyin'),english=$('composer-english');
    pinyin.textContent=text&&$('pinyin-toggle').classList.contains('on')?fullPinyin(text):'';
    const showEnglish=!!text&&$('translation-toggle').classList.contains('on');
    english.textContent=showEnglish?(translationCache.has(text.trim())?(translationCache.get(text.trim())||t('English translation unavailable')):t('Translating…')):'';
    clearTimeout(composerTranslationTimer);
    if(!showEnglish||translationCache.has(text.trim()))return;
    const token=++composerRenderToken,key=text.trim();
    composerTranslationTimer=setTimeout(async()=>{
      const started=performance.now();metric('translation_requested',{length:key.length,sentence_count:1,input_mode:'pinyin_to_chinese'});
      let lastProgress=-10;
      const result=await CTPTranslator.translate(key,progress=>{if(Number.isFinite(progress)&&progress-lastProgress>=10){lastProgress=progress;metric('translation_download_progress',{progress,input_mode:'pinyin_to_chinese'});}}).catch(()=>({text:null,method:'error'}));
      if(token!==composerRenderToken||key!==composedText().trim())return;
      translationCache.set(key,result.text||null);
      english.textContent=result.text||t('English translation unavailable');
      metric('translation_result',{length:key.length,sentence_count:1,success_count:result.text?1:0,methods:[result.method||'unknown'],method:result.method||'unknown',duration_ms:Math.round(performance.now()-started),input_mode:'pinyin_to_chinese'});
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
  $('pinyin-candidates').addEventListener('click',e=>{const button=e.target.closest('.cand');if(!button)return;if(button.dataset.split)splitActive();else if(button.dataset.page)turnCandidatePage(+button.dataset.page);else{const part=activePart(),cand=part&&activeCandidates(part)[+button.dataset.index];if(cand)commitThrough(part,cand.text,cand.end);}});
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
    if(e.metaKey||e.ctrlKey||e.altKey){/* shortcuts are not typing */}
    else if(/^[0-9]$/.test(e.key)){
      e.preventDefault();
      if($('pinyin-input').value.trim()){if(!pickByNumber(e.key==='0'?10:+e.key))/* no such candidate: nothing happens */;}
      else{modeBase+=e.key;mirrorToEditor('');}   // nothing typed yet: the digit itself goes into the text
    }
    else if(e.key==='Enter'){e.preventDefault();commitAll();}
    else if((e.key==='='||e.key==='PageDown')&&hasManyCandidates()){e.preventDefault();turnCandidatePage(1);}
    else if((e.key==='-'||e.key==='PageUp')&&hasManyCandidates()){e.preventDefault();turnCandidatePage(-1);}
    else if(e.key==='Escape'&&$('pinyin-input').value){e.preventDefault();resetComposer();}
    else if((e.key==='ArrowDown'||e.key==='ArrowUp')&&activePart()&&activePart().alts.length>1){
      e.preventDefault();   // ↓/↑ step through the candidates of the highlighted word
      const part=activePart(), now=part.alts.indexOf(pickedText(part));
      pickCandidate(part.alts[(now+(e.key==='ArrowDown'?1:-1)+part.alts.length)%part.alts.length]);
    }
  });
  $('pinyin-input-toggle').onclick=async()=>{
    const button=$('pinyin-input-toggle'), on=button.getAttribute('aria-pressed')!=='true';
    if(on&&inEnglishMode())setEnglishMode(false);
    if(on){modeBase=extractPlainText(source);$('pinyin-input').value='';picks={};breaks=[];activeStart=null;}
    setSwitch(button,on);$('pinyin-input-panel').classList.toggle('hidden',!on);document.querySelector('main').classList.toggle('pinyin-input-mode',on);
    source.setAttribute('aria-hidden','false');$('hanzi-toggle').disabled=on;if(on)setSwitch($('hanzi-toggle'),true);applyEditability();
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
  // ---- export: copy as HTML (ruby), Word, print / PDF ----
  const exportMenu=$('export-menu');
  const closeExport=()=>{exportMenu.classList.add('hidden');$('export-open').setAttribute('aria-expanded','false');};
  $('export-open').onclick=()=>{const open=exportMenu.classList.contains('hidden');exportMenu.classList.toggle('hidden',!open);$('export-open').setAttribute('aria-expanded',String(open));};
  document.addEventListener('click',e=>{if(!e.target.closest('#export-menu,#export-open'))closeExport();});
  const englishFor=line=>translatable(line).map(sentence=>translationCache.get(sentence)).filter(Boolean).join(' ');
  const download=(name,type,content)=>{
    const url=URL.createObjectURL(new Blob([content],{type}));
    const link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  };
  exportMenu.querySelectorAll('[data-export]').forEach(button=>button.onclick=async()=>{
    closeExport();
    const text=activeChineseText().trim();
    if(!text){setStatus('Enter Chinese text first.',true);return;}
    const kind=button.dataset.export,options=pinyinOptions();
    try{
      if(kind==='html'){
        const html=CTPExport.rubyHtml(text,options);
        try{await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([html],{type:'text/html'}),'text/plain':new Blob([html],{type:'text/plain'})})]);}
        catch{await navigator.clipboard.writeText(html);}
        setStatus('Copied with pinyin as HTML');
      }else{
        await loadEnglishData();                       // the dictionary that gives the meanings of the words
        const data=CTPExport.study(text,{...options,toneType:options.toneType==='zhuyin'?'symbol':options.toneType},{english:englishFor,meaning:word=>CTPEnglish.isBuilt()?CTPEnglish.meaning(word):''});
        if(kind==='word'){download('chinese-study-sheet.doc','application/msword','﻿'+CTPExport.studyWord(data));setStatus('Downloaded');}
        else if(kind==='csv'){
          if(!data.words.some(w=>w.meaning)){setStatus('No dictionary words were found in this text.',true);return;}
          download('chinese-words.csv','text/csv;charset=utf-8',CTPExport.wordsCsv(data));setStatus('Downloaded');
        }else{
          await chrome.storage.local.set({printJob:CTPExport.studyHtml(data)});
          chrome.tabs.create({url:chrome.runtime.getURL('print.html')});
        }
      }
      metric('export_requested',{format:kind,length:text.length});
    }catch(e){setStatus(t('Could not export: {message}',{message:e.message||e}),true);}
  });
  // ---- English → 汉字: type an English word or phrase, pick the Chinese (glossary + common phrases of the site, on this device) ----
  const inEnglishMode=()=>document.querySelector('main').classList.contains('english-input-mode');
  let englishData=null;
  function loadEnglishData() {
    if(englishData)return englishData;
    const add=src=>new Promise(resolve=>{if(src==='lib/hsk-words.js'&&self.CTP_HSK)return resolve();const script=document.createElement('script');script.src=src;script.onload=resolve;script.onerror=resolve;document.head.appendChild(script);});
    englishData=Promise.all([add('lib/gloss.js'),add('lib/phrases.js'),add('lib/hsk-words.js')]).then(()=>{if(self.CTP_GLOSS&&!CTPEnglish.isBuilt())CTPEnglish.build(self.CTP_GLOSS);});
    return englishData;
  }
  function setEnglishMode(on) {
    setSwitch($('english-input-toggle'),on);
    $('english-input-panel').classList.toggle('hidden',!on);
    document.querySelector('main').classList.toggle('english-input-mode',on);
    if(on){loadEnglishData().then(drawEnglish);$('english-input').focus();}
  }
  // Whole sentences go through the translation engine packaged with the extension (translate/), then the translator of the browser (Chrome 138+); words and common phrases come from the glossary.
  let englishToChinese=null,englishToChineseFailed=false;
  async function translateToChinese(text) {
    const cloud=self.CTPCloud;
    if(!cloud||String(text).length>2000)return deviceTranslateToChinese(text);
    const localOk=!!(self.CTPLocalMT&&self.CTPLocalMT.available());
    let kept=false;try{kept=localOk&&await self.CTPLocalMT.ready('en','zh');}catch{}
    try{return (await cloud.run({feature:'translate',ready:()=>kept||('Translator' in self&&!englishToChineseFailed),
      warm:localOk&&!kept&&!('Translator' in self)&&self.CTPModels?['translate-enzh',()=>self.CTPModels.ensure('translate-enzh')]:null,
      local:async()=>{const out=await deviceTranslateToChinese(text);if(!out)throw new Error('unavailable');return out;},
      remote:stop=>cloud.api.translate(String(text),'en',stop)})).value;}catch{return null;}
  }
  async function deviceTranslateToChinese(text) {
    // the model that is already on the device, then the translator of the browser; only without both the model is downloaded (once)
    const localOk=!!(self.CTPLocalMT&&self.CTPLocalMT.available());
    const localKept=localOk&&await self.CTPLocalMT.ready('en','zh');
    if(localKept){try{const local=await self.CTPLocalMT.translate(text,'en','zh');if(local)return local;}catch{}}
    const viaBrowser=async()=>{
      if(!('Translator' in self)||englishToChineseFailed)return null;
      try{
        if(!englishToChinese){
          const available=await Translator.availability({sourceLanguage:'en',targetLanguage:'zh'});
          if(available==='no'||available==='unavailable'){englishToChineseFailed=true;return null;}
          englishToChinese=await Translator.create({sourceLanguage:'en',targetLanguage:'zh'});
        }
        return await englishToChinese.translate(text);
      }catch{englishToChineseFailed=true;return null;}
    };
    const viaBrowserResult=await viaBrowser();
    if(viaBrowserResult)return viaBrowserResult;
    if(localOk&&!localKept){try{const local=await self.CTPLocalMT.translate(text,'en','zh');if(local)return local;}catch{}}
    return null;
  }
  let englishToken=0;
  function addEnglishRow(box,chinese,meaning,sentence) {
    const row=document.createElement('button');row.className='en-result'+(sentence?' sentence':'');row.type='button';
    const zh=document.createElement('span');zh.className='zh';zh.textContent=chinese;
    const py=document.createElement('span');py.className='py';py.textContent=CTPText.pinyinLine(chinese,pinyinOptions());
    const mean=document.createElement('span');mean.className='mean';mean.textContent=meaning;
    row.append(zh,py,mean);
    row.onclick=()=>{
      const current=extractPlainText(source);
      source.textContent=current?current+(sentence?'\n':'')+chinese:chinese;
      $('english-input').value='';box.replaceChildren();scheduleRender();$('english-input').focus();
      metric('english_word_picked',{length:chinese.length,sentence:!!sentence});
    };
    box.appendChild(row);return row;
  }
  async function drawEnglish() {
    const box=$('english-results'),value=$('english-input').value.trim(),token=++englishToken;
    box.replaceChildren();
    if(!value||!CTPEnglish.isBuilt())return;
    const words=CTPEnglish.lookup(value,{phrases:self.CTP_PHRASES,level:w=>(self.CTP_HSK&&self.CTP_HSK[w])||0,cost:w=>{const m=self.CTPReadings&&CTPReadings.isLoaded()&&CTPReadings.lexiconEntries().get(w);return m?m.cost:420;},limit:10});
    const sentence=/\s\S+\s|[.!?,]\s*$/.test(value+' ')||value.split(/\s+/).length>=3;
    if(sentence){
      const translated=await translateToChinese(value);
      if(token!==englishToken)return;
      if(translated&&/[㐀-鿿]/.test(translated))addEnglishRow(box,translated.trim(),t('Translation of the whole text'),true);
      else if(!words.length){const note=document.createElement('div');note.className='english-empty';note.textContent=t('Whole sentences need the translator built into Chrome (version 138 or newer). Single words work everywhere.');box.appendChild(note);return;}
    }
    if(!words.length){if(!box.children.length){const none=document.createElement('div');none.className='english-empty';none.textContent=t('Nothing found. Try another word.');box.appendChild(none);}return;}
    for(const word of words)addEnglishRow(box,word,CTPEnglish.meaning(word)||value,false);
  }
  $('english-input-toggle').onclick=()=>{
    const on=$('english-input-toggle').getAttribute('aria-pressed')!=='true';
    if(on&&inPinyinInputMode())$('pinyin-input-toggle').click();
    setEnglishMode(on);metric('input_mode_changed',{mode:on?'english_to_chinese':'chinese_to_pinyin'});
  };
  // ---- a gentle hint when what is typed looks like another kind of input than the one that is open: one small button moves it there ----
  const suggest=$('suggest');let suggestTimer=null;const suggestShown=new Set();
  const modeNow=()=>inPinyinInputMode()?'pinyin':inEnglishMode()?'english':'chinese';
  const boxText=()=>modeNow()==='pinyin'?$('pinyin-input').value:modeNow()==='english'?$('english-input').value:(source.contentEditable==='true'?extractPlainText(source):'');
  function suggestionFor(){
    const mode=modeNow(),text=boxText().trim();if(!text||!self.CTPKind)return null;
    const seen=CTPKind.classify(text),options=[];
    if(mode==='chinese'){if(seen.kind==='pinyin')options.push('pinyin');if(seen.kind==='english'||(seen.kind==='pinyin'&&seen.ambiguous))options.push('english');}
    else if(mode==='pinyin'){if(seen.kind==='chinese')options.push('chinese');if(seen.kind==='english')options.push('english');}
    else{if(seen.kind==='chinese')options.push('chinese');if(seen.kind==='pinyin'&&!seen.ambiguous)options.push('pinyin');}
    return options.length?{kind:seen.kind,options}:null;
  }
  const SUGGEST_BUTTON={pinyin:'Pinyin → 汉字',english:'English → 汉字',chinese:'Chinese → pinyin'};
  const SUGGEST_LABEL={pinyin:'Looks like pinyin',english:'Looks like English',chinese:'Looks like Chinese'};
  // In the text view the hint floats one line under the last line of the text; in the helper boxes it sits right under the box.
  function placeSuggestion(){
    const mode=modeNow(),wrap=document.querySelector('.source-wrap');
    if(mode==='chinese'){
      if(suggest.parentNode!==wrap)wrap.appendChild(suggest);
      suggest.classList.add('floating');
      const line=(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ctp-hanzi-size'))||22)*1.35;
      const range=document.createRange();range.selectNodeContents(source);
      const text=range.getBoundingClientRect?range.getBoundingClientRect():{height:0},box=wrap.getBoundingClientRect();
      let top=(text.height?text.bottom-box.top:8+line)+line;
      top=Math.max(8,Math.min(top,Math.max(8,wrap.clientHeight-suggest.offsetHeight-6)));
      suggest.style.top=Math.round(top)+'px';
    }else{
      const panel=$(mode==='pinyin'?'pinyin-input-panel':'english-input-panel');
      if(suggest.previousElementSibling!==panel)panel.after(suggest);
      suggest.classList.remove('floating');suggest.style.top='';
    }
  }
  // ✕ hides the hint until what is being done is finished (the text is gone, or another box is open); then it may show again
  let suggestDismissed=null;
  $('suggest-close').onclick=()=>{suggestDismissed={mode:modeNow()};suggest.classList.add('hidden');metric('mode_suggestion_dismissed',{from:modeNow()});};
  // Latin letters typed into the text get every reading that fits at once, as chips under it: the characters for them as
  // pinyin AND their Chinese as English (owner, 2026-12-02). The buttons that move the text to a helper box stay as the fallback.
  const LATIN_TAIL=/[A-Za-z\u00fc\u00dc\u0101\u00e1\u01ce\u00e0\u0113\u00e9\u011b\u00e8\u012b\u00ed\u01d0\u00ec\u014d\u00f3\u01d2\u00f2\u016b\u00fa\u01d4\u00f9\u01d6\u01d8\u01da\u01dc'\u20190-9 ]+$/;
  const englishGuesses=new Map();let candJob=0;
  // nǐ hǎo → ni3 hao3 (one mark per space-separated piece gets its number; several syllables in one piece just lose the marks)
  const MARKS={'ā':'a1','á':'a2','ǎ':'a3','à':'a4','ē':'e1','é':'e2','ě':'e3','è':'e4','ī':'i1','í':'i2','ǐ':'i3','ì':'i4','ō':'o1','ó':'o2','ǒ':'o3','ò':'o4','ū':'u1','ú':'u2','ǔ':'u3','ù':'u4','ǖ':'v1','ǘ':'v2','ǚ':'v3','ǜ':'v4'};
  const numberedPinyin=text=>text.split(/(\s+)/).map(piece=>{const marks=[...piece].filter(c=>MARKS[c]);if(!marks.length)return piece;const plain=[...piece].map(c=>MARKS[c]?MARKS[c][0]:c).join('');return marks.length===1?plain+MARKS[marks[0]][1]:plain;}).join('');
  async function englishGuess(phrase){
    if(englishGuesses.has(phrase))return englishGuesses.get(phrase);
    let out='';
    if(phrase.split(/\s+/).length<=2){try{await loadEnglishData();const words=CTPEnglish.isBuilt()?CTPEnglish.lookup(phrase,{phrases:self.CTP_PHRASES,level:w=>(self.CTP_HSK&&self.CTP_HSK[w])||0,limit:1}):[];out=words[0]||'';}catch{}}
    if(!/[\u3400-\u9fff]/.test(out)){try{out=await translateToChinese(phrase)||'';}catch{out='';}}
    out=/[\u3400-\u9fff]/.test(out)?out.trim():'';
    if(out)englishGuesses.set(phrase,out);return out;               // a miss is not kept: the next try may reach the server
  }
  function putCandidate(raw,start,end,choice,how){
    const head=raw.slice(0,start).replace(/(?<=[\u3400-\u9fff])\s+$/u,''),tail=raw.slice(end).replace(/^\s+(?=[\u3400-\u9fff])/u,'');
    source.textContent=head+choice+tail;modeBase=extractPlainText(source);source.focus();setCaretOffset(source,head.length+choice.length);scheduleRender();
    suggest.classList.add('hidden');metric('inline_candidate_picked',{source:how,length:choice.length});
  }
  async function drawInlineCandidates(){
    // the letters right before the caret (in the middle of the text too), so a word can be typed anywhere, with or without spaces around it
    const raw=extractPlainText(source),caret=getCaretOffset(source),at=caret===null?raw.length:caret;
    const before=raw.slice(0,at),m=LATIN_TAIL.exec(before),token=m?m[0].replace(/^\s+/,'').replace(/\s+$/,''):'';
    if(!token||!/[A-Za-z]{2}/.test(numberedPinyin(token).replace(/\d/g,''))||/^\d/.test(token)||/^[A-Za-z]/.test(raw.slice(at)))return false;
    const job=++candJob,start=before.replace(/\s+$/,'').length-token.length,end=at;let phrase=/\d/.test(token)||/[\u0101\u00e1\u01ce\u00e0\u0113\u00e9\u011b\u00e8\u012b\u00ed\u01d0\u00ec\u014d\u00f3\u01d2\u00f2\u016b\u00fa\u01d4\u00f9\u01d6\u01d8\u01da\u01dc]/.test(token)?'':token.trim();   // tone numbers or marks mean pinyin
    let pinyin=[];
    if(!(self.PinyinIME&&PinyinIME.isLoaded&&PinyinIME.isLoaded())){const w=document.createElement('span');w.className='cand-wait';w.textContent='…';let box=$('suggest-cands');if(!box){box=document.createElement('span');box.id='suggest-cands';box.className='suggest-cands';suggest.insertBefore(box,$('suggest-1'));}box.replaceChildren(w);suggest.classList.remove('hidden');placeSuggestion();}   // the word list is still loading: the hint is there at once
    try{await loadIme();const parts=PinyinIME.convert(numberedPinyin(token.trim()).replace(/(?<=[a-z\d])\s+(?=[a-z])/gi,/\d/.test(numberedPinyin(token))?' ':''),{}).parts.filter(p=>p.kind==='word'||/\S/.test(p.text));if(parts.length&&parts.every(p=>p.kind==='word')){const head=parts.slice(0,-1).map(p=>p.text).join(''),last=parts[parts.length-1];pinyin=[...new Set([head+last.text,...(last.alts||[]).map(a=>head+a)])].slice(0,8);}}catch{}
    if(job!==candJob)return true;
    if(pinyin.length&&phrase.replace(/\s/g,'').length<3)phrase='';   // two letters (da, ma) are pinyin, not English words
    const draw=english=>{
      if(job!==candJob)return;
      let box=$('suggest-cands');if(!box){box=document.createElement('span');box.id='suggest-cands';box.className='suggest-cands';suggest.insertBefore(box,$('suggest-1'));}
      const chips=pinyin.map((choice,k)=>{const b=document.createElement('button');b.className='chip cand';b.type='button';b.textContent=(k+1)+' '+choice;b.onmousedown=e=>e.preventDefault();b.onclick=()=>putCandidate(raw,start,end,choice,'pinyin');return b;});
      if(english&&!pinyin.includes(english)){const b=document.createElement('button');b.className='chip cand cand-en';b.type='button';b.title=phrase;b.textContent='EN '+english;b.onmousedown=e=>e.preventDefault();b.onclick=()=>putCandidate(raw,start,end,english,'english');chips.push(b);}
      else if(english===undefined&&phrase){const w=document.createElement('span');w.className='cand-wait';w.textContent=t('Translating…');chips.push(w);}
      box.replaceChildren(...chips);
      if(chips.length){suggest.classList.remove('hidden');placeSuggestion();}
    };
    if(!phrase){draw(null);return pinyin.length>0;}
    if(englishGuesses.has(phrase)){draw(englishGuesses.get(phrase));return true;}
    draw(undefined);
    englishGuess(phrase).then(zh=>draw(zh||null));
    if(!suggestShown.has('inline')){suggestShown.add('inline');metric('inline_candidates_shown',{pinyin:pinyin.length>0});}
    return true;
  }
  // In the text view letters always get candidates at once (no "switch to…" buttons there); the helper boxes keep their buttons.
  async function drawSuggestion(){
    candJob++;$('suggest-cands')&&$('suggest-cands').replaceChildren();
    if(modeNow()!=='chinese')return drawModeHint();
    if(!boxText().trim())suggestDismissed=null;                     // the text is gone: a ✕ from before no longer applies
    $('suggest-label').textContent='';[$('suggest-1'),$('suggest-2')].forEach(b=>b.classList.add('hidden'));
    let shown=false;
    if(!(suggestDismissed&&suggestDismissed.mode==='chinese')){try{shown=await drawInlineCandidates();}catch{}}
    if(!shown)suggest.classList.add('hidden');
  }
  function drawModeHint(){
    const found=suggestionFor();
    if(!found){suggestDismissed=null;suggest.classList.add('hidden');return;}
    if(suggestDismissed&&suggestDismissed.mode===modeNow()){suggest.classList.add('hidden');return;}
    suggestDismissed=null;
    $('suggest-label').textContent=t(SUGGEST_LABEL[found.kind]);
    [$('suggest-1'),$('suggest-2')].forEach((button,i)=>{const to=found.options[i];button.classList.toggle('hidden',!to);if(to){button.textContent=t(SUGGEST_BUTTON[to]);button.dataset.to=to;}});
    suggest.classList.remove('hidden');placeSuggestion();
    const key=modeNow()+'>'+found.options.join('/');
    if(!suggestShown.has(key)){suggestShown.add(key);metric('mode_suggestion_shown',{from:modeNow(),kind:found.kind,options:found.options.join('/')});}
  }
  const queueSuggestion=()=>{clearTimeout(suggestTimer);suggestTimer=setTimeout(drawSuggestion,450);};
  async function followSuggestion(to){
    const from=modeNow(),text=boxText().trim();if(!text)return;
    metric('mode_suggestion_accepted',{from,to});
    clearTimeout(suggestTimer);suggest.classList.add('hidden');
    if(to==='chinese'){                                   // Chinese typed into a helper box: back to the text view, the characters join the text
      if(from==='pinyin'){$('pinyin-input').value='';await $('pinyin-input-toggle').onclick();}
      else{$('english-input').value='';setEnglishMode(false);}
      const now=extractPlainText(source);if(!now.includes(text))source.textContent=now+text;modeBase=extractPlainText(source);scheduleRender();source.focus();return;
    }
    if(to==='pinyin'){                                    // the letters move into the pinyin helper, which then offers the characters
      if(from==='chinese'){modeBase='';source.replaceChildren();}else $('english-input').value='';
      await $('pinyin-input-toggle').onclick();
      $('pinyin-input').value=text;convertComposer();$('pinyin-input').focus();return;
    }
    if(from==='chinese'){modeBase='';source.replaceChildren();scheduleRender();}else $('pinyin-input').value='';
    $('english-input-toggle').onclick();                  // English: the letters move into the English helper
    $('english-input').value=text;loadEnglishData().then(drawEnglish);$('english-input').focus();
  }
  for(const id of ['suggest-1','suggest-2'])$(id).onclick=()=>followSuggestion($(id).dataset.to);
  // ⇲ collapse: a small bar on the page instead of this big panel (mini-tool.js); the bar's ⤢ brings the panel back
  $('mini-open')&&($('mini-open').onclick=async()=>{
    try{await chrome.storage.local.set({miniTool:true,miniToolFolded:false});}catch{}
    metric('mini_tool_opened',{from:PANEL?'side_panel':'popup'});
    setTimeout(()=>{try{window.close();}catch{}},120);
  });
  document.addEventListener('input',queueSuggestion);
  source.addEventListener('keyup',e=>{if(/^Arrow|^Home$|^End$/.test(e.key))queueSuggestion();});source.addEventListener('click',queueSuggestion);
  // the hint and the arrow's name follow the mode
  function drawBack(){const inMode=modeNow()!=='chinese';$('clear').setAttribute('aria-label',t(inMode?'Back to the text':'Clear text'));$('clear').title=t(inMode?'Back to the text':'Clear text');}
  drawBack();
  new MutationObserver(()=>{drawSuggestion();drawBack();}).observe(document.querySelector('main'),{attributes:true,attributeFilter:['class']});
  // Backspace in an empty helper box takes the last character off the text, like an input method does
  const deleteLastCharacter=()=>{const characters=Array.from(extractPlainText(source));characters.pop();source.textContent=characters.join('');if(inPinyinInputMode())modeBase=source.textContent;scheduleRender();};
  for(const id of ['pinyin-input','english-input'])$(id).addEventListener('keydown',event=>{if(event.key==='Backspace'&&!event.target.value&&!event.isComposing){event.preventDefault();deleteLastCharacter();}});
  let englishTimer=null;
  $('english-input').addEventListener('input',()=>{clearTimeout(englishTimer);englishTimer=setTimeout(()=>loadEnglishData().then(drawEnglish),120);});
  $('dictate').onclick=toggleDictation;
  // One small link at the bottom: it opens the home page of the website (the text itself is never put in the address).
  const siteLink=$('site-link');
  siteLink.onclick=()=>{
    const u=new URL(SITE_ORIGIN+'/');
    u.searchParams.set('utm_source','extension');u.searchParams.set('utm_medium','popup');u.searchParams.set('utm_campaign','site_link');
    chrome.tabs.create({url:u.toString()});
    metric('website_opened_from_extension',{button:'site_link'});
  };
  // "Annotate page" is one switch: on = pinyin on this page now and on every page you open (text of the page and pictures with text in
  // them), off = the pages are put back as they were.
  $('annotate').onclick=async()=>{
    const page=await recoverScript();
    if(!page.ok){explain(pageKind(tab?.url),page.reason);metric('annotation_failed',{reason:page.reason,domain,source:'manual'});return;}
    autoAnnotate=!autoAnnotate;setSwitch($('annotate'),autoAnnotate);
    await chrome.storage.sync.set({autoAnnotate});
    if(!autoAnnotate){await removeAnnotations();metric('annotation_toggled',{state:'off',domain,source:'manual'});return;}
    const result=await send({type:'ANNOTATE_PAGE',format});
    if(result?.ok&&result.count&&!extractPlainText(source).trim()){if(tab){clearedTabs.delete(tab.id);try{const a=chrome.storage.session||chrome.storage.local;const k=((await a.get('clearedTabs')).clearedTabs||[]).filter(x=>x!==tab.id);await a.set({clearedTabs:k});}catch{}}fillFromPage('annotate');}
    if(result?.ok){if(!result.count)setStatus('No Chinese text on this page yet. Use OCR for pictures.');else if(/^No Chinese text on this page/.test(status.dataset.k||''))setStatus('');metric(result.count?'annotation_received':'annotation_empty',{count:result.count||0,domain,format,source:'manual'});}
    else{explain('web','unknown');metric('annotation_failed',{reason:'no_response',domain,source:'manual'});}
  };
  // OCR: pinyin on a picture, a paused video, a scan. The popup closes and a frame appears on the page (ocr-overlay.js): move it, pull
  // its corners over the text, press "Read the text"; the pinyin is written over the picture without covering the characters.
  $('ocr').onclick=async()=>{
    if(!(await recoverScript())){setStatus('Open a normal web page to use OCR.',true);return;}
    const result=await send({type:'START_OCR'});
    if(result&&result.ok){metric('ocr_tool_started',{domain});window.close();}
    else setStatus('OCR cannot start on this page.',true);
  };
  $('subtitles').onclick=async()=>{
    const enabled=!$('subtitles').classList.contains('on');setSwitch($('subtitles'),enabled);
    await chrome.storage.sync.set({autoVideo:enabled});
    const pageConnected=await recoverScript();
    const result=pageConnected?await send({type:enabled?'ANNOTATE_VIDEO_SUBTITLES':'REMOVE_VIDEO_ANNOTATIONS',format}):null;
    metric('video_subtitles_toggled',{on:enabled,domain,page_connected:pageConnected,applied:!!result?.ok});
  };
  const FORM_URL='https://forms.gle/9WpsTgVc8vbn2Yrs7';
  const STORE_REVIEW_URL='https://chromewebstore.google.com/detail/chinese-to-pinyin/ljjmbedihaoacgeedgbkmakoibkekimn?authuser=0&hl=en';
  const stars=$('stars');
  function lightStars(rating=0){stars.querySelectorAll('button').forEach(star=>star.classList.toggle('lit',+star.dataset.rating<=rating));}
  stars.addEventListener('mouseover',event=>{const star=event.target.closest('button[data-rating]');if(star)lightStars(+star.dataset.rating);});
  stars.addEventListener('mouseleave',()=>lightStars());
  stars.addEventListener('click',event=>{const star=event.target.closest('button[data-rating]');if(!star)return;const rating=+star.dataset.rating;lightStars(rating);metric('rating_submitted',{rating,destination:rating>=4?'chrome_web_store':'feedback_form'});chrome.tabs.create({url:rating>=4?STORE_REVIEW_URL:FORM_URL});});
  // The popup closes whenever the browser takes the focus (another tab, another window), so what is in it is kept on this device and
  // comes back the next time it opens: the text, the pinyin that is half typed, the English that is half typed, the mode.
  const STATE_KEY='popupState', STATE_DAYS=7;
  let savedState='';
  function currentState() {
    const mode=inPinyinInputMode()?'pinyin':inEnglishMode()?'english':'text';
    return {mode,text:mode==='pinyin'?modeBase:extractPlainText(source),pinyin:$('pinyin-input').value,english:$('english-input').value};
  }
  let pageFill=null;const pageFillText=()=>pageFill?pageFill.text.trim():'';
  function saveState() {
    try{
      const state=currentState();
      if(pageFillText()&&state.mode!=='pinyin'&&state.mode!=='english'&&String(state.text||'').trim()===pageFillText())state.text='';   // text taken from a page is not kept: next time the page that is open gives its own
      const blank=!state.text&&!state.pinyin&&!state.english;
      const key=JSON.stringify(state);if(key===savedState)return;savedState=key;
      if(blank)chrome.storage.local.remove(STATE_KEY);else chrome.storage.local.set({[STATE_KEY]:{...state,at:Date.now()}});
    }catch{}
  }
  async function restoreState(saved) {
    if(!saved||!(Date.now()-saved.at<STATE_DAYS*864e5))return;
    try{
      source.textContent=saved.text||'';
      if(saved.mode==='pinyin'){await $('pinyin-input-toggle').onclick();$('pinyin-input').value=saved.pinyin||'';if(PinyinIME.isLoaded())convertComposer();}
      else if(saved.mode==='english'){setEnglishMode(true);$('english-input').value=saved.english||'';}   // the mode draws the results once its word list is loaded
    }catch{}
    savedState=JSON.stringify(currentState());
  }
  ['input','keyup','click'].forEach(type=>document.addEventListener(type,()=>setTimeout(saveState,0),true));
  setInterval(saveState,800);
  addEventListener('pagehide',saveState);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')saveState();});
  // ---- side panel: it stays open while the user moves between tabs, so it follows the tab that is in front and takes text sent from the page ----
  async function applyPending() {
    const p=await chrome.storage.local.get(['pendingText','pendingTabId','pendingImageUrl','pendingImageData','pendingWelcome']);
    if(p.pendingText){
      if(inPinyinInputMode())await $('pinyin-input-toggle').onclick();
      if(inEnglishMode())setEnglishMode(false);
      source.textContent=p.pendingText;scheduleRender();
    }
    if(p.pendingWelcome){await chrome.storage.local.remove('pendingWelcome');setTimeout(()=>{try{chrome.runtime.sendMessage({type:'WELCOME_DONE'},()=>void chrome.runtime.lastError);}catch{}},900);}
    if(p.pendingText!==undefined||p.pendingTabId!==undefined)await chrome.storage.local.remove(['pendingText','pendingTabId']);
    const image=p.pendingImageData||p.pendingImageUrl;
    if(image){await chrome.storage.local.remove(['pendingImageUrl','pendingImageData']);readPendingImage(image);}
    try{await chrome.action.setBadgeText({text:''});}catch{}
  }
  // ---- an empty field takes the Chinese of the page that is open (owner, 2026-12-03), so one can listen, copy, translate at once ----
  // Only an empty field, only up to ~800 characters (the English line translates each sentence), never again on a tab where the
  // person cleared it, and text the person typed is never replaced: only text that came from a page and was not edited.
  const clearedTabs=new Set();   // { tabId, text } of what was filled in
  async function fillFromPage(reason){
    try{
      if(!tab||!Number.isInteger(tab.id)||!/^https?:/.test(tab.url||'')||modeNow()!=='chinese'||clearedTabs.has(tab.id))return false;
      try{const kept=(await (chrome.storage.session||chrome.storage.local).get('clearedTabs')).clearedTabs||[];if(kept.includes(tab.id)){clearedTabs.add(tab.id);return false;}}catch{}
      const now=extractPlainText(source).trim();
      if(now&&!(pageFill&&now===pageFill.text.trim()))return false;   // the person's own text stays
      if(pageFill&&pageFill.tabId===tab.id&&now)return false;
      const reply=await send({type:'GET_PAGE_CHINESE',limit:800});
      const text=reply&&String(reply.text||'').trim();
      if(!text){if(now&&pageFill){source.replaceChildren();pageFill=null;scheduleRender();}return false;}
      if(extractPlainText(source).trim()!==now)return false;              // typed meanwhile
      source.textContent=text;modeBase=text;pageFill={tabId:tab.id,text};translationCache.clear();scheduleRender();
      metric('page_text_filled',{reason,length:text.length,domain});
      return true;
    }catch{return false;}
  }
  // a clear ✕ in the corner of the text, whenever there is text (the same as ←: empties the field, no refill on this tab)
  const sourceClear=document.createElement('button');
  sourceClear.type='button';sourceClear.id='source-clear';sourceClear.className='source-clear hidden';sourceClear.textContent='×';
  sourceClear.title=t('Clear text');sourceClear.setAttribute('aria-label',t('Clear text'));
  sourceClear.onmousedown=e=>e.preventDefault();
  sourceClear.onclick=()=>{metric('source_clear_clicked',{from_page:!!pageFill});$('clear').click();};
  document.querySelector('.source-wrap')?.appendChild(sourceClear);
  const drawSourceClear=()=>sourceClear.classList.toggle('hidden',modeNow()!=='chinese'||!extractPlainText(source).trim());
  new MutationObserver(drawSourceClear).observe(source,{childList:true,subtree:true,characterData:true});
  document.addEventListener('click',()=>setTimeout(drawSourceClear,0));
  $('clear').addEventListener('click',()=>{if(tab&&Number.isInteger(tab.id)&&modeNow()==='chinese'){clearedTabs.add(tab.id);try{(chrome.storage.session||chrome.storage.local).set({clearedTabs:[...clearedTabs].slice(-200)});}catch{}}pageFill=null;},true);
  if(PANEL){
    let followTimer=null;
    const follow=()=>{clearTimeout(followTimer);followTimer=setTimeout(async()=>{try{await loadTab();await fillFromPage('tab_changed');}catch{}},250);};
    chrome.tabs.onActivated&&chrome.tabs.onActivated.addListener(follow);
    chrome.tabs.onUpdated&&chrome.tabs.onUpdated.addListener((id,change,changed)=>{if(changed&&changed.active&&(change.status==='complete'||change.url))follow();});
    chrome.windows&&chrome.windows.onFocusChanged&&chrome.windows.onFocusChanged.addListener(follow);
    chrome.storage.onChanged&&chrome.storage.onChanged.addListener((changes,area)=>{
      if(area==='local'&&((changes.pendingText&&changes.pendingText.newValue!==undefined)||(changes.pendingImageUrl&&changes.pendingImageUrl.newValue)||(changes.pendingImageData&&changes.pendingImageData.newValue)))applyPending().catch(()=>{});
    });
  }
  Promise.resolve().then(async()=>{const pending=await chrome.storage.local.get(['pendingText','pendingTabId','pendingWelcome']);const pageConnected=await loadTab(pending.pendingTabId);if(pending.pendingText){source.textContent=pending.pendingText;}
    if(pending.pendingWelcome){await chrome.storage.local.remove('pendingWelcome');setTimeout(()=>{try{chrome.runtime.sendMessage({type:'WELCOME_DONE'},()=>void chrome.runtime.lastError);}catch{}},900);}
    if(!pending.pendingText) await restoreState((await chrome.storage.local.get(STATE_KEY))[STATE_KEY]);
    if(pending.pendingText!==undefined||pending.pendingTabId!==undefined)await chrome.storage.local.remove(['pendingText','pendingTabId']);
    const waiting=await chrome.storage.local.get(['pendingImageUrl','pendingImageData']);
    const waitingImage=waiting.pendingImageData||waiting.pendingImageUrl;
    if(waitingImage){await chrome.storage.local.remove(['pendingImageUrl','pendingImageData']);readPendingImage(waitingImage);}
    // The "text is waiting" flag on the toolbar icon (see background.js) has done its job.
    try{await chrome.action.setBadgeText({text:''});}catch{}
    scheduleRender();
    if(!extractPlainText(source).trim())fillFromPage('opened');
    self.__ctpPopupReady?.();
    setTimeout(loadWordList,150);
    metric('popup_ready',{domain,startup_ms:Math.round(performance.now()-popupBootAt),page_connected:pageConnected});
  }).catch(e=>{
    setStatus('The popup could not finish loading. Refresh the page and reopen the extension.',true);
    metric('popup_startup_failed',{reason:e?.message?.slice(0,80)||'unknown',startup_ms:Math.round(performance.now()-popupBootAt)});
    self.__ctpPopupFail?.();
  });
  // ---- the language: the browser's, unless the person chose another one with the button at the top right ----
  function refreshLanguage(){
    applyEditability();
    const listenButton=$('listen'),dictateButton=$('dictate');
    listenButton.querySelector('span').textContent=t(listenButton.classList.contains('on')?'Stop':'Listen');
    dictateButton.querySelector('span').textContent=t(dictateButton.classList.contains('recording')?'Stop':'Dictate Chinese');
    populateVoices().catch(()=>{});
    drawSuggestion();drawBack();
    status.textContent=status.dataset.k?t(status.dataset.k):'';
    pageNote?.querySelectorAll('[data-k]').forEach(node=>{node.textContent=t(node.dataset.k);});
    try{if(speech())drawModelNote(speech().getState());}catch{}
    try{if(inPinyinInputMode())renderComposerDetails();else if(inEnglishMode())drawEnglish();}catch{}
  }
  if(self.CTPI18n){
    CTPI18n.apply();
    if(self.CTPLanguagePicker){const header=document.querySelector('.popup header');header.insertBefore(CTPLanguagePicker.mount(header),$('close'));}
    CTPI18n.onChange(refreshLanguage);
    CTPI18n.load().catch(()=>{});
    chrome.storage.onChanged&&chrome.storage.onChanged.addListener((changes,area)=>{if(area==='sync'&&changes.uiLang&&changes.uiLang.newValue&&changes.uiLang.newValue!==CTPI18n.lang())CTPI18n.use(changes.uiLang.newValue);});
  }
})();
