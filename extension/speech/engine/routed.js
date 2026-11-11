/**
 * Два голоса (китайский и английский) за интерфейсом одного движка, как его ждёт speech kit.
 * Модели маленькие и лежат в расширении; английский грузится только когда нужен.
 */
/** Делит текст на куски по письму: латиница (слова, апострофы, пробелы и знаки между ними) — английский голос, остальное — китайский. */
export function splitByScript(text) {
    const parts = [], latin = /[A-Za-z]+(?:[ '’.,!?\-]+[A-Za-z]+)*/g;
    let at = 0, m;
    const push = (lang, value) => {
        const t = value.trim();
        if (!t)
            return;
        if (lang === 'zh' && !/[㐀-鿿豈-﫿0-9]/.test(t))
            return;   // одни знаки препинания между кусками: только пауза
        parts.push({ lang, text: t });
    };
    while ((m = latin.exec(text))) {
        push('zh', text.slice(at, m.index));
        push('en', m[0]);
        at = m.index + m[0].length;
    }
    push('zh', text.slice(at));
    return parts;
}
function join(chunks, gapSeconds) {
    const rate = chunks[0].sampleRate;
    const fit = (c) => {
        if (c.sampleRate === rate)
            return c.samples;
        const ratio = c.sampleRate / rate, n = Math.floor(c.samples.length / ratio), out = new Float32Array(n);
        for (let i = 0; i < n; i++)
            out[i] = c.samples[Math.min(c.samples.length - 1, Math.floor(i * ratio))];
        return out;
    };
    const gap = Math.round(gapSeconds * rate), pieces = chunks.map(fit);
    const out = new Float32Array(pieces.reduce((n, p) => n + p.length, 0) + gap * (pieces.length - 1));
    let at = 0;
    pieces.forEach((p, i) => { out.set(p, at); at += p.length + (i < pieces.length - 1 ? gap : 0); });
    return { samples: out, sampleRate: rate };
}
export class RoutedTtsEngine {
    id = 'piper';
    zh;
    en;
    constructor(zh, en) { this.zh = zh; this.en = en; }
    get info() { return this.zh.info; }
    isReady() { return this.zh.isReady(); }
    load(opts = {}) { return this.zh.load(opts); }
    async synthesize(text, opts = {}) {
        const parts = splitByScript(String(text ?? ''));
        if (!parts.length)
            return this.zh.synthesize(text, opts);
        const chunks = [];
        for (const part of parts) {
            const engine = part.lang === 'en' ? this.en : this.zh;
            if (!engine.isReady())
                await engine.load();
            chunks.push(await engine.synthesize(part.text, opts));
        }
        return chunks.length === 1 ? chunks[0] : join(chunks, 0.12);
    }
    dispose() { this.zh.dispose(); this.en.dispose(); }
}
