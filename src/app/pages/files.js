// All Files: the disc as a real directory tree (ARIA tree) + the files of the selected folder.
import { h, formatBytes, disposer } from '../../ui/dom.js';
import { icon } from '../../ui/icons.js';
import { createSplit } from '../../ui/controls.js';
import { routes } from '../router.js';
import { assetBrowser } from './browse.js';
import { EXTRA_DIRS } from '../categories.js';

function buildTree(disc) {
  const root = { path: '', name: disc.volume.id || 'CD', children: [], files: 0, bytes: 0 };
  const map = new Map([['', root]]);
  for (const d of [...disc.dirs].sort()) {
    const i = d.lastIndexOf('/');
    const node = { path: d, name: i >= 0 ? d.slice(i + 1) : d, children: [], files: 0, bytes: 0 };
    map.set(d, node);
    (map.get(i >= 0 ? d.slice(0, i) : '') || root).children.push(node);
  }
  for (const a of disc.assets) {
    if (a.source !== 'iso') continue;
    let p = a.dir;
    const n = map.get(p);
    if (n) n.files++;
    while (true) { const m = map.get(p); if (m) m.bytes += a.size; if (!p) break; const i = p.lastIndexOf('/'); p = i >= 0 ? p.slice(0, i) : ''; }
  }
  return { root, map };
}

export function renderFiles(page, app, route) {
  const { disc, settings } = app;
  const dispose = disposer();
  const { root, map } = buildTree(disc);
  const dir = map.has(route.dir) ? route.dir : '';
  const expanded = new Set(settings.get('tree.expanded', []));
  let p = dir; while (p) { expanded.add(p); const i = p.lastIndexOf('/'); p = i >= 0 ? p.slice(0, i) : ''; }

  const crumbs = [{ label: 'Overview', href: '#/' }, { label: 'All Files', href: routes.files('') }];
  if (dir) { let acc = ''; for (const part of dir.split('/')) { acc = acc ? `${acc}/${part}` : part; crumbs.push({ label: part, href: routes.files(acc) }); } }
  app.setCrumbs(crumbs);
  page.classList.add('files');

  const split = createSplit(page, { side: 'start', size: 260, min: 180, max: 420, storageKey: 'tree', autoCollapseBelow: 620 });
  const tree = h('ul.tree', { role: 'tree', 'aria-label': 'Disc directory tree' });
  split.side.append(h('div.tree-pane', h('div.tree-head', icon(disc.kind === 'cd' ? 'disc' : 'folder', 14), h('span', `${disc.volume.id} · ${disc.kind === 'cd' ? 'ISO 9660' : 'folder'}`)), tree));

  function nodeEl(n, level) {
    const has = n.children.length > 0;
    const open = n.path === '' || expanded.has(n.path);
    const li = h('li', { role: 'treeitem', 'aria-level': String(level), 'aria-expanded': has ? String(open) : null, 'aria-selected': String(n.path === dir), dataset: { path: n.path }, tabindex: n.path === dir ? '0' : '-1' },
      h('div.tree-row', { style: `--lvl:${level - 1}` },
        has ? h('button.tree-twisty', { type: 'button', tabindex: '-1', 'aria-hidden': 'true', on: { click: (e) => { e.stopPropagation(); toggle(n.path); } } }, icon(open ? 'chevronDown' : 'chevronRight', 12)) : h('span.tree-twisty'),
        icon(open && has ? 'folderOpen' : 'folder', 14),
        h('span.tree-name', n.path === '' ? '/' : n.name),
        EXTRA_DIRS.has(n.path.split('/')[0]) && n.path ? h('span.tree-tag', 'CD') : null,
        h('span.tree-meta.mono', n.files ? String(n.files) : '')),
      has && open ? h('ul', { role: 'group' }, n.children.map((c) => nodeEl(c, level + 1))) : null);
    return li;
  }
  function renderTree() { tree.replaceChildren(nodeEl(root, 1)); }
  function toggle(path) { if (expanded.has(path)) expanded.delete(path); else expanded.add(path); settings.set('tree.expanded', [...expanded]); const f = document.activeElement?.closest?.('[role=treeitem]')?.dataset.path; renderTree(); if (f != null) tree.querySelector(`[data-path="${CSS.escape(f)}"]`)?.focus(); }
  renderTree();
  tree.addEventListener('click', (e) => { const li = e.target.closest('[role=treeitem]'); if (li) app.router.navigate(routes.files(li.dataset.path)); });
  tree.addEventListener('keydown', (e) => {
    const items = [...tree.querySelectorAll('[role=treeitem]')];
    const cur = document.activeElement.closest('[role=treeitem]');
    const i = items.indexOf(cur);
    const path = cur?.dataset.path;
    if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(items.length - 1, i + 1)]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[Math.max(0, i - 1)]?.focus(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (cur.getAttribute('aria-expanded') === 'false') toggle(path); else items[i + 1]?.focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (cur.getAttribute('aria-expanded') === 'true' && path) toggle(path); else { const parent = cur.parentElement.closest('[role=treeitem]'); parent?.focus(); } }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); app.router.navigate(routes.files(path)); }
  });
  for (const li of tree.querySelectorAll('[role=treeitem]')) li.addEventListener('focus', (e) => { e.stopPropagation(); });

  const node = map.get(dir);
  const files = disc.assets.filter((a) => a.source === 'iso' && a.dir === dir).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const sub = node.children;
  const lead = h('div.files-lead',
    h('h1.files-title', icon('folderOpen', 18), h('span', dir ? `${dir}/` : `${disc.volume.id} (root)`)),
    h('span.dim', `${files.length} files${sub.length ? ` · ${sub.length} folders` : ''} · ${formatBytes(node.bytes)}`));
  const subs = sub.length ? h('div.subdirs', sub.map((s) => h('a.subdir', { href: routes.files(s.path) }, icon('folder', 14), h('span', s.name), h('span.dim.mono', `${s.files}`)))) : null;
  split.main.append(h('div.files-head', lead, subs));
  if (files.length) {
    const host = h('div.browse-host');
    split.main.append(host);
    const b = assetBrowser(host, app, { items: files, contextParam: 'tree', persistKey: 'tree', sortable: false, q: route.params.q || '', onFilter: (q) => app.router.setParams({ q }), focusId: route.params.focus, ariaLabel: `Files in ${dir || 'root'}` });
    dispose.add(b.dispose);
  }
  return dispose;
}
