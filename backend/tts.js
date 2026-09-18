'use strict';
/**
 * 5-provider TTS chain with circuit breaker + load balancing.
 * Priority (cheapest-first): Google → AWS → Baidu → Tencent → iFlytek
 *
 * Gender mapping follows the same logic as chinese-text-to-speech's
 * voice_gender.py: everything defaults to female; only explicit male aliases
 * and "male" itself map to male. AWS has no Mandarin male voice and is
 * skipped for male requests.
 */

const crypto = require('node:crypto');
const https  = require('node:https');
const fs     = require('node:fs');

// ─── Circuit Breaker ────────────────────────────────────────────────────────

const BREAKER_THRESHOLD  = 5;
const BREAKER_COOLDOWN   = 30_000;  // ms
const MAX_ATTEMPTS       = 3;
const MAX_CYCLES         = 3;
const RETRY_DELAY        = 500;     // ms between same-provider retries

class CircuitBreaker {
  constructor() { this._fails = {}; this._opened = {}; }
  isOpen(name) {
    const t = this._opened[name];
    if (!t) return false;
    if (Date.now() - t < BREAKER_COOLDOWN) return true;
    this._fails[name] = 0; delete this._opened[name]; return false;
  }
  success(name) { this._fails[name] = 0; delete this._opened[name]; }
  failure(name) {
    const n = (this._fails[name] || 0) + 1;
    this._fails[name] = n;
    if (n >= BREAKER_THRESHOLD && !this._opened[name]) {
      this._opened[name] = Date.now();
      console.warn(`[TTS] circuit breaker OPEN for ${name} after ${n} consecutive failures`);
    }
  }
}
const breaker = new CircuitBreaker();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ─── Voice Map ──────────────────────────────────────────────────────────────

const VOICES = {
  google:  { female: 'cmn-CN-Standard-A', male: 'cmn-CN-Standard-B' },
  aws:     { female: 'Zhiyu',              male: null },
  baidu:   { female: 5003,                 male: 106  },
  tencent: { female: 101001,               male: 101004 },
  iflytek: { female: 'x_xiaoyan',          male: 'x_yifeng' },
};
const PROVIDER_ORDER = ['google', 'aws', 'baidu', 'tencent', 'iflytek'];
const _MALE_ALIASES = new Set([
  'x_laoma', 'x_yifeng', 'x4_lingfeizhe_assist',
  'zhiyun', 'zhiyun2', 'zhihua', 'male',
]);

function normalizeGender(v) { return _MALE_ALIASES.has(v) ? 'male' : 'female'; }

// ─── HTTP helper ─────────────────────────────────────────────────────────────

function httpsRequest(hostname, path, method, headers, body) {
  return new Promise((resolve, reject) => {
    const buf = body ? (Buffer.isBuffer(body) ? body : Buffer.from(body)) : Buffer.alloc(0);
    const req = https.request(
      { hostname, path, method,
        headers: { ...headers, 'Content-Length': buf.length } },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({
          status: res.statusCode, headers: res.headers,
          body: Buffer.concat(chunks),
        }));
      },
    );
    req.setTimeout(20_000, () => req.destroy(new Error('HTTPS timeout')));
    req.on('error', reject);
    if (buf.length) req.write(buf);
    req.end();
  });
}
const post = (hostname, path, headers, body) =>
  httpsRequest(hostname, path, 'POST', headers, body);

// ─── Google Cloud TTS ────────────────────────────────────────────────────────

let _googleToken = null, _googleExpiry = 0, _googleKey = null;

function loadGoogleKey() {
  if (_googleKey) return _googleKey;
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!credPath) throw new Error('GOOGLE_APPLICATION_CREDENTIALS not set');
  if (!fs.existsSync(credPath)) throw new Error(`Google credentials file not found: ${credPath}`);
  _googleKey = JSON.parse(fs.readFileSync(credPath, 'utf8'));
  return _googleKey;
}

