"""Annotated dword dump: python3 annot.py EXE START END [step]"""
import sys,struct
from le import load
r=load(sys.argv[1]); m=r.mem
def sat(v):
    if 0x50000<=v<0x90418:
        e=m.find(b'\0',v,v+80)
        if e>v+1 and all(32<=c<127 for c in m[v:e]): return m[v:e].decode()
a=int(sys.argv[2],16); end=int(sys.argv[3],16); step=int(sys.argv[4]) if len(sys.argv)>4 else 1
while a<end:
    v=struct.unpack_from('<I',m,a)[0]; s=sat(v)
    if s: print('%06x: -> %06x "%s"'%(a,v,s)); a+=4
    else:
        print('%06x: %s'%(a, m[a:a+step].hex())) if step>1 else None; a+=step if step>1 else 1
