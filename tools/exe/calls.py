"""List call sites of a function (E8 rel32 scan) with preceding instructions: python3 calls.py EXE TARGET [ctxbytes]"""
import sys, struct, capstone
from le import load
r=load(sys.argv[1]); m=r.mem; t=int(sys.argv[2],16); ctx=int(sys.argv[3]) if len(sys.argv)>3 else 40
c=r.objs[0]; md=capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_32)
def sites(t):
    out=[]
    for a in range(c['base'], c['base']+c['vsize']-5):
        if m[a]==0xe8 and a+5+struct.unpack_from('<i',m,a+1)[0]==t: out.append(a)
    return out
if __name__=='__main__':
  for a in sites(t):
    print('--- %06x' % a)
    # try to sync disassembly ending exactly at a
    for back in range(ctx, ctx+16):
        ins=list(md.disasm(bytes(m[a-back:a]), a-back))
        if ins and ins[-1].address+ins[-1].size==a:
            for y in ins[-6:]: print('   %06x %s %s' % (y.address,y.mnemonic,y.op_str))
            break
