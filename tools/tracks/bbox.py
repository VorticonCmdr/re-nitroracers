# Print per-value cell count and pixel bounding box for each DATA layer of a track.
import sys
t=int(sys.argv[1]); d=open(f'extracted/DATA/TRACK{t:02d}.DA','rb').read()
for L in range(5):
    bb={}
    for i in range(19200):
        v=d[L*19200+i]; y,x=divmod(i,160)
        b=bb.setdefault(v,[999,999,-1,-1,0]); b[0]=min(b[0],x);b[1]=min(b[1],y);b[2]=max(b[2],x);b[3]=max(b[3],y);b[4]+=1
    if len(bb)==1: continue
    print('layer',L)
    for v,b in sorted(bb.items()): print(f'  {v:3d} 0x{v:02x} n={b[4]:5d} px x{b[0]*4}-{b[2]*4+3} y{b[1]*4}-{b[3]*4+3}')
