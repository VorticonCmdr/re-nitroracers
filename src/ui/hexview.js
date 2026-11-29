// Virtualised hex view over any random-access byte source (or a Uint8Array).
// Reads lazily in 4 KiB pages, so it works on a 7 MB PDF or a 40 MB CD-audio track alike.
import { h, hex, clamp, onResize, copyText } from './dom.js';
import { button, toast } from './controls.js';

const ROW_H = 20;
const PAGE = 4096;

/**
 * createHexView(container, {
 *   source: { size, read(offset, length) -> Promise<Uint8Array> }  — or —  bytes: Uint8Array,
 *   bytesPerRow = 16, offsetBase = 0 (added to displayed offsets), title?, toolbarExtra?: Node,
 *   onSelect({ start, end, cursor }), highlights?: [{ start, end, color, label }]
 * }) -> { el, setSource(srcOrBytes), goto(offset), select(start, end), setHighlights(list), dispose() }
 */
export function createHexView(container, opts = {}) {
  const bpr = opts.bytesPerRow || 16;
  let src = null, size = 0, pages = new Map(), H = 0, raf = 0, gen = 0;
  let cursor = 0, anchor = 0, selEnd = 0, highlights = opts.highlights || [];

  const gotoInput = h('input.input.input-sm.mono', { type: 'text', placeholder: 'Go to offset (0x…)', 'aria-label': 'Go to offset', spellcheck: false, style: 'width:150px' });
  const sizeLabel = h('span.hex-size');
  const toolbar = h('div.hex-toolbar', opts.title ? h('span.hex-title', opts.title) : null, sizeLabel, h('div.spacer'), opts.toolbarExtra || null, gotoInput);
  const header = h('div.hex-row.hex-header', h('span.hex-off', 'Offset'), h('span.hex-bytes', Array.from({ length: bpr }, (_, i) => h('span.hb', hex(i)))), h('span.hex-ascii', 'ASCII'));
  const sizer = h('div.hex-sizer');
  const scroller = h('div.hex-scroll', { tabindex: '0', role: 'grid', 'aria-label': 'Hex dump' }, sizer);
  const status = h('div.hex-status');
  const el = h('div.hexview', toolbar, header, scroller, status);
  container.append(el);
  const rows = [];

  async function loadPage(p) {
    if (pages.has(p)) return pages.get(p);
    const g = gen;
    const off = p * PAGE, len = Math.min(PAGE, size - off);
    const pr = src.read(off, len).then((b) => { if (g === gen) pages.set(p, b); schedule(); return b; }, (e) => { pages.delete(p); console.error(e); });
    pages.set(p, pr);
    if (pages.size > 512) pages.delete(pages.keys().next().value);
    return pr;
  }
  const byteAt = (o) => { const pg = pages.get(Math.floor(o / PAGE)); return pg instanceof Uint8Array ? pg[o % PAGE] : undefined; };

  function setSource(s) {
    gen++; pages = new Map();
    src = s instanceof Uint8Array ? { size: s.length, read: async (o, l) => s.subarray(o, o + l) } : s;
    size = src?.size || 0;
    sizer.style.height = `${Math.ceil(size / bpr) * ROW_H + 8}px`;
    sizeLabel.textContent = `${size.toLocaleString('en-US')} bytes`;
    cursor = anchor = selEnd = 0;
    scroller.scrollTop = 0;
    schedule(); updateStatus();
    if (size) loadPage(0).then(updateStatus);
  }

  function render() {
    raf = 0;
    if (!src) return;
    const first = Math.floor(scroller.scrollTop / ROW_H), n = Math.ceil(H / ROW_H) + 2;
    const s0 = Math.min(anchor, selEnd), s1 = Math.max(anchor, selEnd);
    while (rows.length < n) {
      const r = h('div.hex-row', h('span.hex-off'), h('span.hex-bytes', Array.from({ length: bpr }, () => h('span.hb'))), h('span.hex-ascii', Array.from({ length: bpr }, () => h('span.ha'))));
      sizer.append(r); rows.push(r);
    }
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k], row = first + k, off = row * bpr;
      if (k >= n || off >= size) { r.style.display = 'none'; continue; }
      r.style.display = ''; r.style.transform = `translateY(${row * ROW_H}px)`;
      r.children[0].textContent = hex(off + (opts.offsetBase || 0), 8);
      const hb = r.children[1].children, ha = r.children[2].children;
      let missing = false;
      for (let i = 0; i < bpr; i++) {
        const o = off + i;
        const cls = o >= size ? 'hb out' : `hb${o >= s0 && o <= s1 ? ' sel' : ''}${o === cursor ? ' cur' : ''}`;
        const v = o < size ? byteAt(o) : undefined;
        if (o < size && v === undefined) missing = true;
        hb[i].textContent = o >= size ? '' : v === undefined ? '··' : hex(v);
        hb[i].className = v === 0 ? `${cls} zero` : cls;
        hb[i].dataset.o = o;
        ha[i].textContent = o >= size ? '' : v === undefined ? '·' : v >= 32 && v < 127 ? String.fromCharCode(v) : '.';
        ha[i].className = cls.replace('hb', 'ha') + (v !== undefined && (v < 32 || v >= 127) ? ' np' : '');
        ha[i].dataset.o = o;
        const hl = highlights.find((x) => o >= x.start && o < x.end);
        hb[i].style.boxShadow = hl ? `inset 0 -2px 0 ${hl.color || 'var(--cyan)'}` : '';
      }
      if (missing) loadPage(Math.floor(off / PAGE)), (off + bpr - 1) < size && loadPage(Math.floor((off + bpr - 1) / PAGE));
    }
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(render); };

  function updateStatus() {
    const s0 = Math.min(anchor, selEnd), s1 = Math.max(anchor, selEnd);
    const b = [0, 1, 2, 3].map((i) => byteAt(cursor + i));
    const ok = (n) => b.slice(0, n).every((x) => x !== undefined);
    const u16 = ok(2) ? b[0] | (b[1] << 8) : null, u32 = ok(4) ? (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0 : null;
    const items = [
      ['Offset', `0x${hex(cursor + (opts.offsetBase || 0), 8)} (${cursor + (opts.offsetBase || 0)})`],
      s1 > s0 ? ['Selection', `${s1 - s0 + 1} bytes`] : null,
      ok(1) ? ['u8', `${b[0]}`] : null, ok(1) ? ['i8', `${(b[0] << 24) >> 24}`] : null,
      u16 != null ? ['u16', `${u16}`] : null, u16 != null ? ['i16', `${(u16 << 16) >> 16}`] : null,
      u32 != null ? ['u32', `${u32}`] : null, u32 != null ? ['i32', `${u32 | 0}`] : null,
      u16 != null ? ['u16be', `${(b[0] << 8) | b[1]}`] : null,
    ].filter(Boolean);
    status.replaceChildren(...items.map(([k, v]) => h('span.hex-stat', h('span.k', k), h('span.v', v))),
      h('div.spacer'),
      button({ icon: 'copy', title: 'Copy selection as hex', size: 'sm', onClick: copySel }));
    opts.onSelect?.({ start: s0, end: s1, cursor });
  }

  async function copySel() {
    const s0 = Math.min(anchor, selEnd), s1 = Math.max(anchor, selEnd);
    if (s1 - s0 > 65535) return toast('Selection too large to copy (64 KiB max)', { kind: 'error' });
    const b = await src.read(s0, s1 - s0 + 1);
    if (await copyText(Array.from(b, (x) => hex(x)).join(' '))) toast(`Copied ${b.length} bytes`, { timeout: 1500 });
  }

  function setCursor(o, extend = false) {
    cursor = clamp(o, 0, Math.max(0, size - 1));
    if (!extend) anchor = cursor;
    selEnd = cursor;
    const top = Math.floor(cursor / bpr) * ROW_H;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + ROW_H > scroller.scrollTop + H) scroller.scrollTop = top + ROW_H - H;
    // ensure the 4 bytes after the cursor are loaded for the status interpretation
    Promise.all([loadPage(Math.floor(cursor / PAGE)), cursor + 3 < size ? loadPage(Math.floor((cursor + 3) / PAGE)) : null]).then(updateStatus);
    schedule(); updateStatus();
  }

  let dragging = false;
  scroller.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('[data-o]');
    if (!t || e.button !== 0) return;
    scroller.focus({ preventScroll: true });
    setCursor(Number(t.dataset.o), e.shiftKey);
    dragging = true;
  });
  scroller.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const t = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-o]');
    if (t) { selEnd = cursor = Number(t.dataset.o); schedule(); }
  });
  const onUp = () => { if (dragging) { dragging = false; updateStatus(); } };
  window.addEventListener('pointerup', onUp);
  scroller.addEventListener('keydown', (e) => {
    const map = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: bpr, ArrowUp: -bpr, PageDown: bpr * Math.floor(H / ROW_H), PageUp: -bpr * Math.floor(H / ROW_H) };
    if (e.key in map) { e.preventDefault(); setCursor(cursor + map[e.key], e.shiftKey); }
    else if (e.key === 'Home') { e.preventDefault(); setCursor(e.metaKey || e.ctrlKey ? 0 : cursor - (cursor % bpr), e.shiftKey); }
    else if (e.key === 'End') { e.preventDefault(); setCursor(e.metaKey || e.ctrlKey ? size - 1 : cursor - (cursor % bpr) + bpr - 1, e.shiftKey); }
    else if ((e.key === 'g' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); gotoInput.focus(); gotoInput.select(); }
    else if (e.key === 'c' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); copySel(); }
  });
  gotoInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const v = gotoInput.value.trim();
      const n = /^(0x|\$)/i.test(v) ? parseInt(v.replace(/^(0x|\$)/i, ''), 16) : /[a-f]/i.test(v) ? parseInt(v, 16) : parseInt(v, 10);
      if (Number.isFinite(n)) { api.goto(n - (opts.offsetBase || 0)); scroller.focus({ preventScroll: true }); } else toast('Not a valid offset', { kind: 'error' });
    } else if (e.key === 'Escape') scroller.focus();
    e.stopPropagation();
  });
  scroller.addEventListener('scroll', schedule, { passive: true });
  const offResize = onResize(scroller, (w, hh) => { H = hh; schedule(); });

  const api = {
    el,
    setSource,
    goto(o) { setCursor(o); const top = Math.floor(cursor / bpr) * ROW_H; scroller.scrollTop = Math.max(0, top - H / 3); },
    select(s, e) { anchor = clamp(s, 0, size - 1); cursor = selEnd = clamp(e, 0, size - 1); api.goto(s); anchor = s; selEnd = e; schedule(); updateStatus(); },
    setHighlights(list) { highlights = list || []; schedule(); },
    focus() { scroller.focus(); },
    dispose() { cancelAnimationFrame(raf); offResize(); window.removeEventListener('pointerup', onUp); el.remove(); gen++; },
  };
  setSource(opts.source || opts.bytes || new Uint8Array(0));
  return api;
}
