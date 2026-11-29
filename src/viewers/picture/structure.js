// IFF chunks tab: chunk list ⇄ parsed fields ⇄ hex of the decompressed FORM, cross-linked.
import { loadPicture, indexedCanvas } from './decode.js';
import { pictureSections, pending, CHUNK_INFO, CHUNK_COLOR } from './inspect.js';

const be16 = (b, o) => (b[o] << 8) | b[o + 1];
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const HEX_COLOR = { BMHD: '#ff6b2c', CMAP: '#a78bfa', DPPS: '#5d636c', CRNG: '#f2c94c', TINY: '#4fd18b', BODY: '#45c6e8', CAMG: '#ff5a5f' };

export async function renderStructure(container, asset, ctx) {
  const { h, createHexView, hex, formatBytes, table } = ctx.ui;
  const [pic, gd] = await Promise.all([loadPicture(asset, ctx), ctx.gamedata()]);
  if (ctx.disposed) return undefined;
  const b = pic.bytes;
  const chunks = [{ id: 'FORM', offset: 0, size: be32(b, 4), form: true }, ...pic.chunks];

  const list = h('div.iff-list', { role: 'listbox', tabindex: '0', 'aria-label': 'IFF chunks' });
  const detail = h('div.iff-detail');
  const hexHost = h('div.iff-hex');
  const root = h('div.iff', h('div.iff-left', h('div.iff-left-head', h('span.side-title', `FORM ${pic.format}`), h('span.dim.mono', `${chunks.length - 1} chunks · ${formatBytes(b.length)}`)), list), h('div.iff-right', detail, hexHost));
  container.append(root);

  let cur = -1, syncing = false, rows = null;
  const hv = createHexView(hexHost, {
    bytes: b, title: 'Decompressed FORM',
    highlights: pic.chunks.map((c) => ({ start: c.offset, end: c.offset + 8 + c.size, color: HEX_COLOR[c.id] || '#858b95' })),
    onSelect: ({ cursor }) => syncFromCursor(cursor),
  });

  rows = chunks.map((c, i) => {
    const el = h('button.iff-row', { type: 'button', role: 'option', class: c.form ? 'form' : '', style: `--c:${CHUNK_COLOR[c.id] || 'var(--fg-2)'}`, on: { click: () => select(i, true) } },
      h('span.iff-row-id', c.id),
      h('span.iff-row-sub', c.form ? `type ${pic.format === 'PBM' ? 'PBM ' : 'ILBM'}` : summary(c)),
      h('span.iff-row-off.mono', `0x${hex(c.offset, 5)}`),
      h('span.iff-row-size.mono', c.size.toLocaleString('en-US')));
    list.append(el);
    return el;
  });

  function summary(c) {
    const d = c.offset + 8;
    if (c.id === 'BMHD') return `${be16(b, d)}×${be16(b, d + 2)}, ${b[d + 8]} planes, ${b[d + 10] ? 'ByteRun1' : 'raw'}`;
    if (c.id === 'CMAP') return `${c.size / 3} colours`;
    if (c.id === 'CRNG') { const f = be16(b, d + 4); return `${b[d + 6]}–${b[d + 7]}${f & 1 ? ' active' : ''}`; }
    if (c.id === 'TINY') return `${be16(b, d)}×${be16(b, d + 2)} thumbnail`;
    if (c.id === 'BODY') return `${pic.width * pic.height} px → ${c.size.toLocaleString('en-US')} B`;
    if (c.id === 'CAMG') return `0x${hex(be32(b, d), 8)}`;
    return CHUNK_INFO[c.id] || '';
  }

  function fieldTable(fields) {
    return table({
      columns: [{ key: 'o', label: 'Off', mono: true, format: (v) => `+${v}` }, { key: 'n', label: 'Field' }, { key: 't', label: 'Type', mono: true }, { key: 'v', label: 'Value', mono: true }, { key: 'm', label: '' }],
      rows: fields, onRowClick: (r) => hv.select(r.abs, r.abs + r.len - 1),
    });
  }

  function renderDetail(c) {
    const d = c.offset + 8;
    const head = h('div.iff-detail-head', h('span.iff-chip', { style: `--c:${CHUNK_COLOR[c.id] || 'var(--fg-2)'}` }, c.id), h('span', c.form ? 'IFF container' : CHUNK_INFO[c.id] || 'Unknown chunk'), h('div.spacer'),
      h('span.dim.mono', `0x${hex(c.offset, 5)} · header 8 + data ${c.size.toLocaleString('en-US')}${c.size & 1 ? ' + pad 1' : ''}`),
      h('a.btn.btn-ghost.btn-sm', { href: ctx.routes.asset(asset, { in: ctx.params.in, q: ctx.params.q, tab: 'raw', offset: c.offset, length: c.form ? 12 : c.size + 8 }), attrs: { 'data-tip': 'Show these bytes in the Raw tab (decompressed)' } }, 'Raw'));
    let body = null;
    const F = (o, n, t, len, v, m = '') => ({ o, n, t, len, v, m, abs: d + o });
    if (c.form) {
      body = h('p.iff-note', `EA IFF-85 FORM of type `, h('b.mono', pic.format === 'PBM' ? 'PBM ' : 'ILBM'), ` — ${pic.format === 'PBM' ? 'chunky 8-bit pixels as written by DeluxePaint IIe / Brilliance on the PC' : 'interleaved bitplanes (the Amiga layout), plane 0 = LSB'}. Declared size ${c.size.toLocaleString('en-US')} + 8 = ${(c.size + 8).toLocaleString('en-US')} bytes; the decompressed file is ${b.length.toLocaleString('en-US')} bytes. Whole file is LZSS-compressed on the disc (${formatBytes(asset.size)}).`);
    } else if (c.id === 'BMHD') {
      const bm = pic.bmhd;
      body = fieldTable([
        F(0, 'width', 'u16be', 2, bm.width), F(2, 'height', 'u16be', 2, bm.height), F(4, 'x', 'i16be', 2, bm.x), F(6, 'y', 'i16be', 2, bm.y),
        F(8, 'planes', 'u8', 1, bm.planes, `${1 << bm.planes} colours`), F(9, 'masking', 'u8', 1, bm.masking, ['none', 'mask plane', 'transparent colour', 'lasso'][bm.masking] || ''),
        F(10, 'compression', 'u8', 1, bm.compression, bm.compression === 1 ? 'ByteRun1' : bm.compression === 0 ? 'none' : '?'), F(11, 'pad', 'u8', 1, bm.pad),
        F(12, 'transparentColor', 'u16be', 2, bm.transparentColor, 'ignored by the game'), F(14, 'xAspect', 'u8', 1, bm.xAspect), F(15, 'yAspect', 'u8', 1, bm.yAspect),
        F(16, 'pageWidth', 'u16be', 2, bm.pageWidth), F(18, 'pageHeight', 'u16be', 2, bm.pageHeight),
      ]);
    } else if (c.id === 'CMAP') {
      const cv = h('canvas.iff-cmap');
      const cell = 12, dpr = devicePixelRatio || 1;
      cv.width = 32 * cell * dpr; cv.height = 8 * cell * dpr; cv.style.width = `${32 * cell}px`; cv.style.height = `${8 * cell}px`;
      const g = cv.getContext('2d'); g.scale(dpr, dpr);
      for (let i = 0; i < 256; i++) { g.fillStyle = `rgb(${b[d + i * 3]},${b[d + i * 3 + 1]},${b[d + i * 3 + 2]})`; g.fillRect((i % 32) * cell + 0.5, Math.floor(i / 32) * cell + 0.5, cell - 1, cell - 1); }
      cv.addEventListener('click', (e) => { const r = cv.getBoundingClientRect(); const i = Math.floor((e.clientY - r.top) / cell) * 32 + Math.floor((e.clientX - r.left) / cell); if (i >= 0 && i < 256) hv.select(d + i * 3, d + i * 3 + 2); });
      body = h('div', cv, h('p.iff-note', `${c.size / 3} RGB888 entries. DPaint stores 8-bit values; the game divides by 4 for the 6-bit VGA DAC. Click a swatch to find its 3 bytes.`));
    } else if (c.id === 'CRNG') {
      const all = pic.chunks.filter((x) => x.id === 'CRNG');
      body = h('div', table({
        columns: [{ key: 'k', label: '#', mono: true }, { key: 'off', label: 'Offset', mono: true }, { key: 'rate', label: 'Rate', mono: true }, { key: 'flags', label: 'Flags', mono: true }, { key: 'range', label: 'Range', mono: true }, { key: 'note', label: '' }],
        rows: all.map((x, k) => { const e = x.offset + 8; const f = be16(b, e + 4); return { k, abs: x.offset, off: `0x${hex(x.offset, 5)}`, rate: be16(b, e + 2), flags: `0x${hex(f, 4)}`, range: `${b[e + 6]}–${b[e + 7]}`, note: f & 1 ? 'active' : b[e + 6] === b[e + 7] ? 'empty' : 'DPaint default, inactive' }; }),
        onRowClick: (r) => hv.select(r.abs, r.abs + 15), maxHeight: 220,
      }), h('p.iff-note', 'DeluxePaint colour-cycling ranges (rate 16384 = 60 steps/s). Every range in all 113 files has rate 0 and is inactive: no picture cycles its palette.'));
    } else if (c.id === 'TINY' && pic.thumbnail) {
      const t = pic.thumbnail;
      const cv = indexedCanvas(t.pixels, t.width, t.height, pic.palette);
      cv.className = 'iff-tiny pixelated';
      body = h('div.iff-tiny-row', cv, h('div', fieldTable([F(0, 'width', 'u16be', 2, t.width), F(2, 'height', 'u16be', 2, t.height)]),
        h('p.iff-note', `Body follows at +4 in the same format and compression as BODY (${(c.size - 4).toLocaleString('en-US')} bytes for ${t.width * t.height} pixels). The grid strips use it.`)));
    } else if (c.id === 'BODY') {
      const raw = pic.format === 'PBM' ? (pic.width + (pic.width & 1)) * pic.height : (((pic.width + 15) >> 4) << 1) * pic.bmhd.planes * pic.height;
      body = h('div', h('dl.kv',
        h('div.kv-row', h('dt', 'Layout'), h('dd', pic.format === 'PBM' ? 'one byte per pixel, rows padded to even width' : `per row: ${pic.bmhd.planes} planes × ${((pic.width + 15) >> 4) << 1} bytes, MSB = leftmost pixel`)),
        h('div.kv-row', h('dt', 'Unpacked'), h('dd.mono', `${raw.toLocaleString('en-US')} B`)),
        h('div.kv-row', h('dt', 'Stored'), h('dd.mono', `${c.size.toLocaleString('en-US')} B ${pic.bmhd.compression ? `(ByteRun1, ${((c.size / raw) * 100).toFixed(1)}%)` : '(uncompressed)'}`))),
      h('p.iff-note', 'ByteRun1: control byte n < 128 → copy n+1 literals; n > 128 → repeat next byte 257−n times; 128 = no-op.'));
    } else if (c.id === 'DPPS') {
      body = h('p.iff-note', `DeluxePaint perspective settings (${c.size} bytes). Written by DPaint, not parsed by the game or by this viewer.`);
    } else if (c.id === 'CAMG') {
      body = h('p.iff-note', `Amiga viewport mode 0x${hex(be32(b, d), 8)} — meaningless on the PC.`);
    }
    detail.replaceChildren(head, body);
  }

  function select(i, fromUser = false) {
    if (i < 0 || i >= chunks.length) return;
    cur = i;
    rows.forEach((r, k) => r.setAttribute('aria-selected', String(k === i)));
    rows[i].scrollIntoView({ block: 'nearest' });
    const c = chunks[i];
    renderDetail(c);
    if (fromUser || pending.chunk != null) hv.select(c.offset, c.form ? 11 : c.offset + 7);
  }
  function syncFromCursor(o) {
    if (syncing || !rows) return;
    let i = 0;
    for (let k = 1; k < chunks.length; k++) if (o >= chunks[k].offset && o < chunks[k].offset + 8 + chunks[k].size + (chunks[k].size & 1)) i = k;
    if (i !== cur) { syncing = true; cur = i; rows.forEach((r, k) => r.setAttribute('aria-selected', String(k === i))); renderDetail(chunks[i]); syncing = false; }
  }
  list.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (d) { e.preventDefault(); e.stopPropagation(); select(cur + d, true); rows[cur].focus(); }
  });
  ctx.keys({
    j: { fn: () => select(cur + 1, true), desc: 'IFF: next chunk' },
    k: { fn: () => select(cur - 1, true), desc: 'IFF: previous chunk' },
  });

  ctx.setInspector(pictureSections(asset, pic, gd, ctx, { onChunk: (i) => select(i + 1, true) }));

  const want = pending.assetId === asset.id && pending.chunk != null ? pending.chunk + 1 : 1;
  select(want, true);
  pending.assetId = null; pending.chunk = null;
  return () => hv.dispose();
}
