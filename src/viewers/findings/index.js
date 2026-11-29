// Findings viewer: renders the project's docs/**/*.md (reverse-engineering notes) with a table of contents.
// Relative links to other docs stay in-app; inline code that names a file on the CD links to that asset.
import { defineViewer } from '../registry.js';
import { renderMarkdown } from './markdown.js';

function resolve(base, rel) {
  const parts = base.split('/'); parts.pop();
  for (const p of rel.split('/')) { if (p === '..') parts.pop(); else if (p !== '.' && p) parts.push(p); }
  return parts.join('/');
}

export default defineViewer({
  id: 'findings',
  title: 'Document',
  match: (a) => (a.source === 'doc' ? 100 : 0),
  render(container, asset, ctx) {
    const { h } = ctx.ui;
    const docPath = asset.path.replace(/^@docs\//, '');
    const byName = new Map();
    for (const a of ctx.data.assets) if (a.source === 'iso') { const k = a.name.toUpperCase(); byName.set(k, byName.has(k) ? null : a); }
    const { html, toc } = renderMarkdown(asset.doc.text, {
      link(href) {
        if (/^(https?:|mailto:)/.test(href)) return { href, external: true };
        if (href.startsWith('#')) return { href };
        const [path, anchor] = href.split('#');
        const target = resolve(`docs/${docPath}`, path);
        if (target.startsWith('docs/') && target.endsWith('.md')) {
          const id = `@docs/${target.slice(5)}`;
          if (ctx.data.get(id)) return { href: ctx.routes.asset(id, anchor ? { h: anchor } : undefined) };
        }
        return { href: '#', title: `Repository file: ${target}` };
      },
      code(text) {
        const t = text.trim();
        if (!/^[\w./\\-]+\.[\w_]{1,4}$/.test(t)) return null;
        const a = ctx.data.get(t.replace(/\\/g, '/')) || byName.get(t.split(/[\\/]/).pop().toUpperCase());
        return a ? ctx.routes.asset(a) : null;
      },
    });
    const article = h('article.md', { html });
    const tocEl = toc.length > 2 ? h('nav.md-toc', { 'aria-label': 'Contents' }, h('div.md-toc-title', 'On this page'),
      h('ul', toc.filter((t) => t.level <= 3).map((t) => h('li', { class: `lvl-${t.level}` }, h('a', { href: `#${t.id}`, dataset: { id: t.id } }, t.text))))) : null;
    const wrap = h('div.doc-wrap', h('div.doc-main', article), tocEl);
    container.append(wrap);
    container.addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (href === '#') { e.preventDefault(); ctx.toast(a.title || 'Not an in-app link'); return; }
      if (href.startsWith('#') && !href.startsWith('#/')) {
        e.preventDefault();
        container.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    // scroll-spy for the TOC
    let io;
    if (tocEl) {
      io = new IntersectionObserver((entries) => {
        for (const en of entries) if (en.isIntersecting) {
          tocEl.querySelectorAll('a').forEach((x) => x.classList.toggle('active', x.dataset.id === en.target.id));
        }
      }, { root: container, rootMargin: '0px 0px -75% 0px' });
      article.querySelectorAll('h1[id], h2[id], h3[id]').forEach((el) => io.observe(el));
    }
    const hParam = ctx.params.h;
    if (hParam) requestAnimationFrame(() => container.querySelector(`[id="${CSS.escape(hParam)}"]`)?.scrollIntoView({ block: 'start' }));
    return () => io?.disconnect();
  },
  inspector(asset) {
    const words = asset.doc.text.split(/\s+/).length;
    const tables = (asset.doc.text.match(/^\s*\|?\s*:?-{3,}/gm) || []).length;
    return [{ label: 'Words', value: words.toLocaleString('en-US') }, { label: 'Tables', value: tables }, { label: 'Lines', value: asset.doc.text.split('\n').length }];
  },
});
