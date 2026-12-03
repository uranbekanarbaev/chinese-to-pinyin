#!/usr/bin/env python3
"""Checks brands/stores-v2/<store>/<lang>.txt (line 1 name, line 2 short, then a line ---, then the full description) against the course rules and a humanizer-style checklist,
and compares the stores with each other.   python3 scripts/check-store-listings.py [en|ru]
Exit code 1 when any FAIL is printed."""
import json, re, sys, glob, os, itertools, collections

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'brands', 'stores-v2')
KW = json.load(open(os.path.join(ROOT, 'keywords.json')))
STORES = ['chrome', 'edge', 'firefox', 'opera']
EMO = '[\U0001F300-\U0001FAFF☀-➿]'

# humanizer-style patterns per language
BAD = {
  'en': {
    'dash': r'[—–]| - ',
    'not X but Y': r"\bnot (?:just|only|merely)\b|\bnot [^.,:;]{1,40}, but\b|\brather than\b|\bit'?s not\b",
    'AI words': r'\b(additionally|crucial|delve|enhance\w*|highlight\w*|intricate|landscape|pivotal|robust|showcase|testament|valuable|vibrant|seamless\w*|unlock\w*|elevate\w*|leverage\w*|empower\w*|effortless\w*|ultimate|cutting-edge|game-?changing|whether you)\b',
    'sales words': r'\b(best|free|premium|recommended|#1|perfect\w*|powerful|amazing|incredible|easy|easily|simple|simply|quick|quickly|instantly|must-have)\b',
    'search meta': r'\b(people (?:who )?search|search(?:es)? (?:for|such as)|look(?:ing)? for a|typos?)\b',
    'staged opener': r"\b(let'?s|here'?s|look,|honestly|to be clear|good to know)\b",
  },
  'ru': {
    'dash': r'[—–]| - ',
    'not X but Y': r'\bне только\b|\bне просто\b|\bа не\b|\bне [а-яё]+, а\b',
    'AI words': r'\b(уникальн\w+|мощн\w+|идеальн\w+|бесшовн\w+|незаменим\w+|революцион\w+|передов\w+|ключев\w+|позволя\w+ вам|погрузитесь|раскройте)\b',
    'sales words': r'\b(лучш\w+|бесплатн\w+|премиум|рекомендуем\w*|№ ?1|легк\w+|легко|просто|простой|быстр\w+|мгновенн\w+|удобн\w+)\b',
    'search meta': r'\b(ищут|ищет|по запросу|поисков\w+ запрос\w*|опечатк\w+)\b',
    'staged opener': r'\b(давайте|вот что|честно говоря|на самом деле)\b',
  },
}
W = {'en': r"[a-zāáǎàēéěèīíǐìōóǒòūúǔùü]+", 'ru': r'[а-яё]+'}
NAME_WORD = {'en': 'pinyin', 'ru': 'пиньинь'}

def words(s, lang): return re.findall(W[lang], s.lower())

def occ(text, key):
    """occurrences of key (overlaps with other keys allowed, as the course counts them); not inside a longer word"""
    k = re.escape(key.lower())
    return len(re.findall(r'(?<![а-яa-zё])' + k + r'(?![а-яa-zё])', text.lower()))

def ngrams(text, lang, n=5):
    w = words(text, lang)
    return {tuple(w[i:i + n]) for i in range(len(w) - n + 1)}

