// The project's reverse-engineering notes (docs/**/*.md), bundled at build time as raw text so they
// can be browsed in-app. New .md files written by other agents are picked up automatically.
// The text lives in its own chunk (docs-content.js), fetched in parallel with the disc at boot, so the
// entry chunk (and the boot screen) stays small. `DOCS` is filled in place by loadDocs().
export const DOCS = [];
let loading = null;
export function loadDocs() {
  if (!loading) {
    loading = import('./docs-content.js').then(({ RAW }) => {
      DOCS.push(...Object.entries(RAW)
        .map(([file, text]) => {
          const path = file.replace(/^\/docs\//, '');
          const title = /^#\s+(.+)$/m.exec(text)?.[1].replace(/`|\*\*/g, '').trim() || path;
          return { path, title, text };
        })
        .sort((a, b) => (a.path === 'FINDINGS.md' ? -1 : b.path === 'FINDINGS.md' ? 1 : a.path.localeCompare(b.path))));
      return DOCS;
    });
  }
  return loading;
}

/** Docs mentioning a file name or its extension (e.g. "`.LB_`"), most specific first. */
export function docsMentioning(asset) {
  if (asset.source === 'doc') return [];
  const out = [];
  const name = asset.name, base = asset.base;
  const extRe = asset.ext ? new RegExp(`\\.${asset.ext.replace(/[^\w]/g, '\\$&')}\\b|\`${asset.ext.replace(/[^\w]/g, '\\$&')}\``) : null;
  for (const d of DOCS) {
    if (d.text.includes(name) || (base.length > 3 && new RegExp(`\\b${base.replace(/[^\w]/g, "\\$&")}\\b`).test(d.text))) out.push({ doc: d, why: 'mentions file', score: 2 });
    else if (extRe && extRe.test(d.text)) out.push({ doc: d, why: `.${asset.ext} format`, score: 1 });
  }
  if (asset.source === 'cdda') { const d = DOCS.find((x) => /cd-audio/.test(x.path)); if (d) out.push({ doc: d, why: 'CD audio', score: 3 }); }
  return out.sort((a, b) => b.score - a.score).slice(0, 6);
}
