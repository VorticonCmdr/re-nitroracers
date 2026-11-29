// Virtualised grid / list with element recycling, selection and keyboard navigation.
// Used for the browse views and available to plug-ins for contact sheets / filmstrips.
import { h, onResize, clamp } from './dom.js';

/**
 * createVirtualGrid(container, {
 *   count,                       number of items
 *   layout: 'grid' | 'list',     grid = wrapping cards, list = one row per item
 *   itemWidth = 160,             grid: minimum card width (cards stretch to fill the row)
 *   itemHeight = 160,            grid: card height, or fn(width) -> height (e.g. w => w * 0.75 + 40)
 *   rowHeight = 32,              list: row height
 *   gap = 12, padding = 16,
 *   renderItem(index, el),       (re)bind a recycled element to `index`; must fully set its content
 *   onActivate(index, event),    Enter / double-click / click when activateOnClick
 *   onSelect(index),             selection changed (click / arrows)
 *   activateOnClick = true,
 *   ariaLabel, role = 'listbox' | 'grid',
 *   header: Node                 optional sticky header inside the scroller (e.g. list column titles)
 * }) -> { el, scroller, setCount(n), setLayout(patch), refresh(), select(i, {scroll}), scrollToIndex(i),
 *         selected, columns, visibleRange(), forEachVisible(fn(index, el)), dispose() }
 */
