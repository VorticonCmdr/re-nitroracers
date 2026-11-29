// ISO9660 reader over a byte source { size, read(offset, length) -> Promise<Uint8Array> }.
// Handles cooked 2048-byte images and raw 2352-byte sectors (Mode 1, Mode 2 Form 1 / CD-ROM XA).
// Joliet (UCS-2 names) is used when present and opts.joliet !== false; Rock Ridge NM names are
// honoured if a SUSP "SP" entry is found. Browser + Node, no deps.
//
// The Nitro Racers CD: track 1 is MODE2/2352, CD-ROM XA "CD-RTOS CD-BRIDGE", all Form 1:
// user data = bytes 24..2071 of each raw sector. It has a primary VD (16), a Joliet SVD (17), terminator (18).

const SYNC = [0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00];
const td = (enc) => new TextDecoder(enc);
const latin1 = td('latin1');
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u16be = (b, o) => (b[o] << 8) | b[o + 1];

function decodeUcs2be(bytes) {
  let s = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(u16be(bytes, i));
  return s;
}

/**
 * @param {{size:number, read:(o:number,l:number)=>Promise<Uint8Array>}} source
 * @param {{ startLba?: number, sectorSize?: 2048|2352, joliet?: boolean }} [opts]
 *   startLba: track start sector inside the source (0 for track 1).
 */
export async function openIso(source, opts = {}) {
  const startLba = opts.startLba ?? 0;
  let sectorSize = opts.sectorSize;
  if (!sectorSize) {
    const head = await source.read(startLba * 2352, 12);
    sectorSize = SYNC.every((v, i) => head[i] === v) ? 2352 : 2048;
  }
  const iso = new IsoImage(source, startLba, sectorSize);
  await iso._init(opts.joliet !== false);
  return iso;
}

export class IsoImage {
  constructor(source, startLba, sectorSize) {
    this.source = source; this.startLba = startLba; this.sectorSize = sectorSize;
    this.form2Sectors = 0; // count of Form 2 sectors encountered while reading
  }

  /** Read `count` logical sectors starting at `lba`, returning concatenated 2048-byte user data. */
  async readSectors(lba, count) {
    const ss = this.sectorSize;
    const raw = await this.source.read((this.startLba + lba) * ss, count * ss);
    if (ss === 2048) return raw;
    const out = new Uint8Array(count * 2048);
    for (let i = 0; i < count; i++) {
      const s = i * ss;
      const mode = raw[s + 15];
      let dataOff = 16;
      if (mode === 2) {
        dataOff = 24;
        if (raw[s + 18] & 0x20) this.form2Sectors++; // Form 2 (2324 bytes) — not expected in ISO file data
      }
      out.set(raw.subarray(s + dataOff, s + dataOff + 2048), i * 2048);
    }
    return out;
  }

  /** Raw sector info (mode/subheader) for diagnostics. */
  async sectorHeader(lba) {
    if (this.sectorSize === 2048) return { mode: 1, form: 1 };
    const raw = await this.source.read((this.startLba + lba) * 2352, 24);
    const mode = raw[15];
    return mode === 2
      ? { mode, file: raw[16], channel: raw[17], submode: raw[18], coding: raw[19], form: raw[18] & 0x20 ? 2 : 1 }
      : { mode, form: 1 };
  }

  async _init(preferJoliet) {
    this.descriptors = [];
    let primary = null, joliet = null;
    for (let lba = 16; lba < 16 + 32; lba++) {
      const d = await this.readSectors(lba, 1);
      if (latin1.decode(d.subarray(1, 6)) !== 'CD001') break;
      const type = d[0];
      this.descriptors.push({ lba, type });
      if (type === 255) break;
      if (type === 1 && !primary) primary = d;
      if (type === 2 && d[88] === 0x25 && d[89] === 0x2f && [0x40, 0x43, 0x45].includes(d[90])) joliet = d;
    }
    if (!primary) throw new Error('No ISO9660 primary volume descriptor found');
    this.hasJoliet = !!joliet;
    this.volumeId = latin1.decode(primary.subarray(40, 72)).trim();
    this.systemId = latin1.decode(primary.subarray(8, 40)).trim();
    this.volumeSpaceSectors = u32(primary, 80);
    this.publisherId = latin1.decode(primary.subarray(318, 446)).trim();
    this.applicationId = latin1.decode(primary.subarray(574, 702)).trim();
    this.creationDate = latin1.decode(primary.subarray(813, 830)).trim();
    this.isXA = latin1.decode(primary.subarray(1024, 1032)) === 'CD-XA001';
    const useJ = preferJoliet && joliet;
    this.nameMode = useJ ? 'joliet' : 'iso';
    const vd = useJ ? joliet : primary;
    this.root = this._parseRecord(vd, 156, '');
    this.root.name = ''; this.root.path = '';
    // Rock Ridge detection: SUSP "SP" in the root "." record's system use area (primary tree only)
    this.rockRidge = false;
    if (!useJ) {
      const rootDir = await this.readSectors(this.root.lba, 1);
      const su = this._systemUse(rootDir, 0);
      if (su.length >= 7 && su[0] === 0x53 && su[1] === 0x50) this.rockRidge = true;
    }
    this._dirCache = new Map();
  }