async function getGoogleToken() {
  if (_googleToken && Date.now() < _googleExpiry) return _googleToken;
  const key = loadGoogleKey();
  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  };
  const hdr = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const pld = Buffer.from(JSON.stringify(claim)).toString('base64url');
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(`${hdr}.${pld}`);
  const jwt = `${hdr}.${pld}.${sign.sign(key.private_key, 'base64url')}`;
  const body = `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`;
  const resp = await post('oauth2.googleapis.com', '/token',
    { 'Content-Type': 'application/x-www-form-urlencoded' }, body);
  const data = JSON.parse(resp.body.toString());
  if (!data.access_token) throw new Error(`Google OAuth failed: ${resp.body.toString().slice(0, 200)}`);
  _googleToken = data.access_token;
  _googleExpiry = Date.now() + 3_500_000;
  return _googleToken;
}

async function googleSynthesize(text, rate, voice) {
  const token = await getGoogleToken();
  const resp = await post('texttospeech.googleapis.com', '/v1/text:synthesize',
    { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    JSON.stringify({
      input: { text },
      voice: { languageCode: 'cmn-CN', name: voice },
      audioConfig: { audioEncoding: 'MP3', speakingRate: Math.max(0.25, Math.min(4.0, rate)) },
    }),
  );
  if (resp.status !== 200) throw new Error(`Google TTS HTTP ${resp.status}: ${resp.body.toString().slice(0, 200)}`);
  const data = JSON.parse(resp.body.toString());
  if (!data.audioContent) throw new Error('Google TTS returned empty audio');
  return Buffer.from(data.audioContent, 'base64');
}

// ─── AWS Polly (SigV4) ───────────────────────────────────────────────────────

function awsSigV4(region, service, secretKey, accessKeyId, method, host, path, body) {
  const now = new Date();
  const dateStamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  const amzDate  = now.toISOString().replace(/[:-]/g, '').slice(0, 15) + 'Z';
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const canonHeaders = `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`;
  const signedHdrs   = 'content-type;host;x-amz-date';
  const canonReq = [method, path, '', canonHeaders, signedHdrs, bodyHash].join('\n');
  const credScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const strToSign = ['AWS4-HMAC-SHA256', amzDate, credScope,
    crypto.createHash('sha256').update(canonReq).digest('hex')].join('\n');
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  const sigKey = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, dateStamp), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', sigKey).update(strToSign).digest('hex');
  return {
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credScope}, SignedHeaders=${signedHdrs}, Signature=${signature}`,
  };
}

async function awsSynthesize(text, _rate, voice) {
  const keyId  = process.env.AWS_ACCESS_KEY_ID;
  const secret = process.env.AWS_SECRET_ACCESS_KEY;
  const region = process.env.AWS_REGION || 'us-east-1';
  if (!keyId || !secret) throw new Error('AWS credentials not configured');
  const host = `polly.${region}.amazonaws.com`;
  const path = '/v1/speech';
  const body = JSON.stringify({ Text: text, OutputFormat: 'mp3', VoiceId: voice, Engine: 'standard' });
  const sig = awsSigV4(region, 'polly', secret, keyId, 'POST', host, path, body);
  const resp = await post(host, path, { 'Content-Type': 'application/json', ...sig }, body);
  if (resp.status !== 200) throw new Error(`AWS Polly HTTP ${resp.status}: ${resp.body.toString().slice(0, 200)}`);
  if (!resp.body.length) throw new Error('AWS Polly returned empty audio');
  return resp.body;
}

// ─── Baidu TTS ───────────────────────────────────────────────────────────────

let _baiduToken = null, _baiduExpiry = 0;

async function getBaiduToken() {
  if (_baiduToken && Date.now() < _baiduExpiry) return _baiduToken;
  const key    = process.env.BAIDU_API_KEY;
  const secret = process.env.BAIDU_SECRET_KEY;
  if (!key || !secret) throw new Error('Baidu credentials not configured');
  const qs = `grant_type=client_credentials&client_id=${encodeURIComponent(key)}&client_secret=${encodeURIComponent(secret)}`;
  const resp = await post('aip.baidubce.com', `/oauth/2.0/token?${qs}`,
    { 'Content-Type': 'application/x-www-form-urlencoded' }, '');
  const data = JSON.parse(resp.body.toString());
  if (!data.access_token) throw new Error(`Baidu token failed: ${resp.body.toString().slice(0, 200)}`);
  _baiduToken  = data.access_token;
  _baiduExpiry = Date.now() + ((data.expires_in || 2592000) - 86400) * 1000;
  return _baiduToken;
}

async function baiduSynthesize(text, _rate, per) {
  const token = await getBaiduToken();
  const body = new URLSearchParams({
    tex: text, tok: token, cuid: 'ctp-backend',
    ctp: 1, lan: 'zh', per, aue: 3, spd: 5, pit: 5, vol: 5,
  }).toString();
  const resp = await post('tsn.baidu.com', '/text2audio',
    { 'Content-Type': 'application/x-www-form-urlencoded' }, body);
  const ct = resp.headers['content-type'] || '';
  if (ct.startsWith('audio')) {
    if (!resp.body.length) throw new Error('Baidu TTS returned empty audio');
    return resp.body;
  }
  throw new Error(`Baidu TTS error: ${resp.body.toString().slice(0, 200)}`);
}

// ─── Tencent Cloud TTS (TC3-HMAC-SHA256) ─────────────────────────────────────

async function tencentSynthesize(text, rate, voiceType) {
  const secretId  = process.env.TENCENT_SECRET_ID;
  const secretKey = process.env.TENCENT_SECRET_KEY;
  const region    = process.env.TENCENT_REGION || 'ap-singapore';
  if (!secretId || !secretKey) throw new Error('Tencent credentials not configured');
  const host    = 'tts.tencentcloudapi.com';
  const action  = 'TextToVoice';
  const version = '2019-08-23';
  const now     = Math.floor(Date.now() / 1000);
  const date    = new Date(now * 1000).toISOString().slice(0, 10);
  const speed   = Math.max(-2, Math.min(2, (rate - 1.0) * 2));
  const payload = JSON.stringify({
    Text: text,
    SessionId: crypto.randomUUID(),
    VoiceType: voiceType,
    Codec: 'mp3',
    Speed: speed,
  });
  const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
  const hmac256 = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  const canonHeaders = `content-type:application/json\nhost:${host}\n`;
  const signedHdrs   = 'content-type;host';
  const canonReq = ['POST', '/', '', canonHeaders, signedHdrs, sha256(payload)].join('\n');
  const credScope = `${date}/tts/tc3_request`;
  const strToSign = ['TC3-HMAC-SHA256', now, credScope, sha256(canonReq)].join('\n');
  const kDate    = hmac256(`TC3${secretKey}`, date);
  const kService = hmac256(kDate, 'tts');
  const kSigning = hmac256(kService, 'tc3_request');
  const signature = hmac256(kSigning, strToSign).toString('hex');
  const auth = `TC3-HMAC-SHA256 Credential=${secretId}/${credScope}, SignedHeaders=${signedHdrs}, Signature=${signature}`;
  const resp = await post(host, '/', {
    'Content-Type': 'application/json',
    Host: host,
    'X-TC-Action': action,
    'X-TC-Version': version,
    'X-TC-Timestamp': String(now),
    'X-TC-Region': region,
    Authorization: auth,
  }, payload);
  const data = JSON.parse(resp.body.toString());
  if (data.Response?.Error) throw new Error(`Tencent TTS: ${data.Response.Error.Code} — ${data.Response.Error.Message}`);
  if (!data.Response?.Audio) throw new Error('Tencent TTS returned no audio');
  return Buffer.from(data.Response.Audio, 'base64');
}

// ─── iFlytek TTS (WebSocket) ─────────────────────────────────────────────────

const IFLYTEK_HOST = 'tts-api-sg.xf-yun.com';
const IFLYTEK_PATH = '/v2/tts';
const IFLYTEK_MIN_BYTES = 1024;

async function iflytekSynthesize(text, rate, vcn) {
  const appid     = process.env.IFLYTEK_APPID;
  const apiKey    = process.env.IFLYTEK_API_KEY;
  const apiSecret = process.env.IFLYTEK_API_SECRET;
  if (!appid || !apiKey || !apiSecret) throw new Error('iFlytek credentials not configured');
  const date      = new Date().toUTCString();
  const sigOrigin = `host: ${IFLYTEK_HOST}\ndate: ${date}\nGET ${IFLYTEK_PATH} HTTP/1.1`;
  const sig       = crypto.createHmac('sha256', apiSecret).update(sigOrigin).digest('base64');
  const authOrigin = `api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${sig}"`;
  const auth       = Buffer.from(authOrigin).toString('base64');
  const url        = `wss://${IFLYTEK_HOST}${IFLYTEK_PATH}?authorization=${encodeURIComponent(auth)}&date=${encodeURIComponent(date)}&host=${IFLYTEK_HOST}`;
  const speed      = Math.max(0, Math.min(100, Math.floor(50 + (rate - 1.0) * 50)));
  return new Promise((resolve, reject) => {
    const chunks = [];
    const ws = new WebSocket(url);
    const timer = setTimeout(() => { ws.close(); reject(new Error('iFlytek TTS timeout')); }, 20_000);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        common: { app_id: appid },
        business: { aue: 'lame', auf: 'audio/L16;rate=16000', vcn, speed, volume: 50, pitch: 50, bgs: 0, tte: 'utf8' },
        data: { status: 2, text: Buffer.from(text, 'utf8').toString('base64') },
      }));
    });
    ws.addEventListener('message', ({ data }) => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg.code !== 0) {
        clearTimeout(timer); ws.close();
        return reject(new Error(`iFlytek error ${msg.code}: ${msg.message}`));
      }
      if (msg.data?.audio) chunks.push(Buffer.from(msg.data.audio, 'base64'));
      if (msg.data?.status === 2) {
        clearTimeout(timer); ws.close();
        const audio = Buffer.concat(chunks);
        if (audio.length < IFLYTEK_MIN_BYTES) return reject(new Error(`iFlytek voice '${vcn}' not authorized on this AppID`));
        resolve(audio);
      }
    });
    ws.addEventListener('error', e => { clearTimeout(timer); reject(new Error(`iFlytek WebSocket error: ${e.message}`)); });
    ws.addEventListener('close', () => { clearTimeout(timer); });
  });
}

