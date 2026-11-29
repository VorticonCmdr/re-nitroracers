// Metadata / inspector table.
import { h, copyText } from './dom.js';
import { icon } from './icons.js';
import { toast } from './controls.js';

/**
 * renderInspector(container, sections) — replaces the container's content.
 * sections: Array<{ title?, rows: Array<Row>, collapsed?: boolean } | Node>
 * Row: { label, value: string|number|Node, mono?: boolean, copy?: boolean|string, href?: string,
 *        hint?: string (tooltip), tone?: 'accent'|'muted'|'good'|'warn' }
 * Rows with value == null are skipped. A plain Node in `sections` is appended as-is (custom block).
 */
export function renderInspector(container, sections) {
  container.replaceChildren(...sections.filter(Boolean).map((s) => (s instanceof Node ? s : section(s))));
}

export function section({ title, rows = [], collapsed = false, body }) {
  const content = body || h('dl.kv', rows.filter((r) => r && r.value != null && r.value !== '').map(row));
  if (!title) return h('div.insp-section', content);
  const d = h('details.insp-section', { open: !collapsed }, h('summary.insp-title', icon('chevronDown', 12), h('span', title)), content);
  return d;
}

function row(r) {
  let v = r.value instanceof Node ? r.value : String(r.value);
  if (r.href) v = h('a.link', { href: r.href }, v);
  const copyVal = r.copy === true ? (typeof r.value === 'string' || typeof r.value === 'number' ? String(r.value) : r.value.textContent) : r.copy;
  return h('div.kv-row', { attrs: { 'data-tip': r.hint || null } },
    h('dt', r.label),
    h('dd', { class: `${r.mono ? 'mono' : ''} ${r.tone ? `tone-${r.tone}` : ''}` }, v,
      copyVal ? h('button.kv-copy', { type: 'button', 'aria-label': `Copy ${r.label}`, on: { click: async () => { if (await copyText(copyVal)) toast(`Copied ${r.label.toLowerCase()}`, { timeout: 1500 }); } } }, icon('copy', 12)) : null));
}

/** Simple data table: table({ columns: [{ key, label, align, mono, width, format(v,row) }], rows, onRowClick, maxHeight }) */
export function table({ columns, rows, onRowClick, maxHeight, dense = true } = {}) {
  return h('div.table-wrap', { style: maxHeight ? `max-height:${maxHeight}px` : '' },
    h('table.table', { class: dense ? 'table-dense' : '' },
      h('thead', h('tr', columns.map((c) => h('th', { style: { textAlign: c.align || 'left', width: c.width } }, c.label)))),
      h('tbody', rows.map((r, i) => h('tr', { class: onRowClick ? 'clickable' : '', on: onRowClick ? { click: () => onRowClick(r, i) } : undefined },
        columns.map((c) => { const v = c.format ? c.format(r[c.key], r) : r[c.key]; return h('td', { class: c.mono ? 'mono' : '', style: { textAlign: c.align || 'left' } }, v instanceof Node ? v : v == null ? '' : String(v)); }))))));
}
