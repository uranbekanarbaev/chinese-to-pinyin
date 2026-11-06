(() => {
  const source=document.getElementById('source');
  if(!source)return;
  const nav=document.createElement('nav');nav.className='product-links';nav.hidden=true;nav.setAttribute('aria-label','Practice this text');source.after(nav);
  let selected='';
  function refresh(){
    const copy=source.cloneNode(true);copy.querySelectorAll('rt,.gloss-en,.py-only').forEach(n=>n.remove());
    const text=copy.textContent.trim(),char=selected&&text.includes(selected)?selected:Array.from(text).find(c=>/[\u3400-\u9fff]/.test(c));
    nav.hidden=!char||document.querySelector('main').classList.contains('pinyin-input-mode');nav.replaceChildren();if(nav.hidden)return;
    const speech=new URL('https://uranbekanarbaev.dev/');speech.hash=new URLSearchParams({text,intent:'slow-listening',source:'pinyin-extension'}).toString();
    for(const [kind,label,url] of [['tts','Listen slower',speech.href],['stroke','How to write '+char,'https://hsk-tutor.com/'+encodeURIComponent(char)]]){
      const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.className=kind;
      const img=document.createElement('img');img.src=chrome.runtime.getURL('icons/products/'+kind+'.png');img.alt='';
      const span=document.createElement('span');span.textContent=label+' ↗';a.append(img,span);nav.append(a);
    }
  }
  source.addEventListener('mouseup',()=>{const sel=getSelection();if(sel&&source.contains(sel.anchorNode)&&/^[\u3400-\u9fff]$/.test(sel.toString().trim()))selected=sel.toString().trim();refresh();});
  new MutationObserver(refresh).observe(source,{childList:true,subtree:true,characterData:true});
  new MutationObserver(refresh).observe(document.querySelector('main'),{attributes:true,attributeFilter:['class']});refresh();
})();
