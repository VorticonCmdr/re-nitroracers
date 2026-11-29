import sys, re
from le import load
r = load(sys.argv[1])
m = r.mem
import struct
for base,size in [(o["base"],o["vsize"]) for o in r.objs[1:]]:
  for mo in re.finditer(rb"[\x20-\x7e\t\r\n]{3,}\x00", bytes(m[base:base+size])):
    print('%06x %r' % (base+mo.start(), mo.group()[:-1].decode('latin1')))