  _systemUse(buf, off) {
    const len = buf[off], nameLen = buf[off + 32];
    const start = off + 33 + nameLen + (nameLen % 2 === 0 ? 1 : 0);
    return buf.subarray(start, off + len);
  }

  _parseRecord(buf, off, parentPath) {
    const len = buf[off];
    const lba = u32(buf, off + 2), size = u32(buf, off + 10);
    const d = buf.subarray(off + 18, off + 25);
    const tz = (d[6] << 24) >> 24; // signed, 15-min units
    const date = new Date(Date.UTC(1900 + d[0], d[1] - 1, d[2], d[3], d[4], d[5]) - tz * 15 * 60000);
    const flags = buf[off + 25];
    const nameLen = buf[off + 32];
    const nameBytes = buf.subarray(off + 33, off + 33 + nameLen);
    let name;
    if (nameLen === 1 && nameBytes[0] <= 1) name = nameBytes[0] === 0 ? '.' : '..';
    else if (this.nameMode === 'joliet') name = decodeUcs2be(nameBytes);
    else name = latin1.decode(nameBytes);
    name = name.replace(/;\d+$/, '');
    if (!(flags & 2)) name = name.replace(/\.$/, '');
    const entry = { name, isDir: !!(flags & 2), size, lba, sectors: Math.ceil(size / 2048), date, hidden: !!(flags & 1) };
    const su = this._systemUse(buf, off);
    // CD-XA attributes (14 bytes, 'XA' at +6)
    if (su.length >= 14 && su[6] === 0x58 && su[7] === 0x41) {
      const a = u16be(su, 4);
      entry.xa = { attributes: a, form1: !!(a & 0x0800), form2: !!(a & 0x1000), interleaved: !!(a & 0x2000), cdda: !!(a & 0x4000) };
    }
    if (this.rockRidge) {
      let nm = '';
      for (let p = 0; p + 4 <= su.length;) {
        const sig = String.fromCharCode(su[p], su[p + 1]), l = su[p + 2];
        if (!l) break;
        if (sig === 'NM') nm += latin1.decode(su.subarray(p + 5, p + l));
        p += l;
      }
      if (nm) entry.name = nm;
    }
    entry.path = parentPath ? `${parentPath}/${entry.name}` : entry.name;
    void len;
    return entry;
  }

  /** List one directory (entry object or path). Returns entries without "." / "..". */
  async readDir(dir = this.root) {
    if (typeof dir === 'string') dir = await this.stat(dir);
    if (!dir || !dir.isDir) throw new Error(`Not a directory: ${dir?.path}`);
    if (this._dirCache.has(dir.lba)) return this._dirCache.get(dir.lba);
    const buf = await this.readSectors(dir.lba, dir.sectors);
    const out = [];
    for (let off = 0; off < dir.size;) {
      const len = buf[off];
      if (len === 0) { off = (Math.floor(off / 2048) + 1) * 2048; continue; } // records never span sectors
      const e = this._parseRecord(buf, off, dir.path);
      off += len;
      if (e.name !== '.' && e.name !== '..') out.push(e);
    }
    this._dirCache.set(dir.lba, out);
    return out;
  }

  /** Recursive tree: root entry with `children` arrays on directories. */
  async tree(dir = this.root) {
    const node = { ...dir, children: [] };
    for (const e of await this.readDir(dir)) node.children.push(e.isDir ? await this.tree(e) : e);
    return node;
  }

  /** Flat list of all files (and dirs if includeDirs) with full paths. */
  async walk({ includeDirs = false } = {}) {
    const out = [];
    const rec = async (d) => {
      for (const e of await this.readDir(d)) {
        if (e.isDir) { if (includeDirs) out.push(e); await rec(e); } else out.push(e);
      }
    };
    await rec(this.root);
    return out;
  }

  /** Look up a path (case-insensitive, '/' or '\\' separators). Returns entry or null. */
  async stat(path) {
    const parts = path.split(/[\\/]+/).filter(Boolean);
    let cur = this.root;
    for (const p of parts) {
      if (!cur.isDir) return null;
      const want = p.toUpperCase();
      const next = (await this.readDir(cur)).find((e) => e.name.toUpperCase() === want);
      if (!next) return null;
      cur = next;
    }
    return cur;
  }

  /** Read a whole file (path or entry). */
  async readFile(pathOrEntry) {
    const e = typeof pathOrEntry === 'string' ? await this.stat(pathOrEntry) : pathOrEntry;
    if (!e) throw new Error(`File not found on CD: ${pathOrEntry}`);
    if (e.isDir) throw new Error(`Is a directory: ${e.path}`);
    return this.readFileRange(e, 0, e.size);
  }

  /** Read `length` bytes at `offset` within a file. */
  async readFileRange(pathOrEntry, offset, length) {
    const e = typeof pathOrEntry === 'string' ? await this.stat(pathOrEntry) : pathOrEntry;
    if (!e) throw new Error(`File not found on CD: ${pathOrEntry}`);
    length = Math.max(0, Math.min(length, e.size - offset));
    if (!length) return new Uint8Array(0);
    const first = Math.floor(offset / 2048), last = Math.floor((offset + length - 1) / 2048);
    const data = await this.readSectors(e.lba + first, last - first + 1);
    const s = offset - first * 2048;
    return data.subarray(s, s + length);
  }
}
