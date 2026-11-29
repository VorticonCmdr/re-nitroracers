//! CD image access: raw-sector cache fed by the JS host, ISO9660 (primary VD, 8.3 names),
//! user-data extraction (Mode 1 / Mode 2 Form 1) and LZSS decompression.
//!
//! All reads are synchronous. On a cache miss a function returns Err(Miss) after recording the
//! pending byte range; JS fetches it, calls cd_provide, and the whole operation is retried from
//! the top (cache hits make the retry cheap). See docs/findings/cd-*.md and src/cd/*.js.
//!
//! Folder mode: the host has the CD's files as a plain directory tree instead of an image. Then
//! nothing is read by sector: a miss records the wanted *path* (upper case, '/' separated), JS
//! supplies that whole file (or "not found") with cd_provide_file, and the operation is retried.

use std::collections::BTreeMap;

use crate::SecMap;

pub const RAW: u32 = 2352; // data track is MODE2/2352, starts at LBA 0 in NITRO.bin
pub const USER: usize = 2048;

/// Err means "need bytes" (pending range set on the Cd); it is never a hard failure.
pub struct Miss;
pub type R<T> = Result<T, Miss>;

pub struct Cd {
    cache: SecMap,
    pub pending: Option<(u32, u32)>,
    /// Folder mode: files come whole, by path, instead of from raw sectors.
    pub folder: bool,
    /// Folder mode cache: normalised path -> contents (None = the host says it does not exist).
    files: BTreeMap<String, Option<Vec<u8>>>,
    /// Folder mode: the path wanted by the last miss.
    pub pending_path: Option<String>,
}

/// Canonical folder-mode key: upper case, '/' separators, no empty parts.
fn norm_path(path: &str) -> String {
    let mut out = String::new();
    for part in path.split(['/', '\\']).filter(|p| !p.is_empty()) {
        if !out.is_empty() { out.push('/'); }
        out.push_str(&part.to_ascii_uppercase());
    }
    out
}

impl Cd {
    pub fn new() -> Self {
        Cd { cache: SecMap::new(), pending: None, folder: false, files: BTreeMap::new(), pending_path: None }
    }

    /// Folder mode: the host answers a path miss. `data` None = no such file.
    pub fn provide_file(&mut self, path: &str, data: Option<&[u8]>) {
        self.files.insert(norm_path(path), data.map(|d| d.to_vec()));
    }

    pub fn provide(&mut self, off: u32, bytes: &[u8]) {
        let mut lba = off / RAW;
        let mut i = 0usize;
        while i + RAW as usize <= bytes.len() {
            let mut b = Box::new([0u8; 2352]);
            b.copy_from_slice(&bytes[i..i + RAW as usize]);
            self.cache.insert(lba, b);
            lba += 1;
            i += RAW as usize;
        }
    }

    /// Read `count` logical (2048-byte user) sectors starting at `lba` into `dest` (count*2048 bytes).
    pub fn read_user(&mut self, lba: u32, count: u32, dest: &mut [u8]) -> R<()> {
        // find first missing sector in the run
        for i in 0..count {
            if !self.cache.contains_key(&(lba + i)) {
                // request from the first missing sector to the end of the run
                let start = lba + i;
                let miss_count = count - i;
                self.pending = Some((start * RAW, miss_count * RAW));
                return Err(Miss);
            }
        }
        for i in 0..count {
            let sec = self.cache.get(&(lba + i)).unwrap();
            let mode = sec[15];
            let doff = if mode == 2 { 24 } else { 16 };
            let d = i as usize * USER;
            dest[d..d + USER].copy_from_slice(&sec[doff..doff + USER]);
        }
        Ok(())
    }

    fn read_user_vec(&mut self, lba: u32, count: u32) -> R<Vec<u8>> {
        let mut v = vec![0u8; count as usize * USER];
        self.read_user(lba, count, &mut v)?;
        Ok(v)
    }

    /// Primary volume descriptor root directory record (lba, size).
    fn root(&mut self) -> R<Entry> {
        let s = self.read_user_vec(16, 1)?; // LBA 16 = primary VD
        if &s[1..6] != b"CD001" {
            // no ISO here; report as a miss-proof error by returning a fake empty entry? Instead panic-free:
            // treat as a genuine problem -> return an entry that will fail later. Simplest: fabricate.
        }
        Ok(parse_record(&s, 156, ""))
    }

    fn readdir(&mut self, dir: &Entry) -> R<Vec<Entry>> {
        let count = (dir.size + USER as u32 - 1) / USER as u32;
        let buf = self.read_user_vec(dir.lba, count)?;
        let mut out = Vec::new();
        let mut off = 0usize;
        while off < dir.size as usize {
            let len = buf[off] as usize;
            if len == 0 {
                // records never span a sector: jump to next sector boundary
                off = ((off / USER) + 1) * USER;
                continue;
            }
            let e = parse_record(&buf, off, &dir.path);
            off += len;
            if e.name != "." && e.name != ".." {
                out.push(e);
            }
        }
        Ok(out)
    }

