const telemetry = require('./backend-telemetry.cjs');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Load .env before anything else reads process.env
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq < 1) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (k && !(k in process.env)) process.env[k] = v;
    }
  }
} catch {}
const PDFDocument = require('pdfkit');
const { openDb, validUser, hanziCount, list, save, remove, attempts, saveAttempt, saveEvent, speechUsage, reserveSpeech, releaseSpeech, VOCABULARY_LIMIT, SPEECH_PORTION_LIMIT, SPEECH_DAILY_LIMIT } = require('./db');
const { MODES, chooseExercise, isCorrect, pinyinVariants } = require('./exercises');
const { entryFor, DEFAULT_EXERCISES } = require('./data');
const tts = require('./tts');

const SITE = path.resolve(__dirname, '../website');
const EXT = path.resolve(__dirname, '../extension/lib');
const FONT = process.env.CTP_PDF_FONT || '/System/Library/Fonts/Supplemental/Arial Unicode.ttf';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png' };
async function recordEvent(db, user, name, properties = {}) {
  const safeProps = JSON.stringify(properties).slice(0, 5000);
  await saveEvent(db, user, name, safeProps);
  // Keep buffered browser occurrence times; server-originated events use receipt time.
  const receivedAt = Date.now();
  const originalTime = typeof properties.occurred_at === 'string' ? Date.parse(properties.occurred_at) : NaN;
  const eventTime = Number.isFinite(originalTime) && originalTime >= receivedAt - 7 * 86400000 && originalTime <= receivedAt + 60000 ? originalTime : receivedAt;
  const apiKey = process.env.CTP_AMPLITUDE_API_KEY;
  if (apiKey && process.env.CTP_DISABLE_REMOTE_METRICS !== '1') {
    fetch('https://api2.amplitude.com/2/httpapi', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({api_key:apiKey,events:[{event_type:name,user_id:validUser(user)?user:undefined,platform:'CTP Web',app_version:'2.0.0',time:eventTime,event_properties:properties}]}) }).catch(() => {});
  }
}
function json(res, status, value) { res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); res.end(JSON.stringify(value)); }
function userFrom(req, url) { return req.headers['x-ctp-user'] || url.searchParams.get('user'); }
function isGoogleUser(user) { return validUser(user) && String(user).startsWith('google_'); }
function cookieValue(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}
function readBody(req, max = 25_000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if (data.length > max) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); } });
    req.on('error', reject);
  });
}
function escapeCell(value) { return String(value || '').replace(/[\t\r\n]+/g, ' ').replace(/^([=+@-])/, "'$1"); }
function ankiTsv(rows) { return '\ufeff' + rows.map(r => [r.text, r.pinyin, r.meaning, r.level || ''].map(escapeCell).join('\t')).join('\r\n') + '\r\n'; }
async function proxyTts(text) {
  const endpoint=process.env.CTP_TTS_BACKEND_URL;
  if(!endpoint) throw new Error('CTP_TTS_BACKEND_URL is not configured');
  const target=new URL('/api/tts',endpoint).toString();
  let failure;
  for(let attempt=0;attempt<3;attempt+=1){
    try {
      const response=await fetch(target,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text})});
      if(response.ok)return Buffer.from(await response.arrayBuffer());
      failure=new Error(`TTS backend HTTP ${response.status}`);
    } catch(error) { failure=error; }
  }
  throw failure || new Error('TTS backend failed');
}
function createHandler(db) {
  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    try {
      const origin = req.headers.origin || '';
      if (/^chrome-extension:\/\/[a-z]{32}$/.test(origin)) {
        res.setHeader('access-control-allow-origin', origin);
        res.setHeader('vary', 'Origin');
        res.setHeader('access-control-allow-headers', 'content-type, x-ctp-user');
        res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('access-control-allow-credentials', 'true');
      }
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (pathname === '/api/health') return json(res, 200, { ok:true, version:'2.0.0', tts:'5-provider-chain', translation:'browser-side' });

      // OAuth 2.0 login → redirect to Google
      if (pathname === '/api/oauth/login' && req.method === 'GET') {
        await telemetry.emit('oauth_start','oauth',{},req,'started');
        const clientId = process.env.GOOGLE_CLIENT_ID;
        if (!clientId) {await telemetry.emit('oauth_failure','oauth',{error_code:'OAUTH_NOT_CONFIGURED'},req,'failure');return json(res, 500, { error:'OAuth not configured' });}
        const redirectUri = (process.env.CTP_OAUTH_REDIRECT || 'http://localhost:8787') + '/oauth/callback';
        const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', 'openid email profile');
        authUrl.searchParams.set('access_type', 'online');
        authUrl.searchParams.set('prompt', 'select_account');
        res.writeHead(302, { location: authUrl.toString() });
        return res.end();
      }

      // OAuth 2.0 callback from Google
      if (pathname === '/oauth/callback' && req.method === 'GET') {
        await telemetry.emit('oauth_callback','oauth',{},req,'started');
        const code = url.searchParams.get('code');
        const baseUrl = process.env.CTP_OAUTH_REDIRECT || 'http://localhost:8787';
        if (!code) { await telemetry.emit('oauth_failure','oauth',{error_code:'OAUTH_CODE_MISSING'},req,'failure');res.writeHead(302, { location: baseUrl + '/?oauth_error=no_code' }); return res.end(); }
        try {
          const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code, client_id: process.env.GOOGLE_CLIENT_ID,
              client_secret: process.env.GOOGLE_CLIENT_SECRET,
              redirect_uri: baseUrl + '/oauth/callback',
              grant_type: 'authorization_code',
            }).toString(),
          });
          const tokenData = await tokenResp.json();
          if (!tokenData.access_token) throw new Error('token_failed');
          const userResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { authorization: `Bearer ${tokenData.access_token}` }
          });
          const info = await userResp.json();
          const userId = 'google_' + (info.sub || '').replace(/\D/g, '').slice(0, 64);
          if (!validUser(userId)) throw new Error('invalid_sub');
          telemetry.bindAnonymous(req,userId);
          await recordEvent(db, userId, 'oauth_login', { email: info.email, provider: 'google' });
          const dest = new URL(baseUrl + '/');
          dest.searchParams.set('oauth_user', userId);
          dest.searchParams.set('oauth_name', info.name || info.email || 'User');
          dest.searchParams.set('oauth_email', info.email || '');
          if (typeof info.picture === 'string' && /^https:\/\//.test(info.picture)) dest.searchParams.set('oauth_picture', info.picture);
          // Cookie lets other surfaces on this origin (e.g. the browser extension, via /api/whoami)
          // recognize the same signed-in identity without sharing localStorage across contexts.
          res.setHeader('set-cookie', `ctp_user=${userId}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`);
          await telemetry.emit('oauth_success','oauth',{provider:'google'},req);
          res.writeHead(302, { location: dest.toString() });
        } catch (e) {
          await telemetry.emit('oauth_failure','oauth',{error_code:'OAUTH_CALLBACK_FAILED'},req,'failure');
          res.writeHead(302, { location: baseUrl + '/?oauth_error=' + encodeURIComponent(e.message) });
        }
        return res.end();
      }

      // Sign out: clear the identity cookie so /api/whoami stops reporting this session.
      if (pathname === '/api/oauth/logout' && req.method === 'GET') {
        const baseUrl = process.env.CTP_OAUTH_REDIRECT || 'http://localhost:8787';
        res.setHeader('set-cookie', 'ctp_user=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
        res.writeHead(302, { location: baseUrl + '/' });
        return res.end();
      }

      // Lets the extension (a separate storage context from the website) discover
      // whether the user already signed in with Google in this browser.
      if (pathname === '/api/whoami' && req.method === 'GET') {
        const cookieUser = cookieValue(req, 'ctp_user');
        return json(res, 200, { user: isGoogleUser(cookieUser) ? cookieUser : null });
      }

      if (pathname.startsWith('/api/')) {
        const user = userFrom(req, url);
        if (pathname === '/api/events' && req.method === 'POST') {
          const body = await readBody(req);
          if (!/^[a-z0-9_.-]{3,80}$/i.test(body.name || '')) return json(res, 400, { error:'Invalid event' });
          const props = JSON.stringify(body.properties || {}).slice(0, 5000);
          await recordEvent(db, user, body.name, JSON.parse(props));
          return json(res, 200, { ok:true });
        }
        if (!validUser(user)) return json(res, 400, { error:'Missing/invalid local user ID' });
        telemetry.bindAnonymous(req,user);
        if (pathname === '/api/vocabulary' && req.method === 'GET') {
          if (!isGoogleUser(user)) return json(res, 401, { error:'Sign in with Google to use My dictionary' });
          const rows = await list(db, user); return json(res, 200, { items:rows, used:rows.reduce((n, r) => n + hanziCount(r.text), 0), limit:VOCABULARY_LIMIT });
        }
        if (pathname === '/api/vocabulary' && req.method === 'POST') {
          if (!isGoogleUser(user)) return json(res, 401, { error:'Sign in with Google before saving vocabulary' });
          const item = await readBody(req); const result = await save(db, user, item); await recordEvent(db,user,result.ok?'backend_vocabulary_saved':'backend_vocabulary_save_failed',{status:result.status||200,hanzi_count:hanziCount(item.text||''),source:item.source||'unknown'}); return json(res, result.status || 200, result);
        }
        if (pathname === '/api/vocabulary' && req.method === 'DELETE') {
          if (!isGoogleUser(user)) return json(res, 401, { error:'Sign in with Google to edit My dictionary' });
          const body = await readBody(req); await remove(db, user, String(body.text || '')); return json(res, 200, { ok:true });
        }
        if (pathname === '/api/lookup' && req.method === 'GET') return json(res, 200, entryFor((url.searchParams.get('text') || '').slice(0, 20)));
        if (pathname === '/api/exercises/next' && req.method === 'GET') {
          const mode = url.searchParams.get('mode') || 'pinyin';
          if (!MODES.has(mode)) return json(res, 400, { error:'Invalid mode' });
          const recentAttempts = await attempts(db, user);
          const selected = chooseExercise(await list(db, user), recentAttempts, mode);
          return json(res, 200, selected);
        }
        if (pathname === '/api/exercises/answer' && req.method === 'POST') {
          const body = await readBody(req);
          if (!MODES.has(body.mode)) return json(res, 400, { error:'Invalid mode' });
          const saved = await list(db, user); const known = saved.some(r => r.text === body.text) || DEFAULT_EXERCISES.some(r => r.text === body.text);
          if (!known) return json(res, 400, { error:'Unknown exercise' });
          const exercise = saved.find(r => r.text === body.text) || DEFAULT_EXERCISES.find(r => r.text === body.text) || entryFor(body.text);
          const correct = isCorrect(body.mode, body.answer, exercise);
          await saveAttempt(db, user, body.text, body.mode, correct);
          await telemetry.emit('exercise_answered','practice',{score:correct?1:0},req);
          await recordEvent(db,user,'backend_exercise_answered',{mode:body.mode,correct});
          return json(res, 200, { correct, answer:{ ...exercise, variants:pinyinVariants(exercise.pinyin) } });
        }
        if (pathname === '/api/export/anki' && req.method === 'GET') {
          if (!isGoogleUser(user)) return json(res, 401, { error:'Sign in with Google before exporting vocabulary' });
          const rows=await list(db,user);const body = ankiTsv(rows);await recordEvent(db,user,'backend_export_completed',{format:'anki',item_count:rows.length});res.writeHead(200, { 'content-type':'text/tab-separated-values; charset=utf-8', 'content-disposition':'attachment; filename="ctp-vocabulary-anki.tsv"' }); return res.end(body);
        }
        if (pathname === '/api/export/pdf' && req.method === 'GET') {
          if (!isGoogleUser(user)) return json(res, 401, { error:'Sign in with Google before exporting vocabulary' });
          const rows=await list(db,user);await recordEvent(db,user,'backend_export_completed',{format:'pdf',item_count:rows.length});const pdf = new PDFDocument({ size:'A4', margin:42, info:{Title:'Vocabulary - pinyinconvert.com', Author:'pinyinconvert.com'} });
          res.writeHead(200, { 'content-type':'application/pdf', 'content-disposition':'attachment; filename="ctp-vocabulary.pdf"' }); pdf.pipe(res);
          if (fs.existsSync(FONT)) pdf.font(FONT);
          const page={width:pdf.page.width,height:pdf.page.height,left:42,right:42,top:42,bottom:42};
          const columns={text:page.left,pinyin:page.left+156,meaning:page.left+322,right:page.width-page.right};
          const printableWidth=columns.right-page.left;
          const date=new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date());
          let pageNumber=0;
          const drawHeader=()=>{
            pageNumber+=1;
            pdf.fillColor('#2458d6').roundedRect(page.left,page.top,21,21,4).fill();
            pdf.fillColor('#ffffff').fontSize(13).text('拼',page.left,page.top+3,{width:21,align:'center',lineBreak:false});
            pdf.fillColor('#172033').fontSize(9).text('pinyinconvert.com',page.left+29,page.top+6,{lineBreak:false});
            const metadata=`Page ${pageNumber}   ${date}   ${rows.length} ${rows.length===1?'entry':'entries'}`;
            pdf.fontSize(9).text(metadata,page.left,page.top+6,{width:printableWidth,align:'right',lineBreak:false});
            pdf.strokeColor('#2458d6').lineWidth(1.4).moveTo(page.left,page.top+30).lineTo(columns.right,page.top+30).stroke();
            pdf.fillColor('#46536a').fontSize(8).text('CHINESE',columns.text,page.top+43,{characterSpacing:0.8,lineBreak:false});
            pdf.text('PINYIN',columns.pinyin,page.top+43,{characterSpacing:0.8,lineBreak:false});
            pdf.text('MEANING',columns.meaning,page.top+43,{characterSpacing:0.8,lineBreak:false});
            pdf.strokeColor('#cfd7e4').lineWidth(0.6).moveTo(page.left,page.top+58).lineTo(columns.right,page.top+58).stroke();
            return page.top+66;
          };
          let y=drawHeader();
          const measureRow=row=>{
            const pinyinHeight=pdf.fontSize(10).heightOfString(row.pinyin||'—',{width:columns.meaning-columns.pinyin-14,lineGap:1});
            const meaningHeight=pdf.fontSize(10).heightOfString(row.meaning||'—',{width:columns.right-columns.meaning,lineGap:1});
            return Math.max(25,pinyinHeight+12,meaningHeight+12);
          };
          for(const row of rows){
            const rowHeight=measureRow(row);
            if(y+rowHeight>page.height-page.bottom){pdf.addPage();if(fs.existsSync(FONT))pdf.font(FONT);y=drawHeader();}
            pdf.fillColor('#172033').fontSize(16).text(row.text||'—',columns.text,y+4,{width:columns.pinyin-columns.text-14,lineBreak:false});
            pdf.fillColor('#29364c').fontSize(10).text(row.pinyin||'—',columns.pinyin,y+7,{width:columns.meaning-columns.pinyin-14,lineGap:1});
            pdf.fillColor('#29364c').fontSize(10).text(row.meaning||'—',columns.meaning,y+7,{width:columns.right-columns.meaning,lineGap:1});
            y+=rowHeight;
            pdf.strokeColor('#d9dfe8').lineWidth(0.45).moveTo(page.left,y).lineTo(columns.right,y).stroke();
          }
          if(!rows.length)pdf.fillColor('#68758a').fontSize(10).text('No saved vocabulary yet.',page.left,y+12);
          pdf.end(); return;
        }
        if (pathname === '/api/tts' && req.method === 'POST') {
          const body = await readBody(req); const text = String(body.text || '').trim();
          const characters = Array.from(text).length;
          if (!characters) return json(res, 400, { error:'TTS text must not be empty' });
          if (characters > SPEECH_PORTION_LIMIT) return json(res, 400, { error:`Voice portions are limited to ${SPEECH_PORTION_LIMIT} characters`, limit:SPEECH_PORTION_LIMIT });
          // Every user has a daily allowance of speech; it is booked before the paid call and given back if the call fails.
          if (!(await reserveSpeech(db, user, characters))) {
            const usage = await speechUsage(db, user);
            await recordEvent(db,user,'backend_tts_limit_reached',{used:usage.used,limit:usage.limit});
            await telemetry.emit('limit_blocked','tts',{limit_type:'daily'},req,'blocked');
            return json(res, 429, { error:`Daily voice limit reached (${SPEECH_DAILY_LIMIT.toLocaleString('en-US')} characters). Try again tomorrow.`, ...usage });
          }
          let speech;
          try { speech = await tts.synthesize(text, { voice: body.voice, rate: body.rate || 1.0 }); }
          catch (e) { await releaseSpeech(db, user, characters); throw e; }
          await recordEvent(db,user,'backend_tts_completed',{length:characters,provider:speech.provider});
          await telemetry.emit('generation_completed','tts',{chars_generated:characters,provider:['google','tencent','iflytek','azure','openai','elevenlabs'].includes(speech.provider)?speech.provider:'other'},req);
          res.writeHead(200, { 'content-type':'audio/mpeg', 'cache-control':'no-store', 'x-tts-provider': speech.provider }); return res.end(speech.audio);
        }
        return json(res, 404, { error:'Unknown API endpoint' });
      }
      if (req.method !== 'GET') return json(res, 405, { error:'Method not allowed' });
      let file;
      if (pathname.startsWith('/vendor/')) file = path.join(EXT, path.basename(pathname));
      else file = path.resolve(SITE, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!file.startsWith(pathname.startsWith('/vendor/') ? EXT + path.sep : SITE + path.sep)) return json(res, 403, { error:'Forbidden' });
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error:'Not found' });
      res.writeHead(200, { 'content-type':MIME[path.extname(file)] || 'application/octet-stream', 'cache-control':'no-cache' }); fs.createReadStream(file).pipe(res);
    } catch (e) { if (!res.headersSent) json(res, e.status || 500, { error:e.message }); else res.destroy(e); }
  };
}
async function start(port = Number(process.env.CTP_PORT || 8787), file = process.env.CTP_DB_PATH) {
  const db = await openDb(file);
  const server = http.createServer(telemetry.instrumentHandler(createHandler(db)));
  // Docker gateway reaches this container over infra_net; the public listener remains Nginx only.
  server.listen(port, '0.0.0.0', () => console.log(`CTP backend listening on :${server.address().port}`));
  return { server, db };
}
if (require.main === module) start().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { createHandler, start, ankiTsv, proxyTts };
