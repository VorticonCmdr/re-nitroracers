"""Find arrays of pointers into string data and print them (resolves string tables)."""
import sys, struct, re
from le import load
r = load(sys.argv[1]); m = r.mem
strs = {}
for o in r.objs[1:]:
    b = o['base']
    for mo in re.finditer(rb"[\x20-\x7e]{3,}\x00", bytes(m[b:b+o['vsize']])):
        strs[b+mo.start()] = mo.group()[:-1].decode('latin1')
# scan for runs of dwords that are string addresses
for o in r.objs[1:]:
    b=o['base']; a=b
    while a < b+o['vsize']-4:
        run=[]; q=a
        while True:
            v=struct.unpack_from('<I',m,q)[0]
            if v in strs: run.append(strs[v]); q+=4
            else: break
        if len(run)>=3:
            print('%06x n=%d: %s' % (a,len(run),' | '.join(run)))
            a=q
        else: a+=4
