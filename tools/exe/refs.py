"""Cross-check every asset path referenced by NITRO.EXE against files on disk.
Usage: python3 refs.py GAME_DIR  -> prints referenced-missing and present-unreferenced lists (JSON)."""
import sys, os, re, json
from le import load
game = sys.argv[1]
r = load(os.path.join(game, 'NITRO.EXE')); m = bytes(r.mem)
refs = set()
for mo in re.finditer(rb'[a-zA-Z0-9_\\.?\-]{4,}\x00', m):
    s = mo.group()[:-1].decode().lower()
    if re.search(r'\.(lb_|sp_|an_|fn_|da_|bi_|grd|raw|txt|cfg|bnk|drv|386|hmp|hmi)$', s):
        refs.add(s)
# dynamic names built by the race loader (pre%02d / traf%02d, credits1-4)
for t in range(1, 31):
    refs.add('pictures\\pre%02d.lb_' % t); refs.add('sprites\\traf%02d.sp_' % t)
for k in range(1, 5): refs.add('pictures\\credits%d.lb_' % k)
refs = {x for x in refs if not re.search(r'(pre|traf)00\.', x) and '?' not in x}
present = set()
for root, dirs, files in os.walk(game):
    for f in files:
        rel = os.path.relpath(os.path.join(root, f), game).replace('/', '\\').lower()
        present.add(rel)
missing = sorted(x for x in refs if x not in present)
interesting = re.compile(r'^(anims|pictures|tracks|masks|paths|sprites|data|motion|fonts|language|sfx)\\|^car2car')
unref = sorted(x for x in present if interesting.search(x) and x not in refs)
print(json.dumps({'referenced_missing': missing, 'present_unreferenced': unref}, indent=1))
