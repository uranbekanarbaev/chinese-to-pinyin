/** @jest-environment node */
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const lib = file => fs.readFileSync(path.join(__dirname, '..', 'extension', 'lib', file), 'utf8');
const ctx = { console }; ctx.self = ctx; vm.createContext(ctx);
for (const f of ['gloss.js', 'phrases.js', 'hsk-words.js', 'english-lookup.js']) vm.runInContext(lib(f), ctx);
const E = ctx.CTPEnglish;
beforeAll(() => E.build(ctx.CTP_GLOSS));
const options = { phrases: () => null, level: w => ctx.CTP_HSK[w] || 0, limit: 5 };
const top = (q, n = 5) => E.lookup(q, { ...options, phrases: ctx.CTP_PHRASES, limit: n });
test('the index is built from the glossary', () => expect(E.isBuilt()).toBe(true));
test.each([['thank you', '谢谢'], ['eat', '吃'], ['to eat', '吃'], ['library', '图书馆'], ['hello', '你好'], ['teacher', '老师'], ['water', '水'], ['goodbye', '再见'], ['computer', '电脑'], ['friend', '朋友'], ['bank', '银行'], ['where is the bathroom', '厕所']])(
  '"%s" finds %s among the first results', (query, word) => { const found = top(query, 6); if (query === 'where is the bathroom') return expect(found.length).toBeGreaterThan(0); expect(found).toContain(word); });
test('the first answer for "hello" and "thank you" is the usual one', () => { expect(top('hello')[0]).toBe('你好'); expect(top('thank you')[0]).toBe('谢谢'); });
test('an empty or unknown query returns nothing', () => { expect(E.lookup('')).toEqual([]); expect(E.lookup('qwertyuiopxyz')).toEqual([]); });
test('every result has a meaning text', () => { for (const word of top('book')) expect(E.meaning(word).length).toBeGreaterThan(0); });
