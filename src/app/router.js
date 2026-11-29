// Hash router. Every UI state that matters is deep-linkable:
//   #/                          Overview
//   #/c/<category>              category / collection page        (?q=filter&sort=name|size|type)
//   #/c/<category>/<itemKey>    plug-in collection item           (?tab=<viewerTab>)
//   #/f/<asset id>              asset detail (id = CD path, '@audio/NN', '@docs/<path>')
//                               (?tab=<viewer id>|raw &in=<category or 'tree'> for prev/next)
//   #/tree/<dir>                All Files directory browser
import { createEmitter } from './store.js';

const enc = (s) => s.split('/').map(encodeURIComponent).join('/');

export function parseHash(hash = location.hash) {
  let h = hash.replace(/^#/, '');
  let query = '';
  const qi = h.indexOf('?');
  if (qi >= 0) { query = h.slice(qi + 1); h = h.slice(0, qi); }
  const params = Object.fromEntries(new URLSearchParams(query));
  const parts = h.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (!parts.length) return { page: 'overview', params };
  const [head, ...rest] = parts;
  if (head === 'c' && rest.length === 1) return { page: 'category', cat: rest[0], params };
  if (head === 'c' && rest.length >= 2) return { page: 'item', cat: rest[0], key: rest.slice(1).join('/'), params };
  if (head === 'f' && rest.length) return { page: 'asset', id: rest.join('/'), params };
  if (head === 'tree') return { page: 'files', dir: rest.join('/'), params };
  return { page: 'notfound', params };
}

export function buildHash(route) {
  const q = route.params && Object.entries(route.params).filter(([, v]) => v != null && v !== '');
  const qs = q && q.length ? `?${new URLSearchParams(q)}` : '';
  switch (route.page) {
    case 'overview': return `#/${qs}`;
    case 'category': return `#/c/${encodeURIComponent(route.cat)}${qs}`;
    case 'item': return `#/c/${encodeURIComponent(route.cat)}/${enc(route.key)}${qs}`;
    case 'asset': return `#/f/${enc(route.id)}${qs}`;
    case 'files': return `#/tree/${route.dir ? enc(route.dir) : ''}${qs}`;
    default: return '#/';
  }
}

/** Convenience builders (also exposed to plug-ins as ctx.routes). */
export const routes = {
  overview: () => '#/',
  category: (cat, params) => buildHash({ page: 'category', cat, params }),
  item: (cat, key, params) => buildHash({ page: 'item', cat, key, params }),
  asset: (idOrAsset, params) => buildHash({ page: 'asset', id: typeof idOrAsset === 'string' ? idOrAsset : idOrAsset.id, params }),
  files: (dir = '', params) => buildHash({ page: 'files', dir, params }),
};

export function createRouter() {
  const em = createEmitter();
  let current = parseHash();
  window.addEventListener('hashchange', () => { const prev = current; current = parseHash(); em.emit('change', current, prev); });
  return {
    get current() { return current; },
    on: (fn) => em.on('change', fn),
    /** navigate('#/c/pictures') or navigate({page,...}); replace = no history entry */
    navigate(to, { replace = false } = {}) {
      const hash = typeof to === 'string' ? (to.startsWith('#') ? to : `#${to}`) : buildHash(to);
      if (hash === location.hash || (hash === '#/' && !location.hash)) return;
      if (replace) {
        history.replaceState(history.state, '', hash);
        const prev = current; current = parseHash(); em.emit('change', current, prev);
      } else location.hash = hash;
    },
    /**
     * Update query params of the current route without a history entry and without re-rendering
     * (history.replaceState semantics). `replace: true` replaces all params instead of merging.
     */
    setParams(patch, { replace = false } = {}) {
      const r = { ...current, params: replace ? { ...patch } : { ...current.params, ...patch } };
      for (const k of Object.keys(r.params)) if (r.params[k] == null || r.params[k] === '') delete r.params[k];
      const hash = buildHash(r);
      if (hash !== location.hash) history.replaceState(history.state, '', hash);
      current = parseHash();
    },
  };
}
