/* Bundled dependency-free humanSignal; analytics only. */
var __humanSignal=(function(){var exports={};
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HumanSignal = exports.HUMAN_GATE_MODE = void 0;
exports.isExplicitAction = isExplicitAction;
exports.isPageView = isPageView;
exports.internalTraffic = internalTraffic;
exports.getHumanSignal = getHumanSignal;
exports.HUMAN_GATE_MODE = 'soft';
const EXPLICIT_ACTIONS = new Set(['pinyin_format_changed', 'pinyin_input_candidate_picked', 'pinyin_input_inserted', 'pinyin_input_word_split', 'pinyin_input_chinese_copied', 'result_visibility_changed', 'text_size_changed', 'translation_default_changed', 'vocabulary_save_blocked', 'vocabulary_save_failed', 'vocabulary_saved', 'vocabulary_removed']);
function isExplicitAction(name) {
    return EXPLICIT_ACTIONS.has(name) || /^tts_requested$|^tts_played$|^export_requested$|^converter_text_entered$|^vocabulary_(saved|removed)$|^exercise_microphone_started$|tool_action|handwriting_pad_started|worksheet_pdf_requested|daily_day_started|daily_task_completed|daily_question_skipped|daily_microphone_recording_started|clicked|submitted|answered|login|sign_in|sign_out|download_requested|playback_action|practice_started|exercise_session_started|ui_clicked|нажат|отправлен|выбрана|вход_начат|вошёл|вышел|скачано|вставлен|очищен|измен[её]н|переключ[её]н|возобновлено|паузу|stt_начато|ттс_запрос/.test(name);
}
function isPageView(name) { return name === 'page_viewed' || name === 'Сайт_страница_просмотрена'; }
function internalTraffic() {
    if (typeof location === 'undefined')
        return false;
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || /\.(local|pages\.dev)$/.test(location.hostname);
}
class HumanSignal {
    constructor(mode = exports.HUMAN_GATE_MODE, win = window, doc = document) {
        this.mode = mode;
        this.win = win;
        this.doc = doc;
        this.human = false;
        this.started = Date.now();
        this.visibleMs = 0;
        this.visibleAt = null;
        this.queue = [];
        this.removers = [];
        this.moves = 0;
        this.moveAt = -Infinity;
        this.maxScroll = 0;
        this.left = false;
        this.ending = false;
        this.path = '';
        this.resetting = false;
        this.path = win.location.pathname;
        const listen = (target, type, fn) => {
            target.addEventListener(type, fn, { capture: true, passive: true });
            this.removers.push(() => target.removeEventListener(type, fn, true));
        };
        const trusted = (type) => (e) => { if (e.isTrusted)
            this.mark(type); };
        for (const [name, type] of [['pointerdown', 'pointer'], ['keydown', 'key'], ['touchstart', 'touch'], ['wheel', 'scroll']])
            listen(doc, name, trusted(type));
        listen(doc, 'scroll', (e) => {
            const target = e.target;
            const root = this.doc.scrollingElement || this.doc.documentElement;
            const element = target && target.nodeType === 1 ? target : root;
            const position = element.scrollTop || this.win.scrollY || 0;
            const range = element.scrollHeight - element.clientHeight;
            if (range > 0)
                this.maxScroll = Math.max(this.maxScroll, Math.min(100, Math.round(position / range * 100)));
            if (e.isTrusted && position > 0 && Date.now() > this.started)
                this.mark('scroll');
        });
        listen(doc, 'mousemove', (e) => {
            const m = e, now = Date.now();
            if (!e.isTrusted || now - this.moveAt < 80 || (m.clientX === this.moveX && m.clientY === this.moveY))
                return;
            this.moveAt = now;
            this.moveX = m.clientX;
            this.moveY = m.clientY;
            if (++this.moves >= 3)
                this.mark('move');
        });
        listen(doc, 'visibilitychange', () => {
            this.pauseVisible();
            if (doc.visibilityState === 'visible') {
                this.left = false;
                this.resumeVisible();
            }
            else
                this.end();
        });
        listen(win, 'pagehide', () => { this.pauseVisible(); this.end(); });
        this.resumeVisible();
    }
    hosted() { return /\/(welcome(?:-page)?|uninstall(?:-page)?)(\/|$)/.test(this.path); }
    setSender(sender) { this.sender = sender; }
    pauseVisible() {
        if (this.visibleAt !== null)
            this.visibleMs += Date.now() - this.visibleAt;
        this.visibleAt = null;
        clearTimeout(this.timer);
    }
    resumeVisible() {
        if (this.doc.visibilityState !== 'visible' || this.human || this.mode === 'off' || this.hosted())
            return;
        this.visibleAt = Date.now();
        this.timer = setTimeout(() => { this.pauseVisible(); if (this.doc.visibilityState === 'visible')
            this.mark('visible_15s'); }, Math.max(0, 15000 - this.visibleMs));
    }
    reset(path = this.win.location.pathname) {
        if (path === this.path && !this.left)
            return;
        this.resetting = true;
        this.end();
        this.pauseVisible();
        this.path = path;
        this.started = Date.now();
        this.human = false;
        this.signalType = undefined;
        this.visibleMs = 0;
        this.moves = 0;
        this.moveAt = -Infinity;
        this.moveX = undefined;
        this.moveY = undefined;
        this.maxScroll = 0;
        this.left = false;
        this.ending = false;
        this.queue = [];
        this.resetting = false;
        this.resumeVisible();
    }
    properties() { return { human_signal: this.human, human_signal_type: this.signalType || 'none' }; }
    mark(type) {
        var _a;
        if (this.human || this.mode === 'off' || this.hosted())
            return;
        this.human = true;
        this.signalType = type;
        this.pauseVisible();
        const buffered = this.queue;
        this.queue = [];
        try {
            (_a = this.sender) === null || _a === void 0 ? void 0 : _a.call(this, 'human_signal_detected', { ...this.properties(), human_signal_type: type, ms_since_load: Date.now() - this.started }, Date.now());
        }
        catch ( /* continue flushing */_b) { /* continue flushing */ }
        for (const item of buffered) {
            try {
                item.send({ ...item.props, ...this.properties() }, item.time);
            }
            catch ( /* one failed delivery must not prevent the rest */_c) { /* one failed delivery must not prevent the rest */ }
        }
    }
    submit(name, props, time, send, explicit = isExplicitAction(name)) {
        if (!this.resetting && this.win.location.pathname !== this.path)
            this.reset();
        // Hosted extension onboarding is exempt. It cannot inspect management APIs.
        const hosted = this.hosted();
        if (this.mode === 'off' || hosted) {
            send({ ...props, ...this.properties(), ...(hosted ? { build_type: props.build_type || 'unknown' } : {}) }, time);
            return;
        }
        if (name === 'page_left') {
            if (props.route && props.route !== this.path) {
                send(props, time);
                return;
            }
            if (this.left)
                return;
            this.left = true;
            this.ending = false;
            this.queue = [];
            if (this.mode !== 'strict' || this.human)
                send({ ...props, ...this.properties() }, time);
            return;
        }
        if (explicit) {
            this.left = false;
            this.mark('pointer');
        }
        if (this.human || (isPageView(name) && this.mode === 'soft'))
            send({ ...props, ...this.properties() }, time);
        // Keep all buffered events: a later-interacting human must not lose events.
        else if (!this.left)
            this.queue.push({ send, props, time });
    }
    end() {
        if (this.left || this.ending || this.mode === 'off' || this.hosted())
            return;
        this.ending = true;
        this.queue = this.human ? this.queue : [];
        if (this.sender)
            this.sender('page_left', { route: this.path, seconds_on_page: Math.round((Date.now() - this.started) / 1000), max_scroll_percent: this.maxScroll, ...this.properties() }, Date.now());
        if (!this.sender)
            this.left = true;
    }
    dispose() { this.pauseVisible(); for (const remove of this.removers)
        remove(); this.queue = []; }
}
exports.HumanSignal = HumanSignal;
let instance;
function getHumanSignal() {
    if (!instance) {
        const configured = window.HUMAN_GATE_MODE;
        instance = new HumanSignal(configured === 'off' || configured === 'strict' ? configured : exports.HUMAN_GATE_MODE);
    }
    return instance;
}

return exports;})();
(() => {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  // Handle OAuth callback params
  const oauthUser = params.get('oauth_user');
  const oauthName = params.get('oauth_name');
  const oauthEmail = params.get('oauth_email');
  const oauthPicture = params.get('oauth_picture');
  const oauthCompleted = !!(oauthUser && /^[a-zA-Z0-9_-]{8,80}$/.test(oauthUser));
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
  const CHINESE_RE = /[㐀-鿿豈-﫿]/u;
  const SAVE_LIMIT = 100; // the server enforces the same limits: a saved item is at most 100 characters, speech goes in portions of 100
  let format = settings.format || 'symbol';
  let translationDefault = settings.translationDefault !== false;
  let layers = { hanzi:settings.layers?.hanzi !== false, pinyin:settings.layers?.pinyin !== false, translation:!!settings.layers?.translation };
  const SIZE_LIMITS={hanzi:[14,40],pinyin:[8,24],english:[10,28]};
  let textSizes={hanzi:26,pinyin:12,english:13};
  for(const name of Object.keys(textSizes))textSizes[name]=Math.max(SIZE_LIMITS[name][0],Math.min(SIZE_LIMITS[name][1],Number(settings.textSizes?.[name])||textSizes[name]));
  let exercise = null, mode = 'pinyin', translationSession = null, translationJob = 0, translateTimer = null;
  const sourceTag = params.get('source') || 'direct';
  async function api(path, method = 'GET', body) {
    const response = await fetch('/api' + path, { method, headers:{ 'content-type':'application/json', 'x-ctp-user':user }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) { const detail = await response.json().catch(() => ({})); throw Object.assign(new Error(detail.error || `HTTP ${response.status}`), { status:response.status }); }
    return response.headers.get('content-type')?.includes('application/json') ? response.json() : response;
  }
  function track(name, properties = {}, originalTime = Date.now()) {
    const gate=__humanSignal.getHumanSignal();gate.setSender((event,props,time)=>track(event,props,time));
    const internal=__humanSignal.internalTraffic();
    const eventProperties={...properties,client:'website',source:sourceTag,occurred_at:new Date(originalTime).toISOString(),internal_traffic:internal || properties.internal_traffic===true};
    gate.submit(name,eventProperties,originalTime,(props,time)=>api('/events','POST',{name,properties:{...props,occurred_at:new Date(time).toISOString()}}).catch(()=>{}));
  }
  if(window.HUMAN_GATE_MODE!=='off')track('page_viewed');
  function saveSettings() { localStorage.setItem('ctpWebsiteSettings', JSON.stringify({ format, translationDefault, layers, textSizes })); }
  function applyTextSizes(){for(const [name,value] of Object.entries(textSizes)){document.documentElement.style.setProperty(`--ctp-${name}-size`,`${value}px`);const output=$(`site-size-${name}`);if(output)output.textContent=`${value} px`;}}
  function changeTextSize(name,delta){textSizes[name]=Math.max(SIZE_LIMITS[name][0],Math.min(SIZE_LIMITS[name][1],textSizes[name]+delta));applyTextSizes();saveSettings();track('text_size_changed',{target:`website_${name}`,value:textSizes[name]});}
  applyTextSizes();
  if(oauthCompleted)track('login_completed',{method:'google'});
  function py(text) {
    const toneType = format === 'num' ? 'num' : format === 'none' ? 'none' : 'symbol';
    return CTPText.pinyinLine(text, { toneType, separator:format === 'symbol-space' ? '  ' : ' ' });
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
  const SENTENCE_RE=/(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))*(?:[。！？!?]|\.(?![A-Za-z0-9]))+[”’」』）)"']*|(?:[^。！？!?.]|\.(?=[A-Za-z0-9]))+/g;
  const splitSentences=text=>text.match(SENTENCE_RE)||[];
  const translatable=text=>splitSentences(text).map(s=>s.trim()).filter(s=>s&&CHINESE_RE.test(s));
  const translationCache=new Map();
  function computeParts(text=$('source').value) {
    return { hanzi:text, pinyin:py(text), english:translatable(text).map(sentence=>translationCache.get(sentence)).filter(Boolean).join(' ') };
  }
  function setLayer(name,on) {
    layers[name]=on;
    const button=$(name==='translation'?'translation-toggle':name+'-toggle');
    button.classList.toggle('is-on',on);button.setAttribute('aria-pressed',String(on));
  }
  function renderInterlinear() {
    const output=$('interlinear-output'), text=$('source').value;
    output.replaceChildren();
    for (const sentence of splitSentences(text)) {
      const chunk=document.createElement('span');chunk.className='chunk';
      if (layers.translation && CHINESE_RE.test(sentence)) {
        const english=document.createElement('div');const value=translationCache.get(sentence.trim());
        english.className='gloss-en'+(value?'':' placeholder');english.textContent=value || '···';chunk.append(english);
      }
      const hanzi=document.createElement('span');hanzi.className='gloss-zh';
      if (!layers.hanzi && layers.pinyin) {
        hanzi.classList.add('py-only');hanzi.textContent=py(sentence);
      } else if (layers.hanzi && layers.pinyin) {
        const readings=CTPText.syllables(sentence,{toneType:format==='num'?'num':format==='none'?'none':'symbol'});
        let at=0;
        for (const char of sentence) {
          if (CHINESE_RE.test(char)) { const ruby=document.createElement('ruby'), rt=document.createElement('rt');ruby.append(char);rt.textContent=readings[at];ruby.append(rt);hanzi.append(ruby); }
          else hanzi.append(char);
          at++;
        }
      } else if (layers.hanzi) hanzi.textContent=sentence;
      if (layers.hanzi || layers.pinyin) chunk.append(hanzi);
      output.append(chunk);
    }
  }
  async function translateSentences(text, job) {
    const missing=[...new Set(translatable(text))].filter(sentence=>!translationCache.has(sentence));
    if (!missing.length) return;
    try {
      const session=await translator(); if(job!==translationJob)return;
      const results=await Promise.all(missing.map(async sentence=>{
        if(session) return session.translate(sentence);
        return localGloss(sentence) || '';
      }));
      if(job!==translationJob)return;
      missing.forEach((sentence,index)=>translationCache.set(sentence,results[index]));
      renderInterlinear();track('translation_used',{method:session?'browser_model':'dictionary',length:text.length});
    } catch (e) {
      if(job!==translationJob)return;
      missing.forEach(sentence=>translationCache.set(sentence,localGloss(sentence)||''));renderInterlinear();track('translation_failed',{error_type:e.name||'error'});
    }
  }
  function updateContextTools() {
    if (!$('context-tools')) return;
    const text=$('source').value.trim();
    const field=$('source');
    const selection=field.value.slice(field.selectionStart,field.selectionEnd);
    const character=/^[\u3400-\u9fff]$/.test(selection)?selection:(Array.from(text).find(char=>/[\u3400-\u9fff]/.test(char))||'');
    $('context-tools').hidden=!character;
    const listening=new URL('https://uranbekanarbaev.dev/');
    listening.hash=new URLSearchParams({text,intent:'slow-listening',source:'pinyin'}).toString();
    $('context-tts').href=listening.href;
    $('context-writing').href='https://hsk-tutor.com/'+encodeURIComponent(character);
    $('context-character').textContent=character;
  }
  $('source').addEventListener('select',updateContextTools);
  function render() {
    const text=$('source').value; renderInterlinear(); updateContextTools();
    clearTimeout(translateTimer);const job=++translationJob;
    if(layers.translation&&text.trim())translateTimer=setTimeout(()=>translateSentences(text,job),400);
  }
  // Speech goes to the voice service in portions of 100 characters, one after the other, within a
  // daily allowance per user (the server answers 429 when it is used up). Listen again to stop.
  const speaker=CTPText.createSpeaker(async portion=>(await api('/tts','POST',{ text:portion })).blob());
  function setListening(on) { const button=$('listen'); if(!button)return; button.classList.toggle('is-on',on); button.setAttribute('aria-pressed',String(on)); button.firstChild.textContent=on?'■':'🔊'; button.querySelector('span').textContent=on?'Stop':'Listen'; }
  async function speak(text) {
    if (speaker.busy) { speaker.stop(); return; }
    const spoken=String(text || '').trim();
    if (!CTPText.splitForSpeech(spoken).length) { $('converter-status').textContent='Enter Chinese text first.'; return; }
    track('tts_requested',{ length:spoken.length, location:'website' });
    setListening(true); $('converter-status').textContent='';
    try {
      const result=await speaker.play(spoken,(n,total)=>{ if(total>1)$('converter-status').textContent=`Listening… ${n} / ${total}`; });
      if (result.total>1) $('converter-status').textContent='';
      track('tts_played',{ provider:'local_backend', portions:result.played, stopped:result.stopped, characters_read:CTPText.splitForSpeech(spoken).slice(0,result.played).join('').length });
    } catch (e) {
      // Out of allowance is a rule, not an outage: no other voice takes over.
      if (e.status===429) { $('converter-status').textContent=e.message; track('tts_limit_reached'); }
      else if (!e.played && 'speechSynthesis' in window) {
        const utterance = new SpeechSynthesisUtterance(spoken); utterance.lang = 'zh-CN'; speechSynthesis.speak(utterance); track('tts_played',{ provider:'browser_fallback',characters_read:spoken.length });
        $('converter-status').textContent='The local voice service is unavailable; using your browser voice instead.';
      } else $('converter-status').textContent = e.message || 'Audio is not available on this device.';
    } finally { setListening(false); }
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
      // The answer is accepted written with tone marks, tone numbers or no tones: show all three.
      const variants=result.answer.variants || { marks:result.answer.pinyin };
      const ways=document.createElement('div'); ways.className='reveal-pinyin'; ways.setAttribute('aria-label','Ways to write the pinyin');
      for (const [key,label] of [['marks','tone marks'],['numbers','tone numbers'],['plain','no tones']]) {
        if (!variants[key]) continue;
        const way=document.createElement('span'); way.className='reveal-way';
        const code=document.createElement('code'); code.textContent=variants[key];
        const caption=document.createElement('small'); caption.textContent=label;
        way.append(code,caption); ways.append(way);
      }
      const meaning=document.createElement('div'); meaning.className='reveal-meaning'; meaning.textContent=result.answer.meaning || '';
      reveal.append(hanzi,' ',audio,ways,meaning); reveal.classList.remove('hidden');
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
  function toggleLayer(name) {
    const enabled=!layers[name];
    if(!enabled && !Object.entries(layers).some(([other,on])=>other!==name&&on)) { $('converter-status').textContent='Keep at least one display layer on.'; return; }
    setLayer(name,enabled);saveSettings();render();track('result_visibility_changed',{field:name,on:enabled});
  }
  let inputMetricTimer=null;
  $('source').oninput=()=>{render();clearTimeout(inputMetricTimer);inputMetricTimer=setTimeout(()=>track('converter_text_entered',{length:$('source').value.length,has_chinese:CHINESE_RE.test($('source').value)}),500);};
  $('hanzi-toggle').onclick=()=>toggleLayer('hanzi');$('pinyin-toggle').onclick=()=>toggleLayer('pinyin');$('translation-toggle').onclick=()=>toggleLayer('translation');
  $('save').onclick=async()=>{
    const primary=$('source').value.trim(),converted=composedText().trim(),fromComposer=!primary&&!!converted;
    const original=primary||converted,text=CTPText.firstCharacters(original,SAVE_LIMIT);if(!text){$('converter-status').textContent='Enter Chinese text or convert pinyin first.';return;}
    if(!isGoogleUser){$('converter-status').textContent='Sign in with Google to save vocabulary.';flashLogin();track('vocabulary_save_blocked',{reason:'not_signed_in'});return;}
    const shortened=text!==original,parts=fromComposer?{hanzi:text,pinyin:py(text),english:''}:computeParts(text);
    try { const result=await api('/vocabulary','POST',{text,pinyin:parts.pinyin,meaning:parts.english,source:fromComposer?'website_pinyin_to_chinese':'website'});$('converter-status').textContent=`✓ Saved (${result.used} / 500 characters)${shortened?` — first ${SAVE_LIMIT} characters saved.`:''}`;$('save').classList.add('saved');$('save').firstChild.textContent='★';track('vocabulary_saved',{length:text.length,hanzi_count:result.used,shortened,has_translation:!!parts.english,input_mode:fromComposer?'pinyin_to_chinese':'chinese_to_pinyin'}); }
    catch(e){$('converter-status').textContent=e.message;track('vocabulary_save_failed',{reason:e.message});}
  };
  $('listen').onclick=()=>speak($('source').value.trim());
  async function copyParts(build,success,event) { const value=build(computeParts());if(!value)return;try{await navigator.clipboard.writeText(value);$('converter-status').textContent=success;track(event);}catch{$('converter-status').textContent='Could not copy the result.';} }
  $('copy').onclick=()=>copyParts(parts=>parts.pinyin,'Pinyin copied.','pinyin_copied');
  $('copy-both').onclick=()=>copyParts(parts=>[parts.hanzi,parts.pinyin].filter(Boolean).join('\n'),'Chinese text and pinyin copied.','hanzi_and_pinyin_copied');
  $('copy-all').onclick=()=>copyParts(parts=>[parts.hanzi,parts.pinyin,parts.english].filter(Boolean).join('\n'),'Chinese text, pinyin and English copied.','hanzi_pinyin_english_copied');
  $('open-dictionary').onclick=()=>selectTab('dictionary');
  const CANDIDATES_SHOWN=10;
  let imeLoading=null, composed=null, picks={}, activeStart=null, breaks=[], lastPinyin='';
  function loadIme() {
    if(PinyinIME.isLoaded())return Promise.resolve();if(imeLoading)return imeLoading;
    imeLoading=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/vendor/ime-data.js';script.onload=()=>{PinyinIME.load(self.PINYIN_IME_DATA);resolve();};script.onerror=()=>{imeLoading=null;reject(new Error('Could not load the pinyin dictionary.'));};document.head.append(script);});return imeLoading;
  }
  const isWord=part=>part.kind==='word';
  const pickedText=part=>isWord(part)&&picks[part.start]?picks[part.start].text:part.text;
  const composedText=()=>composed?composed.parts.map(pickedText).join(''):'';
  const activePart=()=>composed&&composed.parts.find(part=>isWord(part)&&part.start===activeStart);
  function resetComposer(){ $('pinyin-input').value='';picks={};breaks=[];activeStart=null;convertComposer(); }
  function convertComposer(){const value=$('pinyin-input').value;composed=value.trim()&&PinyinIME.isLoaded()?PinyinIME.convert(value,{breaks}):null;const words=composed?composed.parts.filter(isWord):[];for(const key of Object.keys(picks)){const part=words.find(word=>word.start===+key);if(!part||part.raw!==picks[key].raw||!part.alts.includes(picks[key].text))delete picks[key];}if(!words.some(word=>word.start===activeStart))activeStart=words.length?words[words.length-1].start:null;lastPinyin=value;drawComposer();}
  function drawComposer(){const preview=$('pinyin-preview'),candidates=$('pinyin-candidates'),text=composedText();preview.replaceChildren();candidates.replaceChildren();$('pinyin-insert').disabled=!text;$('pinyin-copy-chinese').classList.toggle('hidden',!text);if(!composed)return;for(const part of composed.parts){if(!isWord(part)){preview.append(part.text);continue;}const segment=document.createElement('button');segment.type='button';segment.className='seg'+(part.start===activeStart?' active':'');segment.textContent=pickedText(part);segment.dataset.start=part.start;segment.title=part.raw;preview.append(segment);}const part=activePart();if(!part)return;const current=pickedText(part),from=Math.floor(Math.max(part.alts.indexOf(current),0)/CANDIDATES_SHOWN)*CANDIDATES_SHOWN;for(const alt of part.alts.slice(from,from+CANDIDATES_SHOWN)){const button=document.createElement('button');button.type='button';button.className='cand '+(alt===current?'active':'');button.textContent=alt;button.dataset.alt=alt;candidates.append(button);}if(part.splits){const split=document.createElement('button');split.type='button';split.className='cand split';split.textContent='Split';split.dataset.split='1';candidates.append(split);}}
  function insertComposed(){const text=composedText();if(!text)return;const start=$('source').selectionStart,end=$('source').selectionEnd;$('source').setRangeText(text,start,end,'end');resetComposer();render();$('source').focus();track('pinyin_input_inserted',{length:text.length,choices:Object.keys(picks).length});}
  for (const id of ['pinyin-preview','pinyin-candidates','pinyin-insert','pinyin-copy-chinese']) {
    const element = $(id);
    if (element) element.addEventListener('mousedown', event => event.preventDefault());
  }
  $('pinyin-preview').onclick=event=>{const segment=event.target.closest('.seg');if(!segment)return;activeStart=+segment.dataset.start;drawComposer();};
  $('pinyin-candidates').onclick=event=>{const button=event.target.closest('.cand');if(!button)return;const part=activePart();if(!part)return;if(button.dataset.split){breaks=[...new Set([...breaks,...(part.splits||[])])].sort((a,b)=>a-b);convertComposer();track('pinyin_input_word_split');}else{picks[part.start]={raw:part.raw,text:button.dataset.alt};drawComposer();track('pinyin_input_candidate_picked');}};
  $('pinyin-insert').onclick=insertComposed;
  const copyChinese = $('pinyin-copy-chinese');
  if (copyChinese) copyChinese.onclick=async()=>{const text=composedText();if(!text)return;try{await navigator.clipboard.writeText(text);$('converter-status').textContent='Chinese text copied.';track('pinyin_input_chinese_copied',{length:text.length});}catch{$('converter-status').textContent='Could not copy the Chinese text.';}};
  $('pinyin-input').oninput=()=>{const value=$('pinyin-input').value;let same=0;while(same<value.length&&same<lastPinyin.length&&value[same]===lastPinyin[same])same++;breaks=breaks.filter(at=>at<=same);activeStart=null;if(PinyinIME.isLoaded())convertComposer();};
  $('pinyin-input').onkeydown=event=>{if(event.isComposing)return;if(event.key==='Enter'){event.preventDefault();insertComposed();}else if(event.key==='Escape'&&$('pinyin-input').value){event.preventDefault();resetComposer();}else if((event.key==='ArrowDown'||event.key==='ArrowUp')&&activePart()?.alts.length>1){event.preventDefault();const part=activePart(),now=part.alts.indexOf(pickedText(part));picks[part.start]={raw:part.raw,text:part.alts[(now+(event.key==='ArrowDown'?1:-1)+part.alts.length)%part.alts.length]};drawComposer();}};
  async function setPinyinInputMode(on) {
    $('pinyin-input-toggle').setAttribute('aria-pressed', String(on));
    $('pinyin-input-toggle').classList.toggle('is-on', on);
    $('pinyin-input-panel').classList.toggle('hidden', !on);
    if (!on) return;
    $('pinyin-input').focus();
    try { await loadIme(); convertComposer(); }
    catch (e) { $('converter-status').textContent = e.message; }
  }
  $('pinyin-input-toggle').onclick=()=>setPinyinInputMode($('pinyin-input-toggle').getAttribute('aria-pressed')!=='true');
  function lightStars(rating=0){$('stars').querySelectorAll('button').forEach(star=>star.classList.toggle('lit',+star.dataset.rating<=rating));}
  $('stars').onmouseover=event=>{const star=event.target.closest('button[data-rating]');if(star)lightStars(+star.dataset.rating);};$('stars').onmouseleave=()=>lightStars();$('stars').onclick=event=>{const star=event.target.closest('button[data-rating]');if(!star)return;const rating=+star.dataset.rating;lightStars(rating);track('rating_submitted',{rating,destination:rating>=4?'chrome_web_store':'feedback_form'});window.open(rating>=4?'https://chromewebstore.google.com/detail/chinese-to-pinyin/ljjmbedihaoacgeedgbkmakoibkekimn/reviews':'https://forms.gle/9WpsTgVc8vbn2Yrs7','_blank','noopener');};
  $('check').onclick=()=>checkAnswer($('exercise-answer').value); $('exercise-answer').onkeydown=e=>{if(e.key==='Enter')checkAnswer(e.target.value);}; $('next').onclick=nextExercise;
  $('play-prompt').onclick=()=>speak(exercise?.text); $('speak-answer').onclick=recognize;
  $('anki').onclick=()=>{if(!isGoogleUser){$('budget').textContent='Sign in with Google to export.';flashLogin();return;}track('export_requested',{format:'anki'});location.href='/api/export/anki?user='+encodeURIComponent(user);}; $('pdf').onclick=()=>{if(!isGoogleUser){$('budget').textContent='Sign in with Google to export.';flashLogin();return;}track('export_requested',{format:'pdf'});location.href='/api/export/pdf?user='+encodeURIComponent(user);};
  $('translation-default').classList.toggle('on',translationDefault);$('translation-default').setAttribute('aria-pressed',String(translationDefault));
  $('translation-default').onclick=()=>{translationDefault=!translationDefault;$('translation-default').classList.toggle('on',translationDefault);$('translation-default').setAttribute('aria-pressed',String(translationDefault));saveSettings();track('translation_default_changed',{on:translationDefault});};
  document.querySelectorAll('[data-site-size]').forEach(button=>button.onclick=()=>changeTextSize(button.dataset.siteSize,+button.dataset.delta));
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
  if(!translationDefault) layers.translation=false;
  setLayer('hanzi',layers.hanzi);setLayer('pinyin',layers.pinyin);setLayer('translation',layers.translation);
  render();
  if (params.get('mode') === 'pinyin-to-hanzi') void setPinyinInputMode(true);
  if(params.get('notice')==='tts_limit')$('converter-status').textContent='Daily voice limit reached (3,000 characters). Try again tomorrow.';track('website_opened',{tab:params.get('tab')||'converter',signed_in:isGoogleUser});
  if(['dictionary','exercises','settings'].includes(params.get('tab')))selectTab(params.get('tab'));
})();