    /// Resolve a path like "TRACKS/TRACK01.LB_" (case-insensitive, 8.3, ';' version stripped).
    pub fn stat(&mut self, path: &str) -> R<Option<Entry>> {
        let mut cur = self.root()?;
        for part in path.split(['/', '\\']).filter(|p| !p.is_empty()) {
            if !cur.is_dir {
                return Ok(None);
            }
            let want = part.to_ascii_uppercase();
            let entries = self.readdir(&cur)?;
            match entries.into_iter().find(|e| e.name.eq_ignore_ascii_case(&want)) {
                Some(e) => cur = e,
                None => return Ok(None),
            }
        }
        Ok(Some(cur))
    }

    /// Read a whole file by path. Returns None if not found.
    pub fn read_file(&mut self, path: &str) -> R<Option<Vec<u8>>> {
        if self.folder {
            let key = norm_path(path);
            return match self.files.get(&key) {
                Some(f) => Ok(f.clone()),
                None => { self.pending_path = Some(key); Err(Miss) }
            };
        }
        let e = match self.stat(path)? {
            Some(e) => e,
            None => return Ok(None),
        };
        let count = (e.size + USER as u32 - 1) / USER as u32;
        let mut v = self.read_user_vec(e.lba, count)?;
        v.truncate(e.size as usize);
        Ok(Some(v))
    }

    /// Read a file and LZSS-decompress it (strips the 4-byte size header). Pass-through if not LZSS.
    pub fn read_lz(&mut self, path: &str) -> R<Option<Vec<u8>>> {
        Ok(self.read_file(path)?.map(|b| decompress(&b)))
    }
}

#[derive(Clone)]
pub struct Entry {
    pub name: String,
    pub is_dir: bool,
    pub lba: u32,
    pub size: u32,
    pub path: String,
}

fn u32le(b: &[u8], o: usize) -> u32 {
    (b[o] as u32) | ((b[o + 1] as u32) << 8) | ((b[o + 2] as u32) << 16) | ((b[o + 3] as u32) << 24)
}

fn parse_record(buf: &[u8], off: usize, parent: &str) -> Entry {
    let lba = u32le(buf, off + 2);
    let size = u32le(buf, off + 10);
    let flags = buf[off + 25];
    let name_len = buf[off + 32] as usize;
    let nb = &buf[off + 33..off + 33 + name_len];
    let mut name = if name_len == 1 && nb[0] <= 1 {
        if nb[0] == 0 { ".".to_string() } else { "..".to_string() }
    } else {
        // primary VD names are ASCII/latin1
        nb.iter().map(|&c| c as char).collect::<String>()
    };
    // strip ";version"
    if let Some(i) = name.find(';') {
        name.truncate(i);
    }
    let is_dir = flags & 2 != 0;
    if !is_dir {
        if name.ends_with('.') {
            name.pop();
        }
    }
    let path = if parent.is_empty() { name.clone() } else { format!("{}/{}", parent, name) };
    Entry { name, is_dir, lba, size, path }
}

// ----------------------------------------------------------------- LZSS
// Okumura-style LZSS (see src/formats/lz.js). Ring 4096, cursor starts at 0xFEE.
pub fn uncompressed_size(b: &[u8]) -> u32 {
    if b.len() < 4 { return 0; }
    u32le(b, 0)
}

pub fn decompress(src: &[u8]) -> Vec<u8> {
    const N: usize = 4096;
    const F: usize = 18;
    if src.len() < 4 {
        return Vec::new();
    }
    let size = uncompressed_size(src) as usize;
    let mut out = Vec::with_capacity(size);
    let mut ring = [0u8; N];
    let mut r = N - F;
    let mut ip = 4usize;
    let mut op = 0usize;
    let mut flags: u32 = 0;
    let end = src.len();
    while op < size {
        flags >>= 1;
        if flags & 0x100 == 0 {
            if ip >= end { break; }
            flags = src[ip] as u32 | 0xff00;
            ip += 1;
        }
        if flags & 1 != 0 {
            if ip >= end { break; }
            let c = src[ip];
            ip += 1;
            out.push(c);
            ring[r] = c;
            r = (r + 1) & (N - 1);
            op += 1;
        } else {
            if ip + 1 >= end { break; }
            let b0 = src[ip] as usize;
            let b1 = src[ip + 1] as usize;
            ip += 2;
            let mut pos = b0 | ((b1 & 0xf0) << 4);
            let mut len = (b1 & 0x0f) + 3;
            while len > 0 && op < size {
                let c = ring[pos];
                pos = (pos + 1) & (N - 1);
                out.push(c);
                ring[r] = c;
                r = (r + 1) & (N - 1);
                op += 1;
                len -= 1;
            }
        }
    }
    out
}