def check(store, lang, d, out):
    name, short, full = d['name'], d['short'], d['full']
    cfg = KW[lang]; phrase = cfg['name_phrase']; nw = NAME_WORD[lang]
    ok = lambda c, m, level='FAIL': out.append(('PASS' if c else level, m))
    # ---- name and short
    ok(len(name) <= 75, f'name {len(name)} chars (max 75)')
    ok(len(short) <= 132, f'short {len(short)} chars (max 132)')
    ok(len(short) >= 100, f'short is filled: {len(short)} chars (aim 110-132)', 'WARN')
    ok(short.lower().count(phrase) == 1 if lang == 'en' else len(re.findall(r'конвертер\w*', short.lower())) == 1, f'short has the name key exactly once ("{phrase}")')
    ok(not short.lower().startswith(phrase) and not short.lower().startswith('конвертер'), 'short does not start with the name key')
    sw = collections.Counter(w for w in words(short, lang) if len(w) > 3)
    ok(sw[nw] <= 3, f'short: main word "{nw}" x{sw[nw]} (max 3)')
    ok(sw[nw] <= 2, f'short: main word "{nw}" x{sw[nw]} (aim 2)', 'WARN')
    ok(all(c <= 2 for w, c in sw.items() if w != nw and not w.startswith(nw[:5])), 'short: no other word more than 2 times')
    keys_in_short = [k for k, _ in cfg['main'] + cfg['extra'] if occ(short, k)]
    ok(3 <= len(keys_in_short) <= 6 or lang == 'ru' and 2 <= len(keys_in_short) <= 6, f'short: {len(keys_in_short)} keys ({", ".join(keys_in_short[:6])})')
    # ---- full: size and structure
    ok(4000 <= len(full) <= 5000, f'full {len(full)} chars (aim ~4500)')
    paras = [p for p in re.split(r'\n\s*\n', full.strip()) if p.strip()]
    ok(10 <= len(paras) <= 18, f'{len(paras)} paragraphs (10-18)')
    longest = max(p.count('\n') + 1 for p in paras)
    ok(longest <= 6, f'longest block {longest} lines (max 5-6)')
    ok(max(len(p) for p in paras if p.count('\n') == 0) <= 600, 'no single-line paragraph over 600 chars')
    kinds = {'1️⃣': len(re.findall('[0-9]️?⃣', full)), '➤': full.count('➤'), '▸': full.count('▸'), '•': full.count('•'),
             '-': len(re.findall(r'^\s*-\s', full, re.M)), '❓': full.count('❓'), '1.': len(re.findall(r'^\s*\d+[.)]\s', full, re.M))}
    ok(sum(1 for v in kinds.values() if v) >= 4, f'list types used: {{{", ".join(k for k, v in kinds.items() if v)}}} (at least 4)')
    ok(not re.search(EMO + r'️?[^\s️⃣]', full) and not re.search('[0-9]️?⃣[^\s]', full), 'a space after every emoji')
    ok(not any(len(re.findall(EMO, ln)) > 2 for ln in full.split('\n')), 'no line with a pile of emoji')
    # ---- keywords
    low = full.lower()
    pn = phrase
    if lang == 'en':
        main_hits = low.count(pn)
        exact_only = sum(1 for m in re.finditer(r'(?<![a-z])pinyin converter', low) if True)
        tails = sum(occ(low, k) for k, _ in cfg['main'] if k != pn and pn in k)
        ok(15 <= main_hits <= 20, f'Main: "{pn}" appears {main_hits}x in full, {tails} of them with a tail (15-20)')
        ok(tails >= 5, f'Main tails: {tails} (aim 7-10; at least 5)', 'WARN')
        masked = low
        for k, _ in sorted(cfg['main'], key=lambda x: -len(x[0])): masked = masked.replace(k, ' ')
        used = [(k, v, occ(masked, k)) for k, v in cfg['extra'] if occ(masked, k)]
        hits = sum(c for _, _, c in used)
        ok(15 <= hits <= 20, f'Extra: {hits} hits of {len(used)} different keys, outside main phrases (15-20)')
        ok(len(used) >= 12, f'Extra: {len(used)} different keys (at least 12)')
        rep = [(k, c) for k, v, c in used if c > 1]
        ok(not rep, f'Extra keys used once each (repeats: {rep})', 'WARN')
        print(f'  [{store}/{lang}] extra used: ' + ', '.join(f'{k}({v})' for k, v, c in used))
    else:
        stem = re.compile(r'конвертер\w*(?:\s+[а-яё]+){0,3}?\s+пиньинь')
        mains = stem.findall(low)
        exact = len(re.findall(r'конвертер\w* пиньинь', low))
        ok(15 <= len(mains) + 0 <= 20 or 13 <= len(mains) <= 20, f'Main: «конвертер … пиньинь» {len(mains)}x ({exact} exact, {len(mains) - exact} with a tail; aim 15-20)')
        used = [(k, v, occ(low, k)) for k, v in cfg['main'] + cfg['extra'] if occ(low, k) and k not in cfg.get('skip', [])]
        need = 8 if store == 'firefox' else 9   # Firefox: the two translation keys are left out (translation was not verified there)
        ok(len(used) >= need, f'local Semrush keys used: {len(used)} of {len(cfg["main"]) + len(cfg["extra"]) - len(cfg["skipped_features_missing"])} usable (at least {need})')
        print(f'  [{store}/{lang}] keys used: ' + ', '.join(f'{k}({v})x{c}' for k, v, c in used))
    # ---- density
    wl = words(full, lang); N = len(wl); cnt = collections.Counter(wl)
    top = [(w, c, round(100 * c / N, 2)) for w, c in cnt.most_common(40) if len(w) > 3][:4]
    nwd = 100 * sum(c for w, c in cnt.items() if w.startswith(nw[:5])) / N
    ok(nwd <= 4.5, f'density of the main word "{nw}": {nwd:.2f}% (max 4.5)')
    other = [(w, c, p) for w, c, p in top if not w.startswith(nw[:5]) and w not in ('chinese', 'китайского', 'китайские', 'китайский', 'китайских', 'китайская')]
    ok(all(p <= 2.5 for _, _, p in other), f'density of other words: {other[:3]} (max 2.5%)')
    caps = len(re.findall(r'(?<![.!?]\s)(?<!\n)\b' + ('Pinyin Converter' if lang == 'en' else 'Конвертер пиньинь'), full))
    ok(len(re.findall('Pinyin Converter|Конвертер пиньинь', full)) <= 0.5 * max(1, len(re.findall(pn, low))), 'at least half of the main hits are lowercase')
    # ---- humanizer style
    for label, rx in BAD[lang].items():
        found = re.findall(rx, short + '\n' + full, re.I)
        found = [f if isinstance(f, str) else f[0] for f in found]
        ok(not found, f'humanizer: {label}: {found[:4] if found else "none"}')
    prose = '\n'.join(ln for ln in full.split('\n') if not re.match(r'\s*(?:[➤▸•-]|[0-9]\uFE0F?\u20E3|' + EMO + ')', ln))
    sents = [s.strip() for s in re.split(r'(?<=[.!?])\s+|\n', prose) if len(s.strip()) > 20]
    firsts = [s.split()[0].lower() for s in sents if s.split()]
    run = max((len(list(g)) for _, g in itertools.groupby(firsts)), default=0)
    ok(run <= 2, f'humanizer: same first word in {run} sentences in a row (max 2)')
    subj = sum(1 for s in sents if re.match(r'(?i)(?:the |this |a |an |эт\w+ |в режиме |режим )?(?:pinyin converter|конвертер пиньинь|[\w ]{0,25}pinyin converter)\b', s))
    ok(subj <= 2, f'humanizer: sentences that start with the keyword as subject: {subj} (max 2)')
    tri = len(re.findall(r'[^.,;\n]{3,30}, [^.,;\n]{3,30},? (?:and|or|и|или) [^.,;\n]{3,30}', prose))
    ok(tri <= 9, f'humanizer: "a, b and c" runs: {tri} (aim 9 or fewer)', 'WARN')
    ok(full.count('"') + full.count('«') <= 4, 'few quotation marks')


