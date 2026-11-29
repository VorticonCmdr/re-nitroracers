"""Disassembly helpers over the flat LE image.
  python3 ledis.py EXE xref ADDR [ADDR...]   -> code locations containing the dword ADDR (fixup-applied)
  python3 ledis.py EXE dis START [COUNT]     -> disassemble COUNT instructions from START
  python3 ledis.py EXE func ADDR             -> disassemble from the function start containing ADDR (heuristic) to ret
"""
import sys, struct, re
from le import load
import capstone
EXE = sys.argv[1]
r = load(EXE); m = r.mem
code = r.objs[0]
md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_32)
_strcache = {}
def sat(v):
    if 0x50000 <= v < 0x90418:
        e = m.find(b'\0', v, v+80)
        if e > v + 2:
            s = m[v:e]
            if all(32 <= c < 127 for c in s): return s.decode()
    return None
def xref(t):
    b = struct.pack('<I', t); out=[]
    i = m.find(b, code['base'], code['base']+code['vsize'])
    while i != -1:
        out.append(i); i = m.find(b, i+1, code['base']+code['vsize'])
    return out
def dis(start, count=60, stop_ret=False):
    n=0
    for ins in md.disasm(bytes(m[start:start+count*16]), start):
        txt = '%06x  %-8s %s' % (ins.address, ins.mnemonic, ins.op_str)
        for h in re.findall(r'0x[0-9a-f]{5,}', ins.op_str):
            s = sat(int(h,16))
            if s: txt += '   ; "%s"' % s
        print(txt); n+=1
        if n>=count or (stop_ret and ins.mnemonic in ('ret','jmp') and ins.mnemonic=='ret'): break
def funcstart(a):
    # Watcom functions are often aligned and start after ret/jmp; scan back for common prologue pushes after a ret (0xc3)
    q = a
    while q > code['base']:
        if m[q-1] == 0xc3 and m[q] in (0x53,0x51,0x52,0x56,0x57,0x55,0x83,0x81,0x68,0x89,0x8b,0xb8,0x31,0xe8,0xa1,0xc7,0x0f,0x80,0xa0,0x66,0xc6,0xbb,0xba,0xb9,0xbe,0xbf,0x84,0x85,0x3b,0x39,0x8a,0x8d):
            return q
        q -= 1
    return a
if __name__ == '__main__':
    cmd = sys.argv[2]
    if cmd == 'xref':
        for a in sys.argv[3:]:
            t=int(a,16); print('%x:' % t, ' '.join('%x' % x for x in xref(t)))
    elif cmd == 'dis':
        dis(int(sys.argv[3],16), int(sys.argv[4]) if len(sys.argv)>4 else 60)
    elif cmd == 'func':
        s = funcstart(int(sys.argv[3],16)); print('; func ~%x' % s)
        dis(s, int(sys.argv[4]) if len(sys.argv)>4 else 400, stop_ret=True)
