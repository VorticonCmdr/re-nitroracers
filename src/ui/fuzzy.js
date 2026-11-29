// Small fuzzy matcher for search & the command palette.
import { h } from './dom.js';

/**
 * fuzzy(query, text) -> null | { score, indices }
 * Subsequence match, case-insensitive; rewards consecutive runs, word/segment starts and early hits.
 */
export function fuzzy(query, text) {
  if (!query) return { score: 0, indices: [] };
  const q = query.toLowerCase(), t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) {
    const start = direct === 0 || /[\s/_.\-@]/.test(t[direct - 1]);
    return { score: 1000 - direct + (start ? 200 : 0) + q.length * 10 - t.length * 0.5, indices: Array.from({ length: q.length }, (_, i) => direct + i) };
  }
  let ti = 0, score = 0, run = 0;
  const indices = [];
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    if (c === ' ') continue;
    while (ti < t.length && t[ti] !== c) { ti++; run = 0; }
    if (ti >= t.length) return null;
    const boundary = ti === 0 || /[\s/_.\-@]/.test(t[ti - 1]);
    run++;
    score += 1 + run * 3 + (boundary ? 8 : 0) - ti * 0.05;
    indices.push(ti++);
  }
  return { score: score - t.length * 0.3, indices };
}

/** highlight(text, indices) -> DocumentFragment with <mark> around matched chars. */
export function highlight(text, indices = []) {
  const set = new Set(indices);
  const frag = document.createDocumentFragment();
  let buf = '', inMark = false;
  const flush = () => { if (!buf) return; frag.append(inMark ? h('mark', buf) : document.createTextNode(buf)); buf = ''; };
  for (let i = 0; i < text.length; i++) { const m = set.has(i); if (m !== inMark) { flush(); inMark = m; } buf += text[i]; }
  flush();
  return frag;
}