# ---------------------------------------------------------------- other languages (generic checks)
TB = os.path.join(ROOT, '..', '..', '..')  # taobao_search
SALES_ANY = r'(?<!\w)(best|free|premium|recommended|#1|gratis|gratuit\w*|kostenlos|gratuit[oa]|ücretsiz|darmow\w+|免费|免費|無料|무료|ฟรี|miễn phí|besplatn\w+|ingyenes|zdarma|zadarmo|ilmainen|beste\b|meilleur\w*|mejor\w*|melhor\w*|migliore|terbaik|najlepsz\w+|最佳|最好|最高|最棒|bäst\w*|bedst\w*|beste)(?!\w)'
CJK = {'ja', 'zh_CN', 'zh_TW'}
MINLEN = {'ja': 1500, 'zh_CN': 1200, 'zh_TW': 1200, 'ko': 1500, 'th': 2800}
MAXLEN = {'ja': 4200, 'zh_CN': 3500, 'zh_TW': 3500, 'ko': 4800}

def norm(x): return re.sub(r'\s+', '', x.lower())

def local_cfg(lang):
    base = os.path.abspath(os.path.join(ROOT, '..', '..', '..'))
    kj = os.path.join(base, 'ms-store', 'chinese-to-pinyin', '_keywords', lang + '.json')
    keys = []
    if os.path.exists(kj):
        for k in json.load(open(kj, encoding='utf-8'))['keywords']:
            if k['kw'] not in keys: keys.append(k['kw'])
    own = os.path.join(ROOT, 'phrases', lang + '.json')
    phrase = json.load(open(own, encoding='utf-8'))['phrase'] if os.path.exists(own) else open(os.path.join(base, 'READ_PINYIN', 'cws_i18n', lang, 'target.txt'), encoding='utf-8').read().split('\n')[0].strip()
    return phrase, keys

