// Minimal decoders for the Windows/DOS bitmaps on the CD: BMP (1/4/8/24/32-bit, RLE4/RLE8), ICO, PCX.
// All return { width, height, indices?: Uint8Array, palette?: Uint8Array(768), rgba?: Uint8ClampedArray, info }.
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const i32 = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);

/** Decode a DIB (BITMAPINFOHEADER + palette + pixels). `pixOff` absolute, or null = right after the palette. */
export function decodeDIB(b, base = 0, pixOff = null, { icon = false } = {}) {
  const hdr = i32(b, base);
  let w, hgt, bpp, comp = 0, clrUsed = 0;
  if (hdr === 12) { w = u16(b, base + 4); hgt = (u16(b, base + 6) << 16) >> 16; bpp = u16(b, base + 10); }
  else { w = i32(b, base + 4); hgt = i32(b, base + 8); bpp = u16(b, base + 14); comp = i32(b, base + 16); clrUsed = i32(b, base + 32); }
  if (icon) hgt = hgt / 2;
  const topDown = hgt < 0; hgt = Math.abs(hgt);
  const palEntry = hdr === 12 ? 3 : 4;
  const nColors = bpp <= 8 ? (clrUsed || 1 << bpp) : 0;
  const palette = new Uint8Array(768);
  const palOff = base + hdr;
  for (let i = 0; i < nColors && i < 256; i++) { palette[i * 3] = b[palOff + i * palEntry + 2]; palette[i * 3 + 1] = b[palOff + i * palEntry + 1]; palette[i * 3 + 2] = b[palOff + i * palEntry]; }
  let p = pixOff ?? palOff + nColors * palEntry;
  const stride = Math.ceil((w * bpp) / 32) * 4;
  const rowOf = (y) => (topDown ? y : hgt - 1 - y);
  const info = { format: icon ? 'ICO/DIB' : 'BMP', bpp, compression: ['none', 'RLE8', 'RLE4', 'bitfields'][comp] || comp, colors: nColors, headerSize: hdr };
  if (bpp <= 8) {
    const idx = new Uint8Array(w * hgt);
    if (comp === 1 || comp === 2) {
      let x = 0, y = 0;
      const put = (v) => { if (x < w && y < hgt) idx[rowOf(y) * w + x] = v; x++; };
      while (p < b.length && y < hgt) {
        const n = b[p++], c = b[p++];
        if (n) { for (let k = 0; k < n; k++) put(comp === 1 ? c : k & 1 ? c & 15 : c >> 4); }
        else if (c === 0) { x = 0; y++; }
        else if (c === 1) break;
        else if (c === 2) { x += b[p++]; y += b[p++]; }
        else {
          for (let k = 0; k < c; k++) put(comp === 1 ? b[p + k] : (k & 1 ? b[p + (k >> 1)] & 15 : b[p + (k >> 1)] >> 4));
          const used = comp === 1 ? c : Math.ceil(c / 2);
          p += used + (used & 1);
        }
      }
    } else {
      for (let y = 0; y < hgt; y++) {
        const row = p + y * stride, out = rowOf(y) * w;
        for (let x = 0; x < w; x++) {
          const bit = x * bpp;
          idx[out + x] = bpp === 8 ? b[row + x] : (b[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        }
      }
    }
    let transparent = null;
    if (icon) {
      // AND mask follows the XOR bitmap; masked pixels -> RGBA output with alpha.
      const maskOff = p + stride * hgt, ms = Math.ceil(w / 32) * 4;
      const rgba = new Uint8ClampedArray(w * hgt * 4);
      for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
        const i = rowOf(y) * w + x, c = idx[i];
        const m = (b[maskOff + y * ms + (x >> 3)] >> (7 - (x & 7))) & 1;
        rgba.set([palette[c * 3], palette[c * 3 + 1], palette[c * 3 + 2], m ? 0 : 255], i * 4);
      }
      return { width: w, height: hgt, rgba, indices: idx, palette, info, transparentIndex: transparent };
    }
    return { width: w, height: hgt, indices: idx, palette, info };
  }
  const rgba = new Uint8ClampedArray(w * hgt * 4);
  const bytesPP = bpp / 8;
  for (let y = 0; y < hgt; y++) {
    const row = p + y * stride, out = rowOf(y) * w;
    for (let x = 0; x < w; x++) {
      const s = row + x * bytesPP, o = (out + x) * 4;
      if (bpp === 16) { const v = u16(b, s); rgba[o] = ((v >> 10) & 31) * 8.226; rgba[o + 1] = ((v >> 5) & 31) * 8.226; rgba[o + 2] = (v & 31) * 8.226; rgba[o + 3] = 255; }
      else { rgba[o] = b[s + 2]; rgba[o + 1] = b[s + 1]; rgba[o + 2] = b[s]; rgba[o + 3] = bpp === 32 && icon ? b[s + 3] : 255; }
    }
  }
  return { width: w, height: hgt, rgba, info };
}

export function decodeBMP(b) {
  if (b[0] !== 0x42 || b[1] !== 0x4d) throw new Error('Not a BMP (missing "BM")');
  return decodeDIB(b, 14, i32(b, 10));
}

/** ICO: decodes every entry; returns the largest (most colours on ties), plus `entries`. */
export function decodeICO(b) {
  if (u16(b, 0) !== 0 || u16(b, 2) !== 1) throw new Error('Not an ICO file');
  const n = u16(b, 4), entries = [];
  for (let i = 0; i < n; i++) {
    const e = 6 + i * 16;
    const size = i32(b, e + 8), off = i32(b, e + 12);
    const isPng = b[off] === 0x89 && b[off + 1] === 0x50;
    let img = null;
    try { if (!isPng) img = decodeDIB(b, off, null, { icon: true }); } catch (err) { console.warn(err); }
    entries.push({ width: b[e] || 256, height: b[e + 1] || 256, colors: b[e + 2], size, offset: off, png: isPng, img });
  }
  const best = entries.filter((x) => x.img).sort((a, c) => c.width * c.height - a.width * a.height || (c.img.info.bpp - a.img.info.bpp))[0];
  if (!best) throw new Error('No decodable icon image (PNG-compressed entries are not supported)');
  return { ...best.img, info: { ...best.img.info, format: 'ICO', entries: entries.map((x) => `${x.width}×${x.height}${x.img ? ` ${x.img.info.bpp}-bit` : x.png ? ' PNG' : ''}`).join(', ') }, entries };
}

/** ZSoft PCX: 1/2/4/8 bpp × planes, RLE; 256-colour palette at EOF (0x0C marker) or EGA header palette. */
export function decodePCX(b) {
  if (b[0] !== 0x0a) throw new Error('Not a PCX file');
  const version = b[1], enc = b[2], bpp = b[3];
  const xmin = u16(b, 4), ymin = u16(b, 6), xmax = u16(b, 8), ymax = u16(b, 10);
  const w = xmax - xmin + 1, hgt = ymax - ymin + 1;
  const planes = b[65], bpl = u16(b, 66);
  const scan = planes * bpl;
  const raw = new Uint8Array(scan * hgt);
  let p = 128, o = 0;
  while (o < raw.length && p < b.length) {
    const c = b[p++];
    if (enc === 1 && (c & 0xc0) === 0xc0) { const n = c & 0x3f, v = b[p++]; for (let k = 0; k < n && o < raw.length; k++) raw[o++] = v; }
    else raw[o++] = c;
  }
  const info = { format: 'PCX', version, bpp, planes, bytesPerLine: bpl, encoding: enc ? 'RLE' : 'none' };
  if (bpp === 8 && planes === 3) {
    const rgba = new Uint8ClampedArray(w * hgt * 4);
    for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) { const r = y * scan; rgba.set([raw[r + x], raw[r + bpl + x], raw[r + 2 * bpl + x], 255], (y * w + x) * 4); }
    return { width: w, height: hgt, rgba, info };
  }
  const idx = new Uint8Array(w * hgt);
  for (let y = 0; y < hgt; y++) {
    const r = y * scan;
    for (let x = 0; x < w; x++) {
      let v = 0;
      if (planes === 1) { const bit = x * bpp; v = bpp === 8 ? raw[r + x] : (raw[r + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1); }
      else for (let pl = 0; pl < planes; pl++) v |= ((raw[r + pl * bpl + (x >> 3)] >> (7 - (x & 7))) & 1) << pl;
      idx[y * w + x] = v;
    }
  }
  const palette = new Uint8Array(768);
  if (bpp === 8 && planes === 1 && b.length >= 769 && b[b.length - 769] === 0x0c) { palette.set(b.subarray(b.length - 768)); info.palette = '256 colours (VGA, at EOF)'; }
  else if (bpp * planes === 1) { palette.set([0, 0, 0, 255, 255, 255]); info.palette = 'monochrome'; }
  else { palette.set(b.subarray(16, 64)); info.palette = '16 colours (EGA header)'; }
  return { width: w, height: hgt, indices: idx, palette, info };
}

export function decodeBitmap(bytes, ext) {
  if (ext === 'PCX') return decodePCX(bytes);
  if (ext === 'ICO') return decodeICO(bytes);
  return decodeBMP(bytes);
}

/** Pixel counts per palette index. */
export function histogram(indices) { const h = new Uint32Array(256); for (let i = 0; i < indices.length; i++) h[indices[i]]++; return h; }
