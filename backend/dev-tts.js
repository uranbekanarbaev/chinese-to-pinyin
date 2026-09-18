const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = Number(process.env.CTP_TTS_PORT || 8000);

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readJson(req, limit = 10_000) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > limit) reject(Object.assign(new Error('Request too large'), { status: 413 }));
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', chunk => { error += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(error || `${command} exited ${code}`)));
  });
}

async function synthesize(text, rate) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ctp-tts-'));
  const aiff = path.join(dir, 'speech.aiff');
  const mp3 = path.join(dir, 'speech.mp3');
  try {
    const wordsPerMinute = String(Math.round(175 * Math.max(0.5, Math.min(2, Number(rate) || 1))));
    await run('/usr/bin/say', ['-v', 'Ting-Ting', '-r', wordsPerMinute, '-o', aiff, text]);
    await run('/opt/homebrew/bin/ffmpeg', ['-loglevel', 'error', '-y', '-i', aiff, '-codec:a', 'libmp3lame', '-q:a', '5', mp3]);
    return await fs.readFile(mp3);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/health') {
      return json(res, 200, { ok: true, provider: 'macos-say-local', port: PORT });
    }
    if (req.method === 'POST' && req.url === '/api/voice/tts/speak') {
      const body = await readJson(req);
      const text = String(body.text || '').trim();
      if (!text || text.length > 500) return json(res, 400, { detail: 'Text must contain 1–500 characters.' });
      const audio = await synthesize(text, body.rate);
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': audio.length, 'cache-control': 'no-store' });
      return res.end(audio);
    }
    return json(res, 404, { detail: 'Not found' });
  } catch (error) {
    return json(res, error.status || 500, { detail: error.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`CTP local TTS: http://127.0.0.1:${PORT}`);
});
