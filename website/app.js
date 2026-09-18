(() => {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  // Handle OAuth callback params
  const oauthUser = params.get('oauth_user');
  const oauthName = params.get('oauth_name');
  const oauthEmail = params.get('oauth_email');
  const oauthPicture = params.get('oauth_picture');
  if (oauthUser && /^[a-zA-Z0-9_-]{8,80}$/.test(oauthUser)) {
    localStorage.setItem('ctpLocalUser', oauthUser);
    localStorage.setItem('ctpUserName', oauthName || oauthEmail || '');
    localStorage.setItem('ctpUserEmail', oauthEmail || '');
    if (oauthPicture && /^https:\/\//.test(oauthPicture)) localStorage.setItem('ctpUserPicture', oauthPicture);
    // Clean up URL
    const clean = new URL(location.href); ['oauth_user','oauth_name','oauth_email','oauth_picture','oauth_error'].forEach(k => clean.searchParams.delete(k));
    history.replaceState({}, '', clean.toString());
  }
  const linkedUser = params.get('user');
  const user = (linkedUser && /^[a-zA-Z0-9_-]{8,80}$/.test(linkedUser) ? linkedUser : null) || localStorage.getItem('ctpLocalUser') || ('guest_' + crypto.randomUUID().replace(/-/g, ''));
  localStorage.setItem('ctpLocalUser', user);
  const isGoogleUser = user.startsWith('google_');
  const userName = localStorage.getItem('ctpUserName') || '';
  const userEmail = localStorage.getItem('ctpUserEmail') || '';
  const userPicture = localStorage.getItem('ctpUserPicture') || '';
  const settings = JSON.parse(localStorage.getItem('ctpWebsiteSettings') || '{}');
  let format = settings.format || 'symbol';
  let translationDefault = settings.translationDefault !== false;
  let exercise = null, mode = 'pinyin', translationSession = null, translationJob = 0, translateTimer = null;
  const sourceTag = params.get('source') || 'direct';
  async function api(path, method = 'GET', body) {
    const response = await fetch('/api' + path, { method, headers:{ 'content-type':'application/json', 'x-ctp-user':user }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) { const detail = await response.json().catch(() => ({})); throw new Error(detail.error || `HTTP ${response.status}`); }
    return response.headers.get('content-type')?.includes('application/json') ? response.json() : response;
  }
  function track(name, properties = {}) { api('/events','POST',{ name, properties:{ ...properties, client:'website', source:sourceTag } }).catch(() => {}); }
  function saveSettings() { localStorage.setItem('ctpWebsiteSettings', JSON.stringify({ format, translationDefault })); }
  function py(text) {
    const toneType = format === 'num' ? 'num' : format === 'none' ? 'none' : 'symbol';
    return PinyinPro.pinyin(text, { toneType, separator:format === 'symbol-space' ? '  ' : ' ' });
  }
  function localGloss(text) {
    const hit = window.CDICT?.[text];
    if (!hit) return null;
    return Array.isArray(hit) ? String(hit[1] || hit[0] || '') : String(hit);
  }
  async function translator() {
    if (translationSession) return translationSession;
    if (!('Translator' in self)) return null;
    const availability = await Promise.race([Translator.availability({ sourceLanguage:'zh', targetLanguage:'en' }), new Promise((_,reject) => setTimeout(() => reject(new Error('Translator timeout')), 5000))]);
    if (availability === 'no' || availability === 'unavailable') return null;
    track('translation_model_requested', { availability });
    translationSession = await Promise.race([Translator.create({ sourceLanguage:'zh', targetLanguage:'en', monitor(m) { m.addEventListener('downloadprogress', e => track('translation_download_progress',{ progress:Math.round(e.loaded * 100) })); } }), new Promise((_,reject) => setTimeout(() => reject(new Error('Translation model timeout')), 30000))]);
    track('translation_model_ready'); return translationSession;
  }
  async function translate(text, job) {
    const output = $('translation-result'); if (!text || !/[^\x00-\x7f]/.test(text)) { output.textContent = ''; return; }
    output.textContent = 'Translating…';
    try {
      const session = await translator(); if (job !== translationJob) return;
      if (session) { output.textContent = await session.translate(text); output.dataset.method='browser_model'; track('translation_used',{ method:'browser_model', length:text.length }); return; }
      const gloss = localGloss(text.trim());
      output.dataset.method=gloss?'dictionary':'unavailable'; output.textContent = gloss ? gloss + ' (dictionary meaning)' : 'Sentence translation is not available on this browser.';
      track('translation_unavailable',{ method:gloss ? 'dictionary' : 'unsupported' });
    } catch (e) {
      if (job !== translationJob) return;
      const gloss = localGloss(text.trim()); output.dataset.method=gloss?'dictionary':'unavailable'; output.textContent = gloss ? gloss + ' (dictionary meaning)' : 'Sentence translation could not start on this device.';
      track('translation_failed',{ error_type:e.name || 'error' });
    }
  }
  function render() {
    const text = $('source').value;
    $('pinyin-result').textContent = text ? py(text) : '';
    clearTimeout(translateTimer); const job = ++translationJob;
    if ($('translation-eye').getAttribute('aria-pressed') === 'true') translateTimer = setTimeout(() => translate(text, job), 400);
  }
  async function speak(text) {
    if (!text) return;
    track('tts_requested',{ length:text.length, location:'website' });
    try {
      const response = await api('/tts','POST',{ text }); const blob = await response.blob();
      const url = URL.createObjectURL(blob); const audio = new Audio(url); audio.onended = () => URL.revokeObjectURL(url);
      await audio.play(); track('tts_played',{ provider:'local_backend' });
    } catch {
      if ('speechSynthesis' in window) {
        const utterance = new SpeechSynthesisUtterance(text); utterance.lang = 'zh-CN'; speechSynthesis.speak(utterance); track('tts_played',{ provider:'browser_fallback' });
      } else $('converter-status').textContent = 'Audio is not available on this device.';
    }
  }
  function flashLogin(){ const btn=$('login'); if(btn){ btn.classList.remove('pulse'); void btn.offsetWidth; btn.classList.add('pulse'); } }
  function signinPrompt(message) {
    const card=document.createElement('div'); card.className='signin-prompt';
    const p=document.createElement('p'); p.textContent=message; const btn=document.createElement('button'); btn.className='primary'; btn.textContent='Sign in with Google';
    btn.onclick=()=>{ track('login_clicked',{state:'oauth',source:'gated_action'}); location.href='/api/oauth/login'; };
    card.append(p,btn); return card;
  }
  async function showDictionary() {
    if (!isGoogleUser) { $('budget').textContent='Sign in to save vocabulary'; $('vocabulary').replaceChildren(signinPrompt('Sign in with Google to save words and sync your vocabulary.')); return; }
    try {
      const data = await api('/vocabulary'); $('budget').textContent = `${data.used} / ${data.limit} characters saved`;
      const root = $('vocabulary'); root.replaceChildren();
      if (!data.items.length) { const empty = document.createElement('p'); empty.className='empty'; empty.textContent='No saved vocabulary yet.'; root.append(empty); return; }
      for (const row of data.items) {
        const el = document.createElement('div'); el.className='vocab-row';
        for (const [name,value] of [['hanzi',row.text],['py',row.pinyin],['meaning',row.meaning]]) { const span=document.createElement('span'); span.className=name; span.textContent=value; el.append(span); }
        const remove = document.createElement('button'); remove.textContent='×'; remove.setAttribute('aria-label','Remove '+row.text);
        remove.onclick = async () => { await api('/vocabulary','DELETE',{ text:row.text }); track('vocabulary_removed'); showDictionary(); }; el.append(remove); root.append(el);
      }
    } catch (e) { $('vocabulary').textContent = e.message; }
  }
  async function nextExercise() {
    $('exercise-feedback').textContent=''; $('exercise-feedback').classList.remove('wrong'); $('exercise-reveal').classList.add('hidden'); $('exercise-answer').value='';
    stopMicVisualizer();
    try {
      exercise = await api('/exercises/next?mode='+mode); $('exercise-prompt').textContent = mode === 'characters' ? exercise.pinyin : mode === 'listen' ? '' : exercise.text;
      $('play-prompt').classList.toggle('hidden', mode !== 'listen'); $('speak-answer').classList.toggle('hidden', mode !== 'speak'); $('exercise-answer').classList.toggle('hidden', mode === 'speak'); $('check').classList.toggle('hidden', mode === 'speak');
      $('exercise-answer').placeholder = {pinyin:'Pinyin',characters:'Chinese characters',meaning:'English meaning',listen:'Pinyin or Chinese'}[mode] || 'Your answer';
      $('pinyin-hint').classList.toggle('hidden', !['pinyin','listen','speak'].includes(mode));
      track('exercise_presented',{ mode, starter:!exercise.level });
    } catch (e) { $('exercise-prompt').textContent=e.message; }
  }
  async function checkAnswer(answer) {
    if (!exercise || !answer.trim()) return;
    try {
      const result = await api('/exercises/answer','POST',{ text:exercise.text, mode, answer });
      $('exercise-feedback').textContent=result.correct ? 'Correct ✓' : 'Try again next time'; $('exercise-feedback').classList.toggle('wrong',!result.correct);
      const reveal=$('exercise-reveal'); reveal.replaceChildren();
      const hanzi=document.createElement('span'); hanzi.className='hanzi'; hanzi.textContent=result.answer.text;
      const audio=document.createElement('button'); audio.className='secondary'; audio.textContent='🔊'; audio.setAttribute('aria-label','Listen'); audio.onclick=()=>speak(result.answer.text);
      const rest=document.createElement('div'); rest.textContent=result.answer.pinyin+' · '+result.answer.meaning;
      reveal.append(hanzi,' ',audio,rest); reveal.classList.remove('hidden');
      track('exercise_answered',{ mode, correct:result.correct });
    } catch (e) { $('exercise-feedback').textContent=e.message; }
  }
  let micStream=null, micAudioCtx=null, micRaf=null;
  async function startMicVisualizer() {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio:true });
      micAudioCtx = new (window.AudioContext||window.webkitAudioContext)();
      const source = micAudioCtx.createMediaStreamSource(micStream);
      const analyser = micAudioCtx.createAnalyser(); analyser.fftSize=256; source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const bars = $('mic-visualizer').querySelectorAll('.mic-bars i');
      $('mic-visualizer').classList.remove('hidden');
      const step = Math.floor(data.length / bars.length) || 1;
      const loop = () => {
        analyser.getByteFrequencyData(data);
        bars.forEach((bar,i)=>{ let sum=0; for(let j=0;j<step;j++) sum+=data[i*step+j]||0; const level=Math.min(1,(sum/step)/130); bar.style.transform=`scaleY(${Math.max(0.12,level)})`; });
        micRaf = requestAnimationFrame(loop);
      };
      loop();
      return true;
    } catch { return false; }
  }
  function stopMicVisualizer() {
    if (micRaf) cancelAnimationFrame(micRaf); micRaf=null;
    if (micStream) { micStream.getTracks().forEach(t=>t.stop()); micStream=null; }
    if (micAudioCtx) { micAudioCtx.close().catch(()=>{}); micAudioCtx=null; }
    $('mic-visualizer').classList.add('hidden');
  }
  async function recognize() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) { $('exercise-feedback').textContent='Speaking practice is not supported in this browser.'; return; }
    $('exercise-feedback').textContent=''; $('speak-answer').disabled=true;
    const micOk = await startMicVisualizer();
    if (!micOk) { $('exercise-feedback').textContent='Microphone access is needed. Check your browser permission.'; $('speak-answer').disabled=false; return; }
    const r = new SpeechRecognition(); r.lang='zh-CN'; r.interimResults=false;
    r.onresult=e=>checkAnswer(e.results[0][0].transcript);
    r.onerror=()=>{ $('exercise-feedback').textContent='Microphone could not start. Check browser permission.'; };
    r.onend=()=>{ stopMicVisualizer(); $('speak-answer').disabled=false; };
    r.start(); track('exercise_microphone_started');
  }
  function selectTab(tab) {
    document.querySelectorAll('[data-tab]').forEach(el => el.classList.toggle('active',el.dataset.tab===tab));
    document.querySelectorAll('[data-page]').forEach(el => el.classList.toggle('active',el.dataset.page===tab));
    track('website_tab_opened',{ tab }); if(tab==='dictionary')showDictionary(); if(tab==='exercises')nextExercise();
  }
  document.querySelectorAll('[data-tab]').forEach(el=>el.onclick=()=>selectTab(el.dataset.tab));
  document.querySelectorAll('[data-mode]').forEach(el=>el.onclick=()=>{mode=el.dataset.mode;document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b===el));nextExercise();});
  document.querySelectorAll('[data-format]').forEach(el=>{el.classList.toggle('active',el.dataset.format===format);el.onclick=()=>{format=el.dataset.format;document.querySelectorAll('[data-format]').forEach(b=>b.classList.toggle('active',b===el));saveSettings();render();track('pinyin_format_changed',{format});};});
  $('source').oninput=render; $('save').onclick=async()=>{const text=$('source').value.trim();if(!text)return;if(!isGoogleUser){$('converter-status').textContent='Sign in with Google to save vocabulary.';flashLogin();track('vocabulary_save_blocked',{reason:'not_signed_in'});return;}try{const meaning=$('translation-result').dataset.method==='unavailable'?'':$('translation-result').textContent.replace(/ \(dictionary meaning\)$/,'');const result=await api('/vocabulary','POST',{text,pinyin:py(text),meaning,source:'website'});$('converter-status').textContent=`✓ Saved (${result.used} / 500 characters)`;track('vocabulary_saved',{length:text.length,hanzi_count:result.used,has_translation:!!meaning});}catch(e){$('converter-status').textContent=e.message;track('vocabulary_save_failed',{reason:e.message});}};
  $('listen').onclick=()=>speak($('source').value.trim());
  $('copy').onclick=async()=>{
    const pinyin=$('pinyin-result').textContent.trim(); if(!pinyin)return;
    try { await navigator.clipboard.writeText(pinyin); $('converter-status').textContent='Pinyin copied.'; track('pinyin_copied'); }
    catch { $('converter-status').textContent='Could not copy pinyin.'; }
  };
  $('copy-both').onclick=async()=>{
    const text=$('source').value.trim();
    const pinyin=$('pinyin-result').textContent.trim();
    const value=[text,pinyin].filter(Boolean).join('\n'); if(!value)return;
    try { await navigator.clipboard.writeText(value); $('converter-status').textContent='Chinese text and pinyin copied.'; track('hanzi_and_pinyin_copied',{length:text.length}); }
    catch { $('converter-status').textContent='Could not copy the result.'; }
  };
  $('check').onclick=()=>checkAnswer($('exercise-answer').value); $('exercise-answer').onkeydown=e=>{if(e.key==='Enter')checkAnswer(e.target.value);}; $('next').onclick=nextExercise;
  $('play-prompt').onclick=()=>speak(exercise?.text); $('speak-answer').onclick=recognize;
  $('anki').onclick=()=>{if(!isGoogleUser){$('budget').textContent='Sign in with Google to export.';flashLogin();return;}track('export_requested',{format:'anki'});location.href='/api/export/anki?user='+encodeURIComponent(user);}; $('pdf').onclick=()=>{if(!isGoogleUser){$('budget').textContent='Sign in with Google to export.';flashLogin();return;}track('export_requested',{format:'pdf'});location.href='/api/export/pdf?user='+encodeURIComponent(user);};
  for (const [eye,target] of [['pinyin-eye','pinyin-result'],['translation-eye','translation-result']]) $(eye).onclick=()=>{const on=$(eye).getAttribute('aria-pressed')!=='true';$(eye).setAttribute('aria-pressed',String(on));$(eye).classList.toggle('on',on);$(eye).textContent=on?'◉':'◌';$(target).classList.toggle('hidden',!on);if(on&&eye==='translation-eye')render();track('result_visibility_changed',{field:eye,on});};
  $('translation-default').classList.toggle('on',translationDefault);$('translation-default').setAttribute('aria-pressed',String(translationDefault));
  $('translation-default').onclick=()=>{translationDefault=!translationDefault;$('translation-default').classList.toggle('on',translationDefault);$('translation-default').setAttribute('aria-pressed',String(translationDefault));saveSettings();track('translation_default_changed',{on:translationDefault});};
  function initAccount() {
    const area = $('account-area');
    if (isGoogleUser) {
      const pill=document.createElement('div'); pill.className='user-pill';
      const avatar=document.createElement(userPicture?'img':'span'); avatar.className='user-avatar';
      if(userPicture){avatar.src=userPicture;avatar.alt='';avatar.referrerPolicy='no-referrer';avatar.onerror=()=>{const fallback=document.createElement('span');fallback.className='user-avatar';fallback.textContent=(userName[0]||userEmail[0]||'?').toUpperCase();avatar.replaceWith(fallback);};}else avatar.textContent=(userName[0]||userEmail[0]||'?').toUpperCase();
      const info=document.createElement('span'); info.className='user-info';
      const name=document.createElement('span'); name.className='user-name'; name.textContent=userName||'Google account';
      const email=document.createElement('span'); email.className='user-email'; email.textContent=userEmail||'Signed in';
      const logout=document.createElement('button'); logout.id='logout'; logout.className='logout-btn'; logout.type='button'; logout.title='Sign out'; logout.setAttribute('aria-label','Sign out'); logout.textContent='✕';
      info.append(name,email); pill.append(avatar,info,logout); area.replaceChildren(pill);
      logout.onclick=()=>{['ctpLocalUser','ctpUserName','ctpUserEmail','ctpUserPicture'].forEach(k=>localStorage.removeItem(k));location.href='/api/oauth/logout';};
    } else {
      const login=document.createElement('button'); login.id='login'; login.className='login-btn'; login.type='button';
      login.innerHTML='<svg class="google-mark" aria-hidden="true" viewBox="0 0 24 24"><path fill="#4285F4" d="M21.35 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h5.23a4.47 4.47 0 0 1-1.94 2.93v2.8h3.14c1.84-1.7 2.92-4.2 2.92-7.76Z"/><path fill="#34A853" d="M12 21.75c2.62 0 4.82-.87 6.43-2.36l-3.14-2.8c-.87.58-1.98.92-3.29.92-2.53 0-4.67-1.7-5.44-4H3.32v2.89A9.72 9.72 0 0 0 12 21.75Z"/><path fill="#FBBC05" d="M6.56 13.5a5.84 5.84 0 0 1 0-3.75V6.86H3.32a9.73 9.73 0 0 0 0 9.28l3.24-2.64Z"/><path fill="#EA4335" d="M12 5.74c1.43 0 2.72.49 3.73 1.45l2.79-2.8C16.81 2.8 14.62 1.75 12 1.75A9.72 9.72 0 0 0 3.32 7.1l3.24 2.65c.77-2.3 2.91-4.01 5.44-4.01Z"/></svg><span>Sign in with Google</span>';
      area.replaceChildren(login); login.onclick=()=>{track('login_clicked',{state:'oauth'});location.href='/api/oauth/login';};
    }
    if (params.get('oauth_error')) { $('converter-status').textContent = 'Sign-in failed: ' + params.get('oauth_error'); }
  }
  initAccount();
  if(params.get('text')) $('source').value=params.get('text').slice(0,2000);
  if(!translationDefault) $('translation-eye').click();
  render(); track('website_opened',{tab:params.get('tab')||'converter'});
  if(['dictionary','exercises','settings'].includes(params.get('tab')))selectTab(params.get('tab'));
})();
