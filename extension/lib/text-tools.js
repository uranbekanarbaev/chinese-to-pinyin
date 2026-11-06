/* Small helpers shared by the toolbar popup, the in-page panel and the website (as CTPText).

   syllables(text, options) / pinyinLine(text, options)
     The pinyin of a text. Syllables come from pinyin-pro read over the whole text, so a polyphone
     like 行 is read in context (yín háng, not yín xíng), and only hanzi become syllables: digits,
     Latin words and punctuation stay exactly as written. pinyin-pro's own joined output splits every
     character — "23" turns into "2 3", "iPhone" into "i P h o n e", "[14]" into "[ 1 4 ]" — which is
     what copying pinyin used to put on the clipboard.

   splitForSpeech(text, max) / firstCharacters(text, max)
     The voice service takes short portions: a text is cut into portions of at most `max`
     characters, at sentence ends first, then at commas, and only then in the middle of a run.

   createSpeaker(fetchAudio)
     Speaks a long text portion by portion: fetches the next portion while the current one plays,
     and can be stopped. The service side enforces the same limits (see backend/server.js). */
(function (root) {
  'use strict';

  const SPEECH_PORTION = 100;            // characters per request to the voice service
  const HANZI = /[\u3400-\u9fff\uf900-\ufaff]/u;
  const OPENING = '([{（【《〈「『“‘';
  const CLOSING = ')]}）】》〉」』”’';
  const STOPS = ',.;:!?，。；：！？、…';
  const JOINERS = ".,:'’-";              // inside a word: 3.5  1,000  10:30  don't  2020-2024
  const isAlnum = ch => ch !== undefined && /[A-Za-z0-9]/.test(ch);
  const isWord = kind => kind === 'syllable' || kind === 'word';
  const length = text => Array.from(text).length;

  // One syllable (or the character itself, for anything that is not hanzi) per character. CTPReadings
  // (readings.js) reads the whole text and fixes the polyphones pinyin-pro gets wrong in context; without
  // it pinyin-pro alone is used.
  function syllables(text, options = {}) {
    const toneType = options.toneType || 'symbol';
    const chars = Array.from(String(text || ''));
    if (root.CTPReadings) return root.CTPReadings.syllables(chars.join(''), options);
    const P = root.PinyinPro;
    let result = null;
    try { result = P.pinyin(chars.join(''), { toneType, type: 'array' }); } catch (e) { result = null; }
    if (Array.isArray(result) && result.length === chars.length) return result;
    return chars.map(ch => (HANZI.test(ch) ? P.pinyin(ch, { toneType }) : ch));
  }

  function pinyinLine(text, options = {}) {
    const separator = options.separator || ' ';
    const chars = Array.from(String(text || ''));
    const readings = syllables(text, options);
    let out = '', last = 'start', gap = false;
    const put = (kind, value) => {
      let space = '';
      if (last === 'start' || last === 'newline') space = '';
      else if (gap) space = ' ';
      else if (isWord(last) && isWord(kind)) space = separator;
      else if (last === 'stop' && (isWord(kind) || kind === 'open')) space = ' ';
      else if (kind === 'open' && isWord(last)) space = ' ';
      else if (last === 'close' && isWord(kind)) space = ' ';
      out += space + value; last = kind; gap = false;
    };
    for (let i = 0; i < chars.length;) {
      const ch = chars[i];
      if (ch === '\n') { out = out.replace(/ +$/, '') + '\n'; last = 'newline'; gap = false; i++; continue; }
      if (/\s/.test(ch)) { gap = true; i++; continue; }
      if (HANZI.test(ch)) { put('syllable', readings[i]); i++; continue; }
      if (isAlnum(ch)) {
        let j = i + 1;
        while (j < chars.length) {
          if (isAlnum(chars[j])) j++;
          else if (JOINERS.includes(chars[j]) && isAlnum(chars[j + 1])) j += 2;
          else break;
        }
        if (chars[j] === '%') j++;
        put('word', chars.slice(i, j).join('')); i = j; continue;
      }
      put(OPENING.includes(ch) ? 'open' : CLOSING.includes(ch) ? 'close' : STOPS.includes(ch) ? 'stop' : 'other', ch);
      i++;
    }
    return out.replace(/ +$/, '').replace(/ +\n/g, '\n');
  }

  const firstCharacters = (text, max) => Array.from(String(text || '')).slice(0, max).join('').trim();

  // Pack pieces into portions of at most `max` characters; a piece that is too long on its own
  // is cut at its commas, and failing that every `max` characters.
  function splitForSpeech(text, max = SPEECH_PORTION) {
    const lines = String(text || '').split(/\n+/).map(line => line.trim()).filter(Boolean);
    const sentence = /[^。！？!?；;]+(?:[。！？!?；;]+|\.(?![A-Za-z0-9])|$)[”’」』）)"']*|[。！？!?；;]+[”’」』）)"']*/g;
    const clause = /[^，,、：:]+[，,、：:]*|[，,、：:]+/g;
    const pieces = [];
    for (const line of lines) {
      for (const unit of line.match(sentence) || [line]) {
        if (length(unit) <= max) { pieces.push(unit); continue; }
        for (const part of unit.match(clause) || [unit]) {
          const chars = Array.from(part);
          for (let at = 0; at < chars.length; at += max) pieces.push(chars.slice(at, at + max).join(''));
        }
      }
    }
    const portions = [];
    let current = '';
    for (const piece of pieces) {
      const glue = /[A-Za-z0-9]$/.test(current) && /^[A-Za-z0-9]/.test(piece) ? ' ' : '';
      if (current && length(current) + glue.length + length(piece) <= max) current += glue + piece;
      else { if (current) portions.push(current); current = piece; }
    }
    if (current) portions.push(current);
    return portions.map(portion => portion.trim()).filter(portion => /[\p{L}\p{N}]/u.test(portion));
  }

  // fetchAudio(portionText) → Promise<Blob>. play() resolves { played, total, stopped } when the
  // text has been spoken (or stopped), and rejects with the fetch/playback error — annotated
  // with how many portions had been spoken by then.
  function createSpeaker(fetchAudio, options = {}) {
    const max = options.max || SPEECH_PORTION;
    let session = null;
    return {
      get busy() { return session !== null; },
      stop() { if (session) session.stop(); },
      async play(text, onProgress) {
        if (session) session.stop();
        const portions = splitForSpeech(text, max);
        const result = { played: 0, total: portions.length, stopped: false };
        if (!portions.length) return result;
        const mine = session = {
          stopped: false, audio: null, release: null,
          stop() { this.stopped = true; if (this.audio) this.audio.pause(); if (this.release) this.release(); },
        };
        const fetchAt = index => { const request = new Promise(resolve => resolve(fetchAudio(portions[index]))); request.catch(() => {}); return request; };
        try {
          let pending = fetchAt(0);
          for (let i = 0; i < portions.length; i++) {
            const blob = await pending;
            if (mine.stopped) break;
            pending = i + 1 < portions.length ? fetchAt(i + 1) : null;   // fetch the next one while this one plays
            if (onProgress) onProgress(i + 1, portions.length);
            await new Promise((resolve, reject) => {
              const url = URL.createObjectURL(blob);
              const audio = mine.audio = new (options.Audio || root.Audio)(url);
              const finish = () => { URL.revokeObjectURL(url); mine.audio = null; mine.release = null; };
              mine.release = () => { finish(); resolve(); };
              audio.onended = () => { finish(); resolve(); };
              audio.onerror = () => { finish(); reject(new Error('Could not play audio')); };
              Promise.resolve(audio.play()).catch(error => { finish(); reject(error); });
            });
            if (mine.stopped) break;
            result.played = i + 1;
          }
          result.stopped = mine.stopped;
          return result;
        } catch (error) {
          error.played = result.played; error.total = result.total;
          throw error;
        } finally {
          if (session === mine) session = null;
        }
      },
    };
  }

  const api = { SPEECH_PORTION, syllables, pinyinLine, splitForSpeech, firstCharacters, createSpeaker };
  root.CTPText = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
