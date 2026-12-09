# Regenerates the generated part of src/pvx.css from src/console/css/console.css:
#   python3 scripts/pvx-css.py src/console/css/console.css  (then keep the hand-written block at the end of pvx.css)
import re,sys
src=open(sys.argv[1]).read()
src=re.sub(r'/\*.*?\*/','',src,flags=re.S)
CH='menu i av lgm lgw lgg ptop pdd rail rind cv cvw cve rn ric rh rsub rst eg el ef eh port flag cvc grp cvadd cv-mini spanel sph spb dcard drow bdg sha seg tabs ink ib vsep slash chv pav ndot spin pbody pmain psh mln mn vp sp'.split()
chre=re.compile(r'\.(%s)(?![\w-])'%'|'.join(map(re.escape,CH)))
bad=re.compile(r'ui-|compact|\.boot|\.dsh|\.dside|\.dtop|\.dmain|\.dn\b|orbit|\.dws|\.phero|\.pc\b|\.mn2')
def walk(s):
  i=0;out=[]
  while i<len(s):
    j=s.find('{',i)
    if j<0:break
    sel=s[i:j].strip()
    d=1;k=j+1
    while d:
      if s[k]=='{':d+=1
      elif s[k]=='}':d-=1
      k+=1
    body=s[j+1:k-1]
    out.append((sel,body));i=k
  return out
def conv(sel):
  sel=sel.replace('.cx.light','[data-theme=light] .pvx')
  return re.sub(r'\.cx(?![\w-])','.pvx',sel)
res=[]
def handle(rules,ind=''):
  for sel,body in rules:
    if sel.startswith('@keyframes'):
      res.append(f'{sel}{{{body}}}');continue
    if sel.startswith('@media') or sel.startswith('@supports'):
      inner=[]
      save=len(res);handle(walk(body));got=res[save:];del res[save:]
      if got:res.append(sel+'{'+''.join(got)+'}')
      continue
    if sel.startswith('@'):continue
    parts=[p.strip() for p in sel.split(',')]
    if all(p in('.cx','.cx.light') for p in parts):
      decl=';'.join(x for x in body.split(';') if x.strip().startswith('--'))
      if decl:res.append(f"{','.join(conv(p) for p in parts)}{{{decl}}}")
      continue
    keep=[p for p in parts if p.startswith('.cx') and chre.search(p) and not bad.search(p)]
    if keep:res.append(f"{','.join(conv(p) for p in keep)}{{{body}}}")
handle(walk(src))
print('/* Generated from console/css/console.css: the console project view chrome (top bar, rail, canvas, service panel) for the classic board. */')
print('\n'.join(res))
