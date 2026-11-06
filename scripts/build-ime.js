#!/usr/bin/env node
/**
 * build-ime.js — builds extension/lib/ime-data.js, the dictionary behind the popup's
 * "Pinyin → 汉字" input (extension/lib/pinyin-ime.js).
 *
 * Usage: node scripts/build-ime.js [path/to/jieba/dict.txt] [--min-freq=N] [--hsk=file] [--out=file]
 *
 * Nothing is downloaded — point it at a local copy of jieba's dict.txt (`pip install jieba`
 * puts it next to the package; JIEBA_DICT works too). Sources:
 *   - word frequencies: jieba dict.txt — MIT License, Copyright (c) 2013 Sun Junyi
 *     https://github.com/fxsjy/jieba
 *   - readings: pinyin-pro (MIT), the same library the popup annotates text with, so a converted
 *     word always round-trips to the pinyin the popup shows for it.
 *   - HSK levels (backend/data/hsk-dictionary.json): learners type learner vocabulary, so HSK
 *     words are ranked above equally frequent newspaper words (再见 over 在见, 医院 over 亿元).
 *   - EXTRA_WORDS below: everyday internet/shopping words that a 2013 newspaper corpus lacks.
 *
 * Output layout (all one global, loaded lazily by the popup):
 *   PINYIN_IME_DATA = { v, z, k: { "ni hao": "<entry><entry>…" } }
 *   key   = toneless syllables of the word joined by a space ("v" stands for ü)
 *   entry = <n characters><n tone digits, 0 = neutral><1 base-36 char: round(2·ln frequency)>
 *   z     = ln(total corpus count), the per-word cost the segmenter subtracts
 * Entries of a key are sorted best first.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pinyin } = require('pinyin-pro');
const { SYLLABLES } = require('../extension/lib/pinyin-ime.js');

const args = process.argv.slice(2);
const option = name => { const hit = args.find(a => a.startsWith(`--${name}=`)); return hit ? hit.slice(name.length + 3) : null; };
const OUT = option('out') || path.join(__dirname, '..', 'extension', 'lib', 'ime-data.js');
const MIN_FREQ = Number(option('min-freq') || 50); // multi-character words rarer than this are left out
const HSK_FILE = option('hsk') || path.join(__dirname, '..', 'backend', 'data', 'hsk-dictionary.json');
const MAX_WORD = 8;
// Added to ln(frequency) of an HSK word by level (3 nats ≈ 20× more likely).
const HSK_BOOST = { 1: 3, 2: 3, 3: 2.5, 4: 2, 5: 1.5, 6: 1 };
const HSK_FLOOR = 100;   // HSK words the corpus barely knows are treated as at least this frequent
const EXTRA_FREQ = 400;
// Occurrences of a character inside words count toward its stand-alone entry at these rates:
// barely for its default reading (whose stand-alone count already says how common it is), a bit
// more for the readings it only has inside words.
const COMPOUND_DEFAULT = 0.005;
const COMPOUND_OTHER = 0.02;
const EXTRA_WORDS = (
  '微信 支付宝 淘宝 天猫 京东 拼多多 抖音 快手 小红书 微博 百度 高德 滴滴 美团 饿了么 携程 知乎 ' +
  '二维码 扫码 手机号 验证码 密码 账号 账户 登录 注册 客服 网购 网店 直播 短视频 点赞 关注 转发 评论 ' +
  '朋友圈 公众号 小程序 表情包 红包 外卖 快递 包邮 发货 收货 退款 退货 下单 付款 支付 优惠券 满减 ' +
  '折扣 团购 秒杀 双十一 购物车 收藏 店铺 卖家 买家 好评 差评 物流 运费 现货 预售 正品 ' +
  '人工智能 互联网 大数据 云计算 区块链 机器人 智能手机 无人机 电动车 新能源 充电宝 耳机 蓝牙 无线 ' +
  '高铁 共享单车 网约车 打车 刷脸 健康码 奶茶 火锅 烧烤 咖啡厅 你好吗 早上好 晚上好 不客气 ' +
  '拼音 汉字 汉语 普通话 输入法 声调'
).split(' ');

function findJieba() {
  const given = args.find(a => !a.startsWith('--')) || process.env.JIEBA_DICT;
  if (given) return given;
  try {
    const dir = execFileSync('python3', ['-c', 'import jieba,os;print(os.path.dirname(jieba.__file__))'], { encoding: 'utf8' }).trim();
    return path.join(dir, 'dict.txt');
  } catch { return null; }
}
const dictPath = findJieba();
if (!dictPath || !fs.existsSync(dictPath)) {
  console.error('jieba dict.txt not found. Pass its path: node scripts/build-ime.js /path/to/jieba/dict.txt');
  process.exit(1);
}

const HANZI = /^[\u4e00-\u9fff]+$/;
const SYLLABLE_SET = new Set(SYLLABLES);
// "nü3" → { base: "nv", tone: "3" }; pinyin-pro writes a neutral tone as 0 (or nothing).
function normalise(token) {
  const m = /^([a-zü]+)([0-4])?$/.exec(token || '');
  if (!m) return null;
  const base = m[1].replace('ü', 'v');
  return SYLLABLE_SET.has(base) ? { base, tone: m[2] || '0' } : null;
}

// ---- corpus: word → frequency -------------------------------------------------------------
const freq = new Map();
let total = 0;
for (const line of fs.readFileSync(dictPath, 'utf8').split('\n')) {
  const [word, count] = line.trim().split(/\s+/);
  const n = Number(count);
  if (!word || !Number.isFinite(n)) continue;
  total += n;
  if (HANZI.test(word)) freq.set(word, n);
}

// ---- readings of every character ----------------------------------------------------------
const charReadings = new Map(); // char → [{ base, tone }]
for (let cp = 0x4e00; cp <= 0x9fff; cp++) {
  const ch = String.fromCodePoint(cp);
  const raw = pinyin(ch, { type: 'array', toneType: 'num', multiple: true });
  const seen = new Set();
  const list = [];
  for (const token of Array.isArray(raw) ? raw : [raw]) {
    const r = normalise(token);
    if (r && !seen.has(r.base + r.tone)) { seen.add(r.base + r.tone); list.push(r); }
  }
  if (list.length) charReadings.set(ch, list);
}

// Characters whose only reading pinyin-pro gives is a bare consonant (嗯 is "ng") that no one types;
// HSK lists write them the way they are typed.
for (const [ch, readings] of Object.entries({ '嗯': ['en4', 'en2', 'en3'] })) {
  const list = charReadings.get(ch) || [];
  for (const token of readings) { const r = normalise(token); if (r && !list.some(x => x.base === r.base && x.tone === r.tone)) list.push(r); }
  charReadings.set(ch, list);
}

// ---- HSK levels ---------------------------------------------------------------------------
const hsk = new Map(); // word → level
if (fs.existsSync(HSK_FILE)) {
  for (const [word, entry] of Object.entries(JSON.parse(fs.readFileSync(HSK_FILE, 'utf8')).words)) hsk.set(word, entry[2]);
}
const boostOf = word => HSK_BOOST[hsk.get(word)] || 0;

// ---- multi-character words and their readings ---------------------------------------------
// Citation tones (toneSandhi off): the engine itself accepts the 不/一 sandhi spellings.
const lexicon = new Map(); // word → corpus count
for (const [word, count] of freq) if (count >= MIN_FREQ) lexicon.set(word, count);
for (const word of hsk.keys()) if (HANZI.test(word)) lexicon.set(word, Math.max(freq.get(word) || 0, HSK_FLOOR));
for (const word of EXTRA_WORDS) lexicon.set(word, Math.max(freq.get(word) || 0, EXTRA_FREQ));

const words = [];
for (const [word, count] of lexicon) {
  const n = [...word].length;
  if (n < 2 || n > MAX_WORD) continue;
  const raw = pinyin(word, { type: 'array', toneType: 'num', toneSandhi: false });
  if (!Array.isArray(raw) || raw.length !== n) continue;
  const syllables = raw.map(normalise);
  if (syllables.some(s => !s)) continue;
  words.push({ word, count, syllables });
}

// How often each character is read each way inside real words → ranks the readings of
// polyphonic characters: 行 is mostly xíng, sometimes háng.
const inWords = new Map(); // char → Map(base+tone → count)
const inWordsTotal = new Map();
for (const { word, count, syllables } of words) {
  [...word].forEach((ch, i) => {
    const reading = syllables[i].base + syllables[i].tone;
    if (!inWords.has(ch)) inWords.set(ch, new Map());
    inWords.get(ch).set(reading, (inWords.get(ch).get(reading) || 0) + count);
    inWordsTotal.set(ch, (inWordsTotal.get(ch) || 0) + count);
  });
}

// ---- entries -------------------------------------------------------------------------------
const cls = (f, boost = 0) => Math.min(35, Math.max(0, Math.round(2 * (Math.log(Math.max(f, 1)) + boost))));
const groups = new Map(); // key → [{ text, score }]
const add = (key, text, score) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push({ text, score }); };

for (const { word, count, syllables } of words) {
  const boost = boostOf(word);
  add(syllables.map(s => s.base).join(' '), word + syllables.map(s => s.tone).join('') + cls(count, boost).toString(36), Math.log(count) + boost);
}
for (const [ch, list] of charReadings) {
  const alone = freq.get(ch) || 0;
  const compound = inWordsTotal.get(ch) || 0;
  const def = normalise(pinyin(ch, { toneType: 'num', toneSandhi: false }));
  const defaultReading = def && def.base + def.tone;
  // A character that mostly lives inside words is a poor stand-alone word: 见 is 59k times a
  // word by itself but far more often part of 看见, 再见... Discount its stand-alone count by
  // how much of its use is inside words, otherwise a string of such characters (在见) beats the
  // real word (再见) in the segmenter. Function words like 在/是/我 are barely touched.
  const standalone = alone ? Math.pow(alone, 2) / (alone + compound) : 0;
  const boost = boostOf(ch);
  for (const { base, tone } of list) {
    const reading = base + tone;
    // Used on its own only in its default reading (给 is gěi, not jǐ); the other readings only
    // occur inside words, so they get a small slice of the word counts.
    const isDefault = reading === defaultReading;
    const f = (isDefault ? standalone : 0) + (inWords.get(ch)?.get(reading) || 0) * (isDefault ? COMPOUND_DEFAULT : COMPOUND_OTHER);
    add(base, ch + tone + cls(f, boost).toString(36), Math.log(Math.max(f, 1)) + boost);
  }
}

const keys = [...groups.keys()].sort();
const body = {};
let entryCount = 0;
for (const key of keys) {
  const sorted = groups.get(key).sort((a, b) => b.score - a.score || (a.text < b.text ? -1 : 1));
  body[key] = sorted.map(e => e.text).join('');
  entryCount += sorted.length;
}

const header = `/* Pinyin → 汉字 dictionary for lib/pinyin-ime.js — generated by scripts/build-ime.js, do not edit.
   Word frequencies: jieba dict.txt, MIT License, Copyright (c) 2013 Sun Junyi (github.com/fxsjy/jieba).
   Readings: pinyin-pro, MIT License. */\n`;
const data = { v: 1, z: Math.round(Math.log(total) * 2) / 2, k: body };
fs.writeFileSync(OUT, `${header}self.PINYIN_IME_DATA=${JSON.stringify(data)};\n`);

const size = fs.statSync(OUT).size;
console.log(`${entryCount} entries (${charReadings.size} characters, ${words.length} words) in ${keys.length} keys → ${OUT} (${(size / 1024).toFixed(0)} KB)`);
