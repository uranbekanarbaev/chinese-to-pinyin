#!/usr/bin/env python3
"""Rebuild READ_LISTINGS.md from brands/stores-v2/<store>/<lang>.txt. usage: make-read-listings.py <title> [lang ...]"""
import os,sys
root=os.environ.get('LISTING_ROOT','brands/stores-v2'); title=sys.argv[1]; langs=sys.argv[2:]
out=[f'# {title}\n','Исходники: brands/stores-v2/<площадка>/<язык>.txt\n','\n---\n']
for l in langs:
    for st in ['chrome','edge','firefox','opera']:
        t=open(f'{root}/{st}/{l}.txt',encoding='utf-8').read()
        a=t.split('\n'); name,short=a[0],a[1]; full=t.split('---\n',1)[1].strip()
        out.append(f'\n## {l} / {st.upper()}\n\n**Название ({len(name)}):** {name}\n\n**Краткое ({len(short)}):** {short}\n\n**Полное ({len(full)}):**\n\n{full}\n\n---\n')
open(f'{root}/READ_LISTINGS.md','w',encoding='utf-8').write(''.join(out))
