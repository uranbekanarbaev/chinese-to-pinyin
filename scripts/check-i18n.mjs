#!/usr/bin/env node
/* node scripts/check-i18n.mjs [code …]   checks the language files of the extension (scripts/i18n/) and of the welcome page (scripts/i18n/welcome/): same length and order as en.json, nothing empty, the {placeholders}
   of the English text kept, and (for languages written in another script) that the words really are in that script. */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.join(path.dirname(fileURLToPath(import.meta.url)), 'i18n');
const langs = JSON.parse(readFileSync(path.join(base, 'langs.json'), 'utf8')).map(l => l.code).filter(c => c !== 'en');
const only = process.argv.slice(2);
const SCRIPT = { ru: /[Ѐ-ӿ]/, uk: /[Ѐ-ӿ]/, el: /[Ͱ-Ͽ]/, ar: /[؀-ۿ]/, hi: /[ऀ-ॿ]/, th: /[฀-๿]/, ja: /[぀-ヿ一-鿿]/, ko: /[가-힯]/, 'zh-CN': /[一-鿿]/ };
const holes = text => (text.match(/\{\w+\}/g) || []).sort().join(',');
// entries that may stay as in English: names and marks that are the same everywhere
const SAME_OK = new Set(['OCR', 'Pinyin', 'Pinyin → 汉字', '1 star', 'Words', 'Word', 'Text', 'online', 'Pages: 1-3, 5', 'Page {n}', 'Document', 'Meaning']);
let problems = 0;
export const report = [];
for (const [setName, dir] of [['extension', base], ['welcome', path.join(base, 'welcome')]]) {
  const keys = Object.keys(JSON.parse(readFileSync(path.join(dir, 'en.json'), 'utf8')));

  for (const code of langs.filter(c => !only.length || only.includes(c))) {
    const file = path.join(dir, `${code}.json`);
    if (!existsSync(file)) { report.push(`${setName} ${code}: no file`); problems++; continue; }
    let list;
    try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { report.push(`${setName} ${code}: not valid JSON (${e.message})`); problems++; continue; }
    if (!Array.isArray(list) || list.length !== keys.length) { report.push(`${setName} ${code}: ${Array.isArray(list) ? list.length : 'not a list'} entries, ${keys.length} expected`); problems++; continue; }
    let bad = 0, kept = 0, wrongScript = 0;
    list.forEach((words, at) => {
      if (typeof words !== 'string' || !words.trim()) { report.push(`${setName} ${code} #${at}: empty`); bad++; return; }
      if (holes(words) !== holes(keys[at])) { report.push(`${setName} ${code} #${at}: placeholders ${holes(words) || 'none'} for “${keys[at].slice(0, 40)}”`); bad++; }
      if (words === keys[at] && !SAME_OK.has(keys[at]) && !/^[^A-Za-z]*$/.test(keys[at])) kept++;
      if (SCRIPT[code] && /[A-Za-z]{4,}/.test(keys[at]) && !SCRIPT[code].test(words) && !SAME_OK.has(keys[at])) wrongScript++;
    });
    if (bad) problems++;
    if (kept > 6) { report.push(`${setName} ${code}: ${kept} entries are still the English text`); problems++; }
    if (wrongScript > 3) { report.push(`${setName} ${code}: ${wrongScript} entries are not written in the script of the language`); problems++; }
  }

}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (problems) { console.error(report.join('\n')); process.exit(1); }
  console.log(`✓ ${langs.filter(c => !only.length || only.includes(c)).length} language file(s) of each set are complete`);
}
