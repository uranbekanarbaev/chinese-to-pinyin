#!/usr/bin/env python3
"""brands/stores-v2/_src/<lang>.txt holds the four store versions of one language:
=== chrome / name / short / --- / full ... then === edge, === firefox, === opera.  This writes brands/stores-v2/<store>/<lang>.txt."""
import os, re, sys
def reblock_faq(body):
    # the question-and-answer pairs at the end go into blocks of three pairs (six lines), separated by blank lines
    lines = body.rstrip('\n').split('\n')
    first = next((i for i, l in enumerate(lines) if l.startswith('❓')), None)
    if first is None: return body
    head, faq = lines[:first], [l for l in lines[first:] if l.strip()]
    pairs = [faq[i:i + 2] for i in range(0, len(faq), 2)]
    blocks = ['\n'.join(sum(pairs[i:i + 3], [])) for i in range(0, len(pairs), 3)]
    return '\n'.join(head).rstrip('\n') + '\n\n' + '\n\n'.join(blocks) + '\n'

# one sentence, own paragraph, placed before the last block (the second to last paragraph)
OFFICIAL = {'en': 'Official website: pinyinconvert.com', 'ru': 'Официальный сайт: pinyinconvert.com', 'id': 'Situs resmi: pinyinconvert.com',
  'vi': 'Trang web chính thức: pinyinconvert.com', 'zh_TW': '官方網站：pinyinconvert.com', 'ja': '公式サイト：pinyinconvert.com',
  'ko': '공식 웹사이트: pinyinconvert.com', 'fil': 'Opisyal na website: pinyinconvert.com', 'ms': 'Laman web rasmi: pinyinconvert.com',
  'it': 'Sito ufficiale: pinyinconvert.com', 'pt_BR': 'Site oficial: pinyinconvert.com', 'es': 'Sitio web oficial: pinyinconvert.com',
  'de': 'Offizielle Website: pinyinconvert.com', 'es_419': 'Sitio web oficial: pinyinconvert.com', 'nl': 'Officiële website: pinyinconvert.com',
  'pl': 'Oficjalna strona: pinyinconvert.com', 'sv': 'Officiell webbplats: pinyinconvert.com', 'fr': 'Site officiel : pinyinconvert.com',
  'tr': 'Resmi web sitesi: pinyinconvert.com'}

def add_official(body, lang):
    if lang not in OFFICIAL or OFFICIAL[lang] in body: return body
    blocks = body.rstrip('\n').split('\n\n')
    blocks.insert(len(blocks) - 1, OFFICIAL[lang])
    return '\n\n'.join(blocks) + '\n'

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'brands', 'stores-v2')
for lang in sys.argv[1:]:
    text = open(os.path.join(ROOT, '_src', lang + '.txt'), encoding='utf-8').read()
    parts = re.split(r'^=== (chrome|edge|firefox|opera)\s*$', text, flags=re.M)
    for store, body in zip(parts[1::2], parts[2::2]):
        body = add_official(reblock_faq(body), lang)
        open(os.path.join(ROOT, store, lang + '.txt'), 'w', encoding='utf-8').write(body.strip('\n') + '\n')
    print(lang, 'split')
