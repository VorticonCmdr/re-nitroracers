"""Minimal LE (DOS/4GW, Watcom) loader: builds a flat memory image with fixups applied.
Usage: from le import load; img = load(path)  -> img.mem (bytearray), img.objs, img.base, img.entry
Objects are placed at their LE 'reloc base' addresses (usually 0x10000, 0x20000/...)."""
import struct, sys

class LE:
    pass

def load(path):
    d = open(path, 'rb').read()
    lo = struct.unpack_from('<I', d, 0x3c)[0]
    assert d[lo:lo+2] == b'LE'
    h = lambda off, fmt='<I': struct.unpack_from(fmt, d, lo+off)[0]
    pagesize = h(0x28); lastpage = h(0x2c)
    objtab = lo + h(0x40); nobj = h(0x44)
    pagemap = lo + h(0x48)
    fpt = lo + h(0x68); frt = lo + h(0x6c)
    datapages = h(0x80)
    npages = h(0x14)
    eip_obj = h(0x18); eip = h(0x1c); esp_obj = h(0x20); esp = h(0x24)
    objs = []
    for i in range(nobj):
        vsize, base, flags, pmi, pmn, _ = struct.unpack_from('<6I', d, objtab + i*24)
        objs.append(dict(n=i+1, vsize=vsize, base=base, flags=flags, pmi=pmi, pmn=pmn))
    top = max(o['base'] + o['vsize'] for o in objs)
    mem = bytearray(top + 0x1000)
    # page map entries (LE): 4 bytes: 3-byte page number (big-endian-ish hi/lo) + flags
    def pagenum(p):
        e = d[pagemap + (p-1)*4: pagemap + p*4]
        return (e[0] << 16) | (e[1] << 8) | e[2]
    page_va = {}
    for o in objs:
        for k in range(o['pmn']):
            p = o['pmi'] + k
            pn = pagenum(p)
            off = datapages + (pn-1)*pagesize
            size = lastpage if pn == npages else pagesize
            va = o['base'] + k*pagesize
            mem[va:va+size] = d[off:off+size]
            page_va[p] = va
    # fixups
    nfix = 0
    for p in range(1, npages+1):
        a = struct.unpack_from('<I', d, fpt + (p-1)*4)[0]
        b = struct.unpack_from('<I', d, fpt + p*4)[0]
        q = frt + a; end = frt + b
        va = page_va.get(p)
        while q < end:
            src = d[q]; flg = d[q+1]; q += 2
            stype = src & 0xf
            if src & 0x20:
                cnt = d[q]; q += 1
                offs = None
            else:
                srcoff = struct.unpack_from('<h', d, q)[0]; q += 2
            if flg & 3 != 0:
                raise ValueError('non-internal fixup %x' % flg)
            if flg & 0x40:
                tobj = struct.unpack_from('<H', d, q)[0]; q += 2
            else:
                tobj = d[q]; q += 1
            if stype == 2:  # 16-bit selector
                toff = 0
            elif flg & 0x10:
                toff = struct.unpack_from('<I', d, q)[0]; q += 4
            else:
                toff = struct.unpack_from('<H', d, q)[0]; q += 2
            if src & 0x20:
                offs = list(struct.unpack_from('<%dh' % cnt, d, q)); q += 2*cnt
            else:
                offs = [srcoff]
            tgt = objs[tobj-1]['base'] + toff
            for so in offs:
                if va is None: continue
                at = va + so
                if at < 0: continue
                if stype == 7:
                    struct.pack_into('<I', mem, at, tgt & 0xffffffff)
                elif stype == 8:  # 32-bit self-relative
                    struct.pack_into('<i', mem, at, tgt - (at + 4))
                elif stype == 5:
                    struct.pack_into('<H', mem, at, toff & 0xffff)
                elif stype == 2:
                    struct.pack_into('<H', mem, at, tobj)
                elif stype == 6:  # 16:32 pointer
                    struct.pack_into('<IH', mem, at, tgt, tobj)
                nfix += 1
    r = LE(); r.mem = mem; r.objs = objs; r.entry = objs[eip_obj-1]['base'] + eip; r.nfix = nfix
    return r

if __name__ == '__main__':
    r = load(sys.argv[1])
    for o in r.objs: print('obj%d base=%x vsize=%x flags=%x pages=%d' % (o['n'], o['base'], o['vsize'], o['flags'], o['pmn']))
    print('entry %x fixups %d' % (r.entry, r.nfix))