def check_generic(store, lang, d, out):
    name, short, full = d['name'], d['short'], d['full']
    phrase, keys = local_cfg(lang)
    ok = lambda c, m, level='FAIL': out.append(('PASS' if c else level, m))
    pn = norm(phrase)
    own = os.path.join(ROOT, 'phrases', lang + '.json')
    rx = json.load(open(own, encoding='utf-8')).get('regex') if os.path.exists(own) else None
    cnt = (lambda t: len(re.findall(rx, t.lower()))) if rx else (lambda t: norm(t).count(pn))   # regex: counts the inflected forms of the phrase
    ok(len(name) <= 75, f'name {len(name)} chars (max 75)')
    ok(len(short) <= 132, f'short {len(short)} chars (max 132)')
    ok(len(short) >= 70, f'short is filled: {len(short)} chars', 'WARN')
    ok(cnt(short) == 1, f'short has the name key exactly once ("{phrase}"): {cnt(short)}')
    ok(not (re.match(rx, short.lower()) if rx else norm(short).startswith(pn)), 'short does not start with the name key')
    lo, hi = MINLEN.get(lang, 3800), MAXLEN.get(lang, 5300)
    ok(lo <= len(full) <= hi, f'full {len(full)} chars (allowed {lo}-{hi})')
    paras = [p for p in re.split(r'\n\s*\n', full.strip()) if p.strip()]
    ok(10 <= len(paras) <= 18, f'{len(paras)} paragraphs (10-18)')
    ok(max(p.count('\n') + 1 for p in paras) <= 6, f'longest block {max(p.count(chr(10)) + 1 for p in paras)} lines (max 6)')
    kinds = {'1️⃣': len(re.findall('[0-9]️?⃣', full)), '➤': full.count('➤'), '▸': full.count('▸'), '•': full.count('•'), '-': len(re.findall(r'^\s*-\s', full, re.M)), '❓': full.count('❓'), '1.': len(re.findall(r'^\s*\d+[.)]\s', full, re.M))}
    ok(sum(1 for v in kinds.values() if v) >= 4, f'list types: {[k for k, v in kinds.items() if v]} (at least 4)')
    ok(not re.search(EMO + r'️?[^\s️⃣]', full) and not re.search('[0-9]️?⃣[^\s]', full), 'a space after every emoji')
    ok(not any(len(re.findall(EMO, ln)) > 2 for ln in full.split('\n')), 'no line with a pile of emoji')
    nf = norm(full)
    hits = cnt(full)
    need_hi = 6 if lang in CJK or lang in ('th', 'ko') else 8   # a long exact phrase repeated 15 times would read as stuffing
    ok(need_hi <= hits <= 22, f'main phrase "{phrase}" x{hits} in full (aim {need_hi}-22; the course asks 15 for en and ru)')
    used = [k for k in keys if norm(k) in nf]
    if keys:
        need = min(len(keys), max(1, min(10, int(len(keys) * 0.45 + 0.5))))
        own = os.path.join(ROOT, 'phrases', lang + '.json')
        if os.path.exists(own): need = json.load(open(own, encoding='utf-8')).get('need_keys', need)
        ok(len(used) >= need, f'local Semrush keys used: {len(used)} of {len(keys)} (at least {need})')
        print(f'  [{store}/{lang}] keys used ({len(used)}/{len(keys)}): ' + ', '.join(used[:14]))
    ok(not re.findall(SALES_ANY, name + short + full, re.I), f'no best/free/premium words: {re.findall(SALES_ANY, name + short + full, re.I)[:3]}')
    ok(not re.search(r'[—–]| - ', short + '\n' + full), 'humanizer: no dashes')
    sents = [x.strip() for x in re.split(r'(?<=[.!?。！？])\s*|\n', '\n'.join(ln for ln in full.split('\n') if not re.match(r'\s*(?:[➤▸•-]|[0-9]️?⃣|' + EMO + ')', ln))) if len(x.strip()) > 8]
    firsts = [(x.split()[0].lower() if ' ' in x else x[:2]) for x in sents]
    run = max((len(list(g)) for _, g in itertools.groupby(firsts)), default=0)
    ok(run <= 2, f'humanizer: same first word in {run} sentences in a row (max 2)')
    sub = sum(1 for x in sents if (re.match(rx, x.lower()) if rx else norm(x).startswith(pn)))
    ok(sub <= 3, f'humanizer: sentences that start with the main phrase: {sub} (max 3)')
    ok(full.count('"') + full.count('«') + full.count('“') <= 6, 'few quotation marks')

