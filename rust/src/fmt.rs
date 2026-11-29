//! Format decoders ported from src/formats/*.js: IFF pictures, sprite sets, fonts, and the
//! NITRO.EXE LE table reader. All operate on already-LZSS-decompressed bytes.

// ------------------------------------------------------------------- IFF (.LB_)
pub struct Iff {
    pub w: usize,
    pub h: usize,
    pub pixels: Vec<u8>,   // palette indices, row-major
    pub palette: [u8; 768],
    pub crng: Vec<Crng>,   // DPaint colour-cycle ranges
}

#[derive(Clone)]
pub struct Crng {
    pub rate: u16,
    pub low: u8,
    pub high: u8,
    pub active: bool,
    pub reverse: bool,
}

fn be16(b: &[u8], o: usize) -> usize { ((b[o] as usize) << 8) | b[o + 1] as usize }
fn be32(b: &[u8], o: usize) -> usize {
    ((b[o] as usize) << 24) | ((b[o + 1] as usize) << 16) | ((b[o + 2] as usize) << 8) | b[o + 3] as usize
}
fn id4(b: &[u8], o: usize) -> [u8; 4] { [b[o], b[o + 1], b[o + 2], b[o + 3]] }

pub fn is_iff(b: &[u8]) -> bool {
    b.len() >= 12 && &b[0..4] == b"FORM" && (&b[8..12] == b"PBM " || &b[8..12] == b"ILBM")
}

pub fn decode_iff(b: &[u8]) -> Option<Iff> {
    if !is_iff(b) { return None; }
    let is_pbm = &b[8..12] == b"PBM ";
    let form_end = (8 + be32(b, 4)).min(b.len());
    let mut palette = [0u8; 768];
    let mut bmhd: Option<(usize, usize, u8, u8, u8)> = None; // w,h,planes,masking,compression
    let mut body: Option<(usize, usize)> = None;
    let mut crng: Vec<Crng> = Vec::new();
    let mut o = 12;
    while o + 8 <= form_end {
        let id = id4(b, o);
        let size = be32(b, o + 4);
        let d = o + 8;
        let d_end = (d + size).min(b.len());
        if &id == b"BMHD" {
            bmhd = Some((be16(b, d), be16(b, d + 2), b[d + 8], b[d + 9], b[d + 10]));
        } else if &id == b"CMAP" {
            let n = (d_end - d).min(768);
            palette[..n].copy_from_slice(&b[d..d + n]);
        } else if &id == b"CRNG" && size >= 8 {
            let rate = be16(b, d + 2) as u16;
            let flags = be16(b, d + 4);
            crng.push(Crng { rate, low: b[d + 6], high: b[d + 7], active: flags & 1 != 0, reverse: flags & 2 != 0 });
        } else if &id == b"BODY" {
            body = Some((d, d_end));
        }
        o = d + size + (size & 1);
    }
    let (w, h, planes, masking, compression) = bmhd?;
    let (bs, be_) = body?;
    let pixels = decode_body(b, bs, be_, w, h, planes, masking, compression, is_pbm);
    Some(Iff { w, h, pixels, palette, crng })
}

fn decode_body(src: &[u8], start: usize, end: usize, w: usize, h: usize, planes: u8, masking: u8, compression: u8, is_pbm: bool) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    // reader state
    let mut pos = start;
    let mut read = |dst: &mut [u8], n: usize, pos: &mut usize| {
        if compression == 0 {
            let m = n.min(end.saturating_sub(*pos));
            dst[..m].copy_from_slice(&src[*pos..*pos + m]);
            for v in dst.iter_mut().take(n).skip(m) { *v = 0; }
            *pos += n;
        } else {
            // ByteRun1
            let mut i = 0usize;
            while i < n && *pos < end {
                let c = src[*pos] as i8;
                *pos += 1;
                if c >= 0 {
                    let mut k = c as usize + 1;
                    while k > 0 {
                        let v = if *pos < end { src[*pos] } else { 0 };
                        *pos += 1;
                        if i < n { dst[i] = v; }
                        i += 1;
                        k -= 1;
                    }
                } else if (c as i32) != -128 {
                    let v = if *pos < end { src[*pos] } else { 0 };
                    *pos += 1;
                    let mut k = (257 - (c as i32 + 256 + 1 - 1) ) as usize; // handled below
                    // simpler: count = 257 - cByte  where cByte in 129..255
                    let cb = (c as i32 + 256) as usize; // 129..255
                    k = 257 - cb;
                    while k > 0 {
                        if i < n { dst[i] = v; }
                        i += 1;
                        k -= 1;
                    }
                }
                // c==-128 (0x80): no-op
            }
            for v in dst.iter_mut().take(n).skip(i) { *v = 0; }
        }
    };
    if is_pbm {
        let row_bytes = w + (w & 1);
        let mut row = vec![0u8; row_bytes];
        for y in 0..h {
            read(&mut row, row_bytes, &mut pos);
            out[y * w..y * w + w].copy_from_slice(&row[..w]);
        }
        return out;
    }
    let row_bytes = (((w + 15) >> 4) << 1) as usize;
    let nplanes = planes as usize + if masking == 1 { 1 } else { 0 };
    let mut row = vec![0u8; row_bytes];
    for y in 0..h {
        let base = y * w;
        for p in 0..nplanes {
            read(&mut row, row_bytes, &mut pos);
            if p >= planes as usize || p >= 8 { continue; }
            let bit = 1u8 << p;
            for x in 0..w {
                if row[x >> 3] & (0x80 >> (x & 7)) != 0 {
                    out[base + x] |= bit;
                }
            }
        }
    }
    out
}