export function createVirtualGrid(container, opts) {
  const o = { layout: 'grid', itemWidth: 160, itemHeight: 160, rowHeight: 32, gap: 12, padding: 16, activateOnClick: true, role: 'listbox', ...opts };
  const scroller = h('div.vgrid', { tabindex: '0', role: o.role, 'aria-label': o.ariaLabel || 'Items', 'aria-multiselectable': 'false' });
  const sizer = h('div.vgrid-sizer');
  if (o.header) scroller.append(o.header);
  scroller.append(sizer);
  container.append(scroller);
  const pool = new Map(); // index -> el
  const free = [];
  let W = 0, H = 0, cols = 1, cw = 0, ch = 0, selected = -1, raf = 0, headerH = 0;

  const py = () => (o.layout === 'list' ? 4 : o.padding);
  function measure() {
    headerH = o.header ? o.header.offsetHeight : 0;
    const inner = Math.max(0, W - o.padding * 2);
    if (o.layout === 'list') { cols = 1; cw = inner; ch = o.rowHeight; }
    else {
      cols = Math.max(1, Math.floor((inner + o.gap) / (o.itemWidth + o.gap)));
      cw = Math.floor((inner - o.gap * (cols - 1)) / cols);
      ch = Math.round(typeof o.itemHeight === 'function' ? o.itemHeight(cw) : o.itemHeight);
    }
    const rows = Math.ceil(o.count / cols);
    const gapY = o.layout === 'list' ? 0 : o.gap;
    sizer.style.height = `${py() * 2 + rows * ch + Math.max(0, rows - 1) * gapY}px`;
    scroller.dataset.layout = o.layout;
  }
  const pos = (i) => {
    const r = Math.floor(i / cols), c = i % cols, gapY = o.layout === 'list' ? 0 : o.gap;
    return { x: o.padding + c * (cw + o.gap), y: py() + r * (ch + gapY) };
  };
  function range() {
    const gapY = o.layout === 'list' ? 0 : o.gap;
    const top = scroller.scrollTop - headerH - py(), rowH = ch + gapY;
    const r0 = Math.max(0, Math.floor(top / rowH) - 1), r1 = Math.ceil((top + H) / rowH) + 1;
    return [r0 * cols, Math.min(o.count, r1 * cols)];
  }
  function render() {
    raf = 0;
    const [a, b] = range();
    for (const [i, el] of pool) if (i < a || i >= b) { pool.delete(i); el.style.display = 'none'; free.push(el); }
    for (let i = a; i < b; i++) {
      let el = pool.get(i);
      const fresh = !el;
      if (fresh) {
        el = free.pop() || h('div.vgrid-item', { role: o.role === 'grid' ? 'gridcell' : 'option' });
        if (!el.isConnected) sizer.append(el);
        el.style.display = '';
        pool.set(i, el);
      }
      const p = pos(i);
      el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      el.style.width = `${cw}px`; el.style.height = `${ch}px`;
      el.dataset.index = i;
      el.setAttribute('aria-selected', String(i === selected));
      el.id = `${scroller.id || 'vg'}-item-${i}`;
      if (fresh || el._boundIndex !== i || el._boundW !== cw) { el._boundIndex = i; el._boundW = cw; o.renderItem?.(i, el); }
    }
    if (selected >= 0) scroller.setAttribute('aria-activedescendant', `${scroller.id || 'vg'}-item-${selected}`);
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(render); };
  scroller.addEventListener('scroll', schedule, { passive: true });
  const offResize = onResize(scroller, (w, hh) => { W = w; H = hh; measure(); for (const el of pool.values()) el._boundW = -1; render(); });

  function select(i, { scroll = true, fire = true } = {}) {
    if (!o.count) return;
    i = clamp(i, 0, o.count - 1);
    const prev = selected;
    selected = i;
    pool.get(prev)?.setAttribute('aria-selected', 'false');
    pool.get(i)?.setAttribute('aria-selected', 'true');
    if (scroll) scrollToIndex(i);
    if (fire && prev !== i) o.onSelect?.(i);
    schedule();
  }
  function scrollToIndex(i, align = 'nearest') {
    const p = pos(i), y = p.y + headerH, top = y - o.padding / 2 - headerH, bottom = y + ch + o.padding / 2;
    if (align === 'center') scroller.scrollTop = y - H / 2 + ch / 2;
    else if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (bottom > scroller.scrollTop + H) scroller.scrollTop = bottom - H;
  }
  scroller.addEventListener('click', (e) => {
    const el = e.target.closest('.vgrid-item');
    if (!el || e.target.closest('[data-no-activate]')) return;
    const i = Number(el.dataset.index);
    select(i, { scroll: false });
    if (o.activateOnClick) o.onActivate?.(i, e);
  });
  scroller.addEventListener('dblclick', (e) => { const el = e.target.closest('.vgrid-item'); if (el && !o.activateOnClick) o.onActivate?.(Number(el.dataset.index), e); });
  scroller.addEventListener('keydown', (e) => {
    if (e.target !== scroller || e.metaKey || e.ctrlKey || e.altKey) return;
    const rowsPerPage = Math.max(1, Math.floor(H / (ch + o.gap)));
    const cur = selected < 0 ? -1 : selected;
    let n = null;
    switch (e.key) {
      case 'ArrowRight': n = o.layout === 'list' ? null : cur + 1; break;
      case 'ArrowLeft': n = o.layout === 'list' ? null : cur - 1; break;
      case 'ArrowDown': n = cur < 0 ? 0 : cur + cols; break;
      case 'ArrowUp': n = cur - cols; break;
      case 'PageDown': n = cur + cols * rowsPerPage; break;
      case 'PageUp': n = cur - cols * rowsPerPage; break;
      case 'Home': n = 0; break;
      case 'End': n = o.count - 1; break;
      case 'Enter': if (cur >= 0) { e.preventDefault(); o.onActivate?.(cur, e); } return;
      default: return;
    }
    if (n == null) return;
    e.preventDefault();
    select(n);
  });
  scroller.addEventListener('focus', () => { if (selected < 0 && o.count && scroller.matches(':focus-visible')) select(0, { scroll: false }); });

  measure();
  return {
    el: scroller, scroller,
    get selected() { return selected; },
    get columns() { return cols; },
    setCount(n) { o.count = n; if (selected >= n) selected = n - 1; for (const el of pool.values()) el._boundIndex = -1; measure(); render(); },
    setLayout(patch) { Object.assign(o, patch); for (const el of pool.values()) el._boundIndex = -1; measure(); render(); },
    refresh() { for (const el of pool.values()) el._boundIndex = -1; render(); },
    select, scrollToIndex,
    visibleRange: range,
    forEachVisible(fn) { for (const [i, el] of pool) fn(i, el); },
    dispose() { cancelAnimationFrame(raf); offResize(); scroller.remove(); },
  };
}