// ─── Circuit-breaker wrapper ──────────────────────────────────────────────────

async function attemptProvider(name, call) {
  if (breaker.isOpen(name)) {
    console.warn(`[TTS] skipping ${name} — circuit breaker open`);
    return null;
  }
  let lastErr;
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    try {
      const audio = await call();
      if (!audio || !audio.length) throw new Error(`${name} returned empty audio`);
      breaker.success(name);
      return audio;
    } catch (e) {
      lastErr = e;
      breaker.failure(name);
      console.warn(`[TTS] ${name} attempt ${i}/${MAX_ATTEMPTS}: ${e.message}`);
      if (i < MAX_ATTEMPTS) await sleep(RETRY_DELAY);
    }
  }
  throw lastErr;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Synthesize text to MP3.
 * @param {string} text - Chinese text to synthesize
 * @param {{ voice?: string, rate?: number }} opts
 *   voice: 'female'|'male' (or legacy iFlytek/Tencent alias)
 *   rate: 0.5–2.0 (browser-style speed multiplier)
 * @returns {Promise<{ audio: Buffer, provider: string }>}
 */
async function synthesize(text, { voice = 'female', rate = 1.0 } = {}) {
  const gender    = normalizeGender(voice);
  const lastErrors = {};
  for (let cycle = 1; cycle <= MAX_CYCLES; cycle++) {
    for (const name of PROVIDER_ORDER) {
      const voiceId = VOICES[name][gender];
      if (voiceId === null || voiceId === undefined) continue;
      try {
        let audio;
        if      (name === 'google')  audio = await attemptProvider(name, () => googleSynthesize(text, rate, voiceId));
        else if (name === 'aws')     audio = await attemptProvider(name, () => awsSynthesize(text, rate, voiceId));
        else if (name === 'baidu')   audio = await attemptProvider(name, () => baiduSynthesize(text, rate, voiceId));
        else if (name === 'tencent') audio = await attemptProvider(name, () => tencentSynthesize(text, rate, voiceId));
        else if (name === 'iflytek') audio = await attemptProvider(name, () => iflytekSynthesize(text, rate, voiceId));
        if (audio) {
          console.log(`[TTS] OK via ${name} (cycle ${cycle}, gender=${gender})`);
          return { audio, provider: name };
        }
        lastErrors[name] = 'circuit breaker open';
      } catch (e) {
        lastErrors[name] = e.message;
      }
    }
    console.warn(`[TTS] cycle ${cycle}/${MAX_CYCLES} exhausted for gender=${gender}`);
  }
  const detail = Object.entries(lastErrors).map(([k, v]) => `${k}: ${v}`).join('; ');
  throw new Error(`All TTS providers failed after ${MAX_CYCLES} cycles — ${detail}`);
}

module.exports = { synthesize, normalizeGender };