// ------------------------------------------------------------------- Sprites (.SP_)
#[derive(Clone)]
pub struct Frame {
    pub w: usize,
    pub h: usize,
    pub hot_x: i32,
    pub hot_y: i32,
    pub off: usize, // pixel data offset in the owning buffer
}

pub struct SpriteSet {
    pub data: Vec<u8>,
    pub frames: Vec<Frame>,
}

fn le16(b: &[u8], o: usize) -> usize { b[o] as usize | ((b[o + 1] as usize) << 8) }
fn le32(b: &[u8], o: usize) -> usize {
    b[o] as usize | ((b[o + 1] as usize) << 8) | ((b[o + 2] as usize) << 16) | ((b[o + 3] as usize) << 24)
}

fn read_frame(b: &[u8], o: usize) -> Option<Frame> {
    if o + 8 > b.len() { return None; }
    let w = le16(b, o);
    let h = le16(b, o + 2);
    if o + 8 + w * h > b.len() { return None; }
    Some(Frame { w, h, hot_x: le16(b, o + 4) as i32, hot_y: le16(b, o + 6) as i32, off: o + 8 })
}

fn try_table(b: &[u8], header: usize, count: usize) -> Option<Vec<Frame>> {
    let base = header + 4 * count;
    if count == 0 || base + 8 > b.len() || le32(b, header) != 0 { return None; }
    let mut frames = Vec::with_capacity(count);
    for i in 0..count {
        let o = base + le32(b, header + 4 * i);
        let next = if i + 1 < count { base + le32(b, header + 4 * (i + 1)) } else { b.len() };
        if o + 8 > b.len() || next > b.len() { return None; }
        let w = le16(b, o);
        let h = le16(b, o + 2);
        if o + 8 + w * h != next { return None; }
        frames.push(read_frame(b, o)?);
    }
    Some(frames)
}

fn try_sequence(b: &[u8]) -> Option<Vec<Frame>> {
    let mut frames = Vec::new();
    let mut o = 0usize;
    while o + 8 <= b.len() {
        let w = le16(b, o);
        let h = le16(b, o + 2);
        if w == 0 || h == 0 { return None; }
        if o + 8 + w * h > b.len() { return None; }
        frames.push(read_frame(b, o)?);
        o += 8 + w * h;
    }
    if o == b.len() && !frames.is_empty() { Some(frames) } else { None }
}

pub fn parse_sprites(data: Vec<u8>) -> Option<SpriteSet> {
    let count = if data.len() >= 2 { le16(&data, 0) } else { 0 };
    if let Some(f) = try_table(&data, 2, count) {
        return Some(SpriteSet { data, frames: f });
    }
    if let Some(f) = try_sequence(&data) {
        return Some(SpriteSet { data, frames: f });
    }
    None
}

// ------------------------------------------------------------------- Font (.FN_)
pub struct Font {
    pub data: Vec<u8>,
    pub space_width: i32,
    pub line_height: i32,
    pub by_code: Vec<Option<Frame>>, // 256
}

pub fn parse_font(data: Vec<u8>) -> Option<Font> {
    let frames = try_table(&data, 2, 256)?;
    let mut by_code: Vec<Option<Frame>> = vec![None; 256];
    for (i, f) in frames.into_iter().enumerate() {
        if f.w != 0 && f.h != 0 {
            by_code[i] = Some(f);
        }
    }
    let sw = data[0] as i32;
    let lh = data[1] as i32;
    Some(Font { data, space_width: sw, line_height: lh, by_code })
}

// ------------------------------------------------------------------- NITRO.EXE LE reader
// Minimal LE page-map reader (see src/formats/track.js leReader): no fixups needed for data tables.
pub struct ExeTables {
    pub grids: Vec<[(u16, u16, u8); 8]>, // [track] -> 8 x (x,y,heading)
    pub schedule: Vec<[[u8; 8]; 8]>,     // [track][slot][lap%8]
    pub surfaces: [[u8; 5]; 15],
    pub tint: Vec<[u8; 4]>,              // [track] -> R%,G%,B%,shade%
}