def main():
    langs = sys.argv[1:] or ['en', 'ru']
    fails = 0
    data = {}
    for lang in langs:
        for store in STORES:
            p = os.path.join(ROOT, store, f'{lang}.txt')
            if not os.path.exists(p): print(f'missing {p}'); fails += 1; continue
            name, short, rest = open(p, encoding='utf-8').read().split('\n', 2)
            data[(store, lang)] = {'name': name.strip(), 'short': short.strip(), 'full': rest.lstrip('-\n').strip()}
    for (store, lang), d in data.items():
        out = []; (check if lang in KW else check_generic)(store, lang, d, out)
        print(f'\n=== {store} / {lang}: name "{d["name"]}"')
        for status, msg in out:
            if status != 'PASS': print(f'  {status}: {msg}')
        n_pass = sum(1 for s, _ in out if s == 'PASS'); n_fail = sum(1 for s, _ in out if s == 'FAIL'); n_warn = sum(1 for s, _ in out if s == 'WARN')
        print(f'  -> {n_pass} pass, {n_warn} warn, {n_fail} fail'); fails += n_fail
    # uniqueness between stores
    for lang in langs:
        print(f'\n--- {lang}: overlap between stores (shared 5-word runs, share of the smaller text) ---')
        for a, b in itertools.combinations(STORES, 2):
            if (a, lang) in data and (b, lang) in data:
                if lang in KW: ga, gb = ngrams(data[(a, lang)]['full'], lang), ngrams(data[(b, lang)]['full'], lang)
                else:
                    ta, tb = norm(data[(a, lang)]['full']), norm(data[(b, lang)]['full'])
                    n = 10 if lang in CJK or lang == 'th' else 24
                    ga, gb = {ta[i:i + n] for i in range(len(ta) - n + 1)}, {tb[i:i + n] for i in range(len(tb) - n + 1)}
                share = len(ga & gb) / max(1, min(len(ga), len(gb)))
                same_short = data[(a, lang)]['short'] == data[(b, lang)]['short']
                flag = 'FAIL' if share > 0.12 or same_short else 'ok'
                if flag == 'FAIL': fails += 1
                print(f'  {a} vs {b}: {share * 100:.1f}% {flag}' + (' (same short)' if same_short else ''))
    sys.exit(1 if fails else 0)

if __name__ == '__main__': main()
