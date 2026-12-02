/* CTPSmart — "the result always arrives": the device first, our server when the device cannot answer in time.
   The same file runs on the website and in the extension (and in Node for the tests).

   smart.run({ feature, local, ready, warm })
     • starts the work on the device (which may still be downloading its model)
     • calls the server at once when the device fails, or after a short wait when it is slow or still downloading
     • delivers exactly one result: the first good one; the later one is dropped
     • fails only when the device AND the server (with its retries) have both failed
     • meanwhile keeps downloading the model in the background (see keeper) so the next request stays on the device

   Server errors are retried a few times; a server that keeps failing is left alone for a while (circuit breaker); a "too many
   requests" answer is respected. Background downloads back off from 5 s to 5 min, stop after a number of tries and start again
   when the connection comes back, so a bad network never turns into a loop that spams the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CTPSmartFactory = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULTS = {
    translate: { coldMs: 2500, readyMs: 9000, timeoutMs: 25000 },
    tts: { coldMs: 1800, readyMs: 8000, timeoutMs: 25000 },
    stt: { coldMs: 3000, readyMs: 25000, timeoutMs: 60000 },
  };
  const fail = (code, message, extra) => Object.assign(new Error(message || code), { code }, extra);

  function create(options = {}) {
    const base = String(options.apiBase || '').replace(/\/+$/, '');
    // speech and speech recognition come from the company's speech server (site.config.json speechApi; the extension passes it too)
    const speechBase = String(options.speechBase || '').replace(/\/+$/, '');
    const platform = options.platform || 'website';
    const doFetch = options.fetch || ((...args) => fetch(...args));
    const now = options.now || (() => Date.now());
    const later = options.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const cancel = options.clearTimeout || (id => clearTimeout(id));
    const online = options.isOnline || (() => typeof navigator === 'undefined' || navigator.onLine !== false);
    const timing = {};
    for (const name of Object.keys(DEFAULTS)) timing[name] = { ...DEFAULTS[name], ...(options.timing || {})[name] };
    const retryDelays = options.retryDelays || [700, 2200];
    const breakerLimit = options.breakerLimit || 4, breakerMs = options.breakerMs || 20000;
    const track = (name, props) => { try { if (options.track) options.track(name, { ...props, platform }); } catch (e) { /* metrics never break a feature */ } };
    const sleep = ms => new Promise(resolve => later(resolve, ms));

    // ── the server ─────────────────────────────────────────────────────────
    const breakers = {};                     // per feature: { fails, openUntil }
    const breaker = feature => breakers[feature] || (breakers[feature] = { fails: 0, openUntil: 0 });

    async function once(feature, path, init) {
      const control = new AbortController();
      let timer;
      const limit = new Promise((_, reject) => { timer = later(() => { control.abort(); reject(fail('timeout', 'The server did not answer in time')); }, timing[feature].timeoutMs); });
      try {
        return await Promise.race([limit, (async () => {
          const res = await doFetch(/^https?:/.test(path) ? path : base + path, { ...init, signal: control.signal, credentials: 'omit' });
          if (!res.ok) throw fail('http', 'Server answered ' + res.status, { status: res.status, retryAfter: Number(res.headers.get('retry-after')) || 0 });
          if (feature === 'tts') { const blob = await res.blob(); if (!blob.size) throw fail('empty'); return blob; }
          const data = await res.json();
          const text = data && (typeof data.text === 'string' ? data.text : typeof data.translation === 'string' ? data.translation : data.transcript);
          if (typeof text !== 'string' || !text.trim()) throw fail('empty', 'The server sent no text');
          return text.trim();
        })()]);
      } finally { cancel(timer); }
    }

    // `stop()` says the result is no longer needed (the device already answered)
    async function request(feature, path, init, stop = () => false) {
      const state = breaker(feature);
      if (now() < state.openUntil) throw fail('breaker', 'The server is resting after repeated errors');
      let last;
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        if (stop()) throw fail('not-needed');
        if (!online()) throw fail('offline', 'No internet connection');
        try {
          const value = await once(feature, path, init);
          state.fails = 0; state.openUntil = 0;
          return value;
        } catch (error) {
          last = error;
          const status = error.status || 0;
          if (status === 429) {                                      // the limit: wait only if the server asks for a short pause
            if (error.retryAfter && error.retryAfter <= 5 && attempt < retryDelays.length) { await sleep(error.retryAfter * 1000); continue; }
            break;
          }
          if (status >= 400 && status < 500 && status !== 408) break; // our request is wrong or refused: the same one will be refused again
          if (attempt < retryDelays.length) await sleep(retryDelays[attempt]);
        }
      }
      if (!last.status || last.status >= 500) { state.fails++; if (state.fails >= breakerLimit) state.openUntil = now() + breakerMs; }
      throw last;
    }

    const json = value => ({ method: 'POST', headers: { 'content-type': 'application/json', 'x-ctp-platform': platform }, body: JSON.stringify(value) });
    const api = {
      translate: (text, from, stop) => request('translate', speechBase + '/api/translate', json({ text, from: from === 'en' ? 'en' : 'zh', to: from === 'en' ? 'zh' : 'en' }), stop),
      tts: (text, voice, rate, stop) => request('tts', speechBase + '/api/voice/tts/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, rate, voice: voice === 'male' ? 'x_yifeng' : 'x_xiaoyan' }) }, stop),
      stt: (wav, lang, stop) => {
        const form = new FormData();
        form.append('audio', wav instanceof Blob ? wav : new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
        return request('stt', speechBase + '/api/voice/stt/record?language=' + (lang === 'en' ? 'en' : 'zh'), { method: 'POST', body: form }, stop);
      },
    };

    // ── background downloads of the models ─────────────────────────────────────────
    const keeper = (() => {
      const jobs = new Map();
      const first = options.keeperFirstMs || 5000, max = options.keeperMaxMs || 300000, tries = options.keeperTries || 10;
      function attempt(name) {
        const job = jobs.get(name);
        if (!job || job.running || job.done) return;
        cancel(job.timer); job.timer = null;
        if (!online()) return;                               // wake() continues when the connection is back
        job.running = true; job.count++;
        Promise.resolve().then(() => job.load(job.count)).then(() => { job.done = true; job.running = false; if (job.count > 1) track('local_model_recovered', { source: name, attempt: job.count }); }, () => {
          job.running = false;
          if (job.count >= tries) { track('local_model_gave_up', { source: name, attempt: job.count }); return; }
          const delay = Math.min(max, first * 2 ** (job.count - 1));
          job.timer = later(() => attempt(name), delay);
        });
      }
      return {
        keep(name, load) {
          const job = jobs.get(name);
          if (job) { if (!job.done && !job.running && !job.timer) { job.count = 0; attempt(name); } return; }   // asked again after giving up: start over
          jobs.set(name, { load, count: 0, running: false, done: false, timer: null });
          attempt(name);
        },
        // the connection is back, or the person returned to the page
        wake() { for (const [name, job] of jobs) if (!job.done && !job.running) { job.count = 0; attempt(name); } },
        state: name => { const job = jobs.get(name); return job ? { count: job.count, done: job.done, running: job.running, waiting: !!job.timer } : null; },
      };
    })();
    if (typeof addEventListener === 'function' && options.listen !== false) {
      addEventListener('online', () => { for (const s of Object.values(breakers)) { s.fails = 0; s.openUntil = 0; } keeper.wake(); });
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keeper.wake(); });
    }

    // ── one result, from whoever has it first ───────────────────────────────────
    // task: { feature, local?: () => Promise, ready?: () => boolean, remote: (stop) => Promise, warm?: [name, load], good?: value => boolean }
    function run(task) {
      const { feature } = task, started = now();
      const good = task.good || (value => value !== null && value !== undefined && value !== '');
      const isReady = !!(task.local && task.ready && task.ready());
      if (task.warm && !isReady) keeper.keep(task.warm[0], task.warm[1]);
      return new Promise((resolve, reject) => {
        let done = false, timer = null, remoteStarted = false, localOver = !task.local, remoteOver = false, localError, remoteError;
        const win = (value, source) => {
          if (done) return;
          done = true; cancel(timer);
          track('result_delivered', { feature, source, ms: now() - started });
          resolve({ value, source });
        };
        const lose = () => {
          if (done || !localOver || !remoteOver) return;
          done = true; cancel(timer);
          track('result_failed', { feature, ms: now() - started, local_error: String(localError?.code || localError?.name || 'none'), server_error: String(remoteError?.status || remoteError?.code || 'error') });
          reject(fail('all-failed', 'Neither this device nor the server could answer', { local: localError, server: remoteError }));
        };
        const startRemote = reason => {
          if (done || remoteStarted) return;
          remoteStarted = true; cancel(timer);
          track('server_fallback_started', { feature, reason });
          Promise.resolve().then(() => task.remote(() => done)).then(value => {
            if (!good(value)) throw fail('empty');
            win(value, 'server');
          }).catch(error => {
            remoteOver = true; remoteError = error;
            if (!done && !localOver) track('server_fallback_failed', { feature, reason: String(error.status || error.code || 'error') });
            lose();
          });
        };
        if (!task.local) { startRemote('no_local'); return; }
        timer = later(() => startRemote(isReady ? 'slow' : 'not_ready'), isReady ? timing[feature].readyMs : timing[feature].coldMs);
        Promise.resolve().then(task.local).then(value => {
          if (!good(value)) throw fail('empty');
          win(value, 'device');
        }).catch(error => {
          localOver = true; localError = error;
          startRemote('local_error');
          lose();
        });
      });
    }

    return { run, api, keeper, timing, platform };
  }
  return { create };
});