struct Le<'a> {
    b: &'a [u8],
    objs: Vec<(u32, u32, u32, u32)>, // vsize, base, pmi, pmn
    page_size: u32,
    page_map: usize,
    data_pages: u32,
}

impl<'a> Le<'a> {
    fn new(b: &'a [u8]) -> Option<Le<'a>> {
        if b.len() < 0x40 || b[0] != 0x4d || b[1] != 0x5a { return None; }
        let lo = le32(b, 0x3c);
        if lo + 0xc4 > b.len() || b[lo] != 0x4c || b[lo + 1] != 0x45 { return None; }
        let page_size = le32(b, lo + 0x28) as u32;
        let obj_tab = lo + le32(b, lo + 0x40);
        let n_obj = le32(b, lo + 0x44);
        let page_map = lo + le32(b, lo + 0x48);
        let data_pages = le32(b, lo + 0x80) as u32;
        let mut objs = Vec::new();
        for i in 0..n_obj {
            let o = obj_tab + i * 24;
            objs.push((le32(b, o) as u32, le32(b, o + 4) as u32, le32(b, o + 12) as u32, le32(b, o + 16) as u32));
        }
        Some(Le { b, objs, page_size, page_map, data_pages })
    }
    fn file_off(&self, a: u32) -> i64 {
        for &(vsize, base, pmi, pmn) in &self.objs {
            if a < base || a >= base + vsize { continue; }
            let pg = (a - base) / self.page_size;
            if pg >= pmn { return -1; }
            let e = self.page_map + (pmi as usize - 1 + pg as usize) * 4;
            let pn = ((self.b[e] as u32) << 16) | ((self.b[e + 1] as u32) << 8) | self.b[e + 2] as u32;
            return (self.data_pages + (pn - 1) * self.page_size + (a - base) % self.page_size) as i64;
        }
        -1
    }
    fn read(&self, addr: u32, len: usize) -> Option<Vec<u8>> {
        let mut out = vec![0u8; len];
        for i in 0..len {
            let o = self.file_off(addr + i as u32);
            if o < 0 || o as usize >= self.b.len() { return None; }
            out[i] = self.b[o as usize];
        }
        Some(out)
    }
}

pub fn read_exe_tables(exe: &[u8]) -> Option<ExeTables> {
    let le = Le::new(exe)?;
    let g = le.read(0x889aa, 30 * 8 * 4)?;
    let h = le.read(0x88d6a, 30 * 8)?;
    let s = le.read(0x80550, 30 * 64)?;
    let sf = le.read(0x51024, 15 * 5)?;
    let tn = le.read(0x52d41, 30 * 16)?; // 30 x 4 dwords
    let mut grids = Vec::new();
    let mut schedule = Vec::new();
    let mut tint = Vec::new();
    for t in 0..30 {
        let mut slots = [(0u16, 0u16, 0u8); 8];
        for k in 0..8 {
            let o = (t * 8 + k) * 4;
            let x = le16(&g, o) as u16;
            let y = le16(&g, o + 2) as u16;
            let heading = h[t * 8 + k];
            if x >= 640 || y >= 480 || heading >= 32 { return None; }
            slots[k] = (x, y, heading);
        }
        grids.push(slots);
        let mut rows = [[0u8; 8]; 8];
        for c in 0..8 {
            for l in 0..8 {
                let v = s[t * 64 + c * 8 + l];
                if v > 7 { return None; }
                rows[c][l] = v;
            }
        }
        schedule.push(rows);
        let o = t * 16;
        tint.push([
            (le32(&tn, o) & 0xff) as u8,
            (le32(&tn, o + 4) & 0xff) as u8,
            (le32(&tn, o + 8) & 0xff) as u8,
            (le32(&tn, o + 12) & 0xff) as u8,
        ]);
    }
    let mut surfaces = [[0u8; 5]; 15];
    for i in 0..15 {
        surfaces[i].copy_from_slice(&sf[i * 5..i * 5 + 5]);
    }
    Some(ExeTables { grids, schedule, surfaces, tint })
}

// ------------------------------------------------------------------- LPF animation (.AN_)
// DeluxePaint Animation "large page file" (RunSkipDump deltas, 320x200x256). See
// docs/findings/animations.md. The .AN_ bytes are already Nitro-LZSS-decompressed by the caller.
pub struct Anim {
    pub bytes: Vec<u8>,
    pub w: usize,
    pub h: usize,
    pub fps: u16,
    pub frames: usize,            // displayable frames (excludes the loop-delta record)
    pub palette: [u8; 768],       // RGB
    pub records: Vec<(usize, usize)>, // per record: (stream offset into bytes, stream length)
}

pub fn parse_lpf(bytes: Vec<u8>) -> Option<Anim> {
    if bytes.len() < 0xB00 || &bytes[0..4] != b"LPF " { return None; }
    if bytes[29] != 1 { return None; } // compressionType must be RunSkipDump
    let n_lps = le16(&bytes, 6);
    let n_records = le32(&bytes, 8);
    let w = le16(&bytes, 20);
    let h = le16(&bytes, 22);
    let has_last_delta = bytes[26] != 0;
    let fps = le16(&bytes, 68) as u16;
    if w == 0 || h == 0 || n_records == 0 { return None; }
    // palette: 256 x {B,G,R,0} at 0x100
    let mut palette = [0u8; 768];
    for i in 0..256 {
        let o = 0x100 + i * 4;
        palette[i * 3] = bytes[o + 2];
        palette[i * 3 + 1] = bytes[o + 1];
        palette[i * 3 + 2] = bytes[o];
    }
    let mut records: Vec<Option<(usize, usize)>> = vec![None; n_records];
    const PAGES_OFFSET: usize = 0xB00;
    const PAGE_SIZE: usize = 0x10000;
    const LP_TABLE_OFFSET: usize = 0x500;
    for p in 0..n_lps {
        let t = LP_TABLE_OFFSET + p * 6;
        let base = PAGES_OFFSET + p * PAGE_SIZE;
        if base + 8 > bytes.len() { return None; }
        let base_record = le16(&bytes, t);
        let page_nrec = le16(&bytes, t + 2);
        let page_nbytes = le16(&bytes, t + 4);
        // validate page header mirrors the table
        if le16(&bytes, base) != base_record || le16(&bytes, base + 2) != page_nrec
            || le16(&bytes, base + 4) != page_nbytes || le16(&bytes, base + 6) != 0 {
            return None;
        }
        let mut data_pos = base + 8 + page_nrec * 2;
        let end = data_pos + page_nbytes;
        if end > bytes.len() { return None; }
        for r in 0..page_nrec {
            let size = le16(&bytes, base + 8 + r * 2);
            let idx = base_record + r;
            if idx >= n_records || records[idx].is_some() { return None; }
            if size == 0 {
                records[idx] = Some((data_pos, 0));
            } else {
                if size < 4 { return None; }
                let flags = bytes[data_pos + 1];
                let mut skip = 4;
                if flags != 0 {
                    let extra = le16(&bytes, data_pos + 2);
                    skip += extra + (extra & 1);
                }
                records[idx] = Some((data_pos + skip, size - skip));
            }
            data_pos += size;
        }
        if data_pos != end { return None; }
    }
    let records: Vec<(usize, usize)> = match records.into_iter().collect::<Option<Vec<_>>>() {
        Some(v) => v,
        None => return None,
    };
    let frames = if has_last_delta && n_records > 1 { n_records - 1 } else { n_records };
    Some(Anim { bytes, w, h, fps, frames, palette, records })
}

/// Apply one RunSkipDump delta stream to `fb` (w*h indices) in place. Ignores a malformed tail.
pub fn apply_rsd(src: &[u8], start: usize, len: usize, fb: &mut [u8]) {
    let end = (start + len).min(src.len());
    let fb_len = fb.len();
    let mut ip = start;
    let mut op = 0usize;
    while ip < end {
        let cnt = src[ip]; ip += 1;
        if cnt == 0 {
            // run: n, colour
            if ip + 1 >= end { break; }
            let n = src[ip] as usize; let colour = src[ip + 1]; ip += 2;
            if op + n > fb_len { break; }
            for k in 0..n { fb[op + k] = colour; }
            op += n;
        } else if cnt < 0x80 {
            // dump cnt bytes
            let n = cnt as usize;
            if op + n > fb_len || ip + n > end { break; }
            fb[op..op + n].copy_from_slice(&src[ip..ip + n]);
            ip += n; op += n;
        } else if cnt > 0x80 {
            // skip (cnt & 0x7F)
            op += (cnt & 0x7f) as usize;
            if op > fb_len { break; }
        } else {
            // 0x80: long op, u16 w
            if ip + 1 >= end { break; }
            let wv = le16(src, ip); ip += 2;
            if wv == 0 { break; } // stop
            if wv < 0x8000 {
                op += wv; if op > fb_len { break; }
            } else if wv < 0xC000 {
                let n = wv & 0x3FFF;
                if op + n > fb_len || ip + n > end { break; }
                fb[op..op + n].copy_from_slice(&src[ip..ip + n]);
                ip += n; op += n;
            } else {
                let n = wv & 0x3FFF;
                if ip >= end { break; }
                let colour = src[ip]; ip += 1;
                if op + n > fb_len { break; }
                for k in 0..n { fb[op + k] = colour; }
                op += n;
            }
        }
    }
}
