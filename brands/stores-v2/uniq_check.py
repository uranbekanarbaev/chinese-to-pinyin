"""Uniqueness check of store listings: python3 uniq_check.py <stores-v2 dir> [lang ...]
For every pair of stores (chrome, edge, firefox, opera) and language: 4-word overlap of the full text, identical sentences, identical short description.
PASS = overlap <= 0.15, no identical sentence of more than 25 characters, short description not identical. Also checks format and pinyinconvert.com."""
import os,re,sys,itertools
D=sys.argv[1]; want=set(sys.argv[2:])
CHAR_LANGS={'ja','ko','zh_CN','zh_TW','th'}   # scripts without spaces between words: compared by 6-character runs; all others by 4-word runs
def toks(t,lang): return [c for c in t.lower() if c.strip() and not re.match(r'[\W\d_]',c)] if lang in CHAR_LANGS else re.findall(r'[^\W\d_]+',t.lower())
def sh(t,lang):
  t='\n'.join(l for l in t.split('\n') if not ('pinyinconvert.com' in l and len(l.strip())<70))
  w=toks(t,lang); n=6 if lang in CHAR_LANGS else 4
  return {tuple(w[i:i+n]) for i in range(len(w)-n+1)}
def sents(t):
  t='\n'.join(l for l in t.split('\n') if not ('pinyinconvert.com' in l and len(l.strip())<70))
  return {re.sub(r'\s+',' ',s.strip().lower()) for s in re.split(r'[\n.!?。！？]+',t) if len(s.strip())>25}
def load(p):
  t=open(p).read(); lines=t.split('\n'); name,short=lines[0],lines[1]
  ok=len(lines)>3 and lines[2].strip()=='---'
  return name,short,'\n'.join(lines[3:]),ok
stores=[s for s in ('chrome','edge','firefox','opera') if os.path.isdir(f'{D}/{s}')]
langs=sorted({f[:-4] for s in stores for f in os.listdir(f'{D}/{s}') if f.endswith('.txt')})
if want: langs=[l for l in langs if l in want]
bad=0
for L in langs:
  have={s:load(f'{D}/{s}/{L}.txt') for s in stores if os.path.exists(f'{D}/{s}/{L}.txt')}
  for s,(n,sh_,full,ok) in have.items():
    if not ok: print(f'FAIL {L} {s}: line 3 must be ---'); bad+=1
    if len(sh_)>132: print(f'FAIL {L} {s}: short {len(sh_)}>132'); bad+=1
    if 'pinyinconvert.com' not in full: print(f'FAIL {L} {s}: no pinyinconvert.com'); bad+=1
  for a,b in itertools.combinations(have,2):
    A,B=have[a],have[b]
    x,y=sh(A[2],L),sh(B[2],L); ov=len(x&y)/max(1,min(len(x),len(y)))
    same=sents(A[2])&sents(B[2])
    sameShort=A[1].strip().lower()==B[1].strip().lower()
    if ov>0.15 or same or sameShort:
      bad+=1; print(f'FAIL {L} {a}~{b}: overlap {ov:.2f}, identical sentences {len(same)}{", same short" if sameShort else ""}'+(' e.g. «'+next(iter(same))[:80]+'»' if same else ''))
print('missing:',{s:[l for l in langs if not os.path.exists(f'{D}/{s}/{l}.txt')] for s in stores})
print('RESULT', 'PASS' if not bad else f'{bad} problems')
