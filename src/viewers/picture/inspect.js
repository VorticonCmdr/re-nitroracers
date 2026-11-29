// Inspector sections shared by the Picture and IFF-chunks tabs.
import { kindOf, trackNo, titleOf, usageOf, PICTURES, pad2 } from './meta.js';

/** Cross-tab request: "show chunk i of asset X" (set by the Picture tab, consumed by the IFF tab). */
export const pending = { assetId: null, chunk: null };

export const CHUNK_INFO = {
  BMHD: 'Bitmap header: size, planes, compression, masking',
  CMAP: 'Colour map: 256 × RGB888',
  DPPS: 'DeluxePaint perspective settings (not used)',
  CRNG: 'DPaint colour-cycling range',
  TINY: 'Embedded thumbnail (same format as BODY)',
  BODY: 'Pixel data',
  CAMG: 'Amiga display mode (irrelevant on PC)',
};
export const CHUNK_COLOR = {
  BMHD: 'var(--accent)', CMAP: 'var(--violet)', DPPS: 'var(--fg-3)', CRNG: 'var(--yellow)', TINY: 'var(--green)', BODY: 'var(--cyan)', CAMG: 'var(--red)',
};

/** Switch the current asset page to the IFF tab and reveal chunk `i`. */
export function openChunkTab(ctx, asset, i) {
  pending.assetId = asset.id; pending.chunk = i;
  const { in: inP, q } = ctx.params;
  ctx.navigate(ctx.routes.asset(asset, { in: inP, q, tab: 'picture-iff' }), { replace: true });
}

export function pictureSections(asset, pic, gd, ctx, { onChunk } = {}) {
  const { h, table, hex, formatBytes } = ctx.ui;
  const k = kindOf(asset), n = trackNo(asset);
  const b = pic.bmhd;
  const t = n && gd?.tracks?.[n - 1];
  const info = PICTURES[asset.base];
  const used = pic.used.reduce((a, c) => a + (c ? 1 : 0), 0);
  const desc = info?.desc || (k === 'preview' ? `Track-select / loading screen for track ${pad2(n)}: name in the title font, green wireframe of the layout, small 3D render of the track.`
    : k === 'track' ? 'Top-down race background. Its CMAP is the in-race palette.'
      : k === 'mask' ? 'Per-pixel occlusion / shadow map for car sprites. Only the index values matter; the stored palette is meaningless.' : null);

  const what = {
    title: 'What it is',
    rows: [
      { label: 'Title', value: titleOf(asset, gd) },
      desc ? { label: 'About', value: desc } : null,
      t ? { label: 'Track', value: `${pad2(n)} · ${t.name}${t.nameNote ? ` (${t.nameNote})` : ''}` } : null,
      t?.theme ? { label: 'Theme', value: t.theme, hint: t.themeEvidence || 'guess', tone: 'muted' } : null,
      t ? { label: 'Mode', value: `${t.mode === 'arcade' ? 'Arcade' : 'Management'} #${t.modeOrder} · ${t.laps} laps` } : null,
    ],
  };
  const usage = usageOf(asset, gd);
  const where = usage.length ? {
    title: 'Where the game uses it',
    body: h('ul.pic-usage', usage.map((u) => h('li', { class: u.tone ? `tone-${u.tone}` : '' }, h('span.pic-usage-label', u.label), u.detail ? h('span.pic-usage-detail', u.detail) : null))),
  } : null;

  const cr = pic.colorRanges || [];
  const activeCr = cr.filter((r) => r.active && r.rate);
  const iff = {
    title: 'IFF',
    rows: [
      { label: 'Form', value: pic.format === 'PBM' ? 'FORM PBM — chunky, 1 byte/pixel (DPaint PC)' : 'FORM ILBM — planar bitplanes (Amiga style)' },
      { label: 'Size', value: `${b.width} × ${b.height} · ${b.planes} planes`, mono: true },
      { label: 'Compression', value: b.compression === 1 ? 'ByteRun1 (RLE)' : b.compression === 0 ? 'none (raw)' : String(b.compression), tone: b.compression === 0 ? 'warn' : undefined },
      { label: 'Masking', value: ['none', 'mask plane', 'transparent colour', 'lasso'][b.masking] || String(b.masking), mono: false },
      { label: 'Transp. colour', value: String(b.transparentColor), mono: true, hint: 'Ignored by the game: pictures are always opaque' },
      { label: 'Aspect', value: `${b.xAspect}:${b.yAspect}`, mono: true },
      { label: 'Page', value: `${b.pageWidth} × ${b.pageHeight}`, mono: true },
      { label: 'Origin', value: b.x || b.y ? `${b.x}, ${b.y}` : null, mono: true },
      { label: 'Colours used', value: `${used} of 256`, mono: true },
      { label: 'Thumbnail', value: pic.thumbnail ? `TINY ${pic.thumbnail.width} × ${pic.thumbnail.height}` : 'none', mono: true },
      { label: 'Colour cycling', value: cr.length ? `${cr.length} CRNG · ${activeCr.length ? `${activeCr.length} active` : 'all inactive'}` : 'none', tone: activeCr.length ? 'accent' : 'muted', hint: 'DPaint default ranges with rate 0: no picture animates its palette' },
      { label: 'Decompressed', value: `${formatBytes(pic.uncompressedSize)} (LZSS on disc: ${formatBytes(asset.size)})` },
    ],
  };

  const rows = pic.chunks.map((c, i) => ({ ...c, i }));
  const chunkTable = table({
    columns: [
      { key: 'id', label: 'Chunk', format: (v, r) => h('span.pic-chunk-id', { style: `--c:${CHUNK_COLOR[v] || 'var(--fg-2)'}` }, v, r.count ? h('span.pic-chunk-n', ` × ${r.count}`) : null) },
      { key: 'offset', label: 'Offset', mono: true, align: 'right', format: (v) => `0x${hex(v, 5)}` },
      { key: 'size', label: 'Size', mono: true, align: 'right', format: (v) => v.toLocaleString('en-US') },
    ],
    rows: collapseCrng(rows),
    onRowClick: onChunk ? (r) => onChunk(r.i) : undefined,
    maxHeight: 300,
  });
  const chunks = { title: `Chunks (${pic.chunks.length})`, body: h('div.pic-chunks', chunkTable, onChunk ? h('p.side-hint', 'Click a chunk to inspect it in the IFF chunks tab.') : null) };
  return [what, where, iff, chunks].filter(Boolean);
}

/** Show 16 consecutive CRNG chunks as one row (click jumps to the first). */
function collapseCrng(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.id === 'CRNG') {
      let j = i; while (j + 1 < rows.length && rows[j + 1].id === 'CRNG') j++;
      if (j > i) { out.push({ ...r, count: j - i + 1, size: rows.slice(i, j + 1).reduce((a, x) => a + x.size + 8, -8) }); i = j; continue; }
    }
    out.push(r);
  }
  return out;
}
