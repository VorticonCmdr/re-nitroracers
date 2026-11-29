// Small Markdown renderer (CommonMark subset): headings, paragraphs, emphasis, code spans, fenced code,
// links, images (alt only), ordered/unordered (nested) lists, blockquotes, tables, hr.
// Returns an HTML string; all text is escaped. `opts.link(href) -> {href, external}` rewrites links,
// `opts.code(text) -> href|null` can turn inline code into links (e.g. CD paths).

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const slug = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/[`*_~]/g, '').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');

function inline(src, opts) {
  const codes = [];
  let s = src.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, __, code) => {
    const text = code.replace(/^ (.*) $/, '$1');
    const href = opts.code?.(text);
    codes.push(href ? `<a class="md-codelink" href="${esc(href)}"><code>${esc(text)}</code></a>` : `<code>${esc(text)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt) => `<span class="md-img">[image: ${alt}]</span>`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, text, href) => {
    const r = opts.link ? opts.link(href.replace(/&amp;/g, '&')) : { href };
    return `<a href="${esc(r.href)}"${r.external ? ' target="_blank" rel="noopener noreferrer"' : ''}${r.title ? ` title="${esc(r.title)}"` : ''}>${text}</a>`;
  });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  s = s.replace(/\*\*([^*]+?)\*\*|__([^_]+?)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`);
  s = s.replace(/(^|[^\w*])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^\w])_(?!\s)([^_]+?)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/ {2,}\n/g, '<br>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i]);
}

const splitRow = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function renderMarkdown(md, opts = {}) {
  const lines = md.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const out = [];
  const toc = [];
  let i = 0;
  const isBlockStart = (l) => /^(#{1,6})\s|^```|^~~~|^\s*>|^\s*([-*+]|\d+[.)])\s+|^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l) || /^\s*\|.*\|\s*$/.test(l);

  function list(start) {
    const baseIndent = lines[start].match(/^\s*/)[0].length;
    const ordered = /^\s*\d+[.)]\s/.test(lines[start]);
    const startNum = ordered ? parseInt(lines[start], 10) : 1;
    const items = [];
    let j = start;
    while (j < lines.length) {
      const l = lines[j];
      const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
      if (m && m[1].length === baseIndent) { items.push([m[3]]); j++; continue; }
      if (!l.trim()) { if (j + 1 < lines.length && (/^\s+\S/.test(lines[j + 1]) && lines[j + 1].match(/^\s*/)[0].length > baseIndent)) { items.at(-1)?.push(''); j++; continue; } break; }
      if (l.match(/^\s*/)[0].length > baseIndent && items.length) { items.at(-1).push(l.slice(Math.min(l.match(/^\s*/)[0].length, baseIndent + 2))); j++; continue; }
      if (m && m[1].length < baseIndent) break;
      if (!m && items.length && !isBlockStart(l)) { items.at(-1).push(l.trim()); j++; continue; }
      break;
    }
    const html = items.map((it) => {
      const [first, ...rest] = it;
      const task = /^\[([ xX])\]\s+/.exec(first);
      const head = task ? first.slice(task[0].length) : first;
      const restMd = rest.join('\n');
      const inner = rest.some((r) => /^\s*([-*+]|\d+[.)])\s+/.test(r)) || rest.some((r) => r.startsWith('```'))
        ? inline(head, opts) + renderMarkdown(restMd, { ...opts, nested: true }).html
        : inline([head, ...rest].join('\n'), opts);
      return `<li${task ? ' class="task"' : ''}>${task ? `<input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''}> ` : ''}${inner}</li>`;
    }).join('');
    out.push(ordered ? `<ol${startNum !== 1 ? ` start="${startNum}"` : ''}>${html}</ol>` : `<ul>${html}</ul>`);
    return j;
  }

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
      const level = m[1].length, text = inline(m[2], opts), id = slug(m[2]);
      toc.push({ level, text: m[2].replace(/[`*_]/g, ''), id });
      out.push(`<h${level} id="${id}"><a class="md-anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${text}</h${level}>`);
      i++; continue;
    }
    if ((m = /^(```|~~~)\s*([\w+-]*)/.exec(line))) {
      const fence = m[1], lang = m[2];
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(fence)) buf.push(lines[i++]);
      i++;
      out.push(`<pre class="md-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${renderMarkdown(buf.join('\n'), { ...opts, nested: true }).html}</blockquote>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : 'left'));
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(splitRow(lines[i++]));
      const al = (k) => (aligns[k] && aligns[k] !== 'left' ? ` style="text-align:${aligns[k]}"` : '');
      out.push(`<div class="md-table"><table><thead><tr>${head.map((c, k) => `<th${al(k)}>${inline(c, opts)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td${al(k)}>${inline(r[k] ?? '', opts)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) { i = list(i); continue; }
    if (/^ {4,}\S/.test(line)) {
      const buf = [];
      while (i < lines.length && (/^ {4,}/.test(lines[i]) || !lines[i].trim())) buf.push(lines[i++].slice(4));
      out.push(`<pre class="md-code"><code>${esc(buf.join('\n').replace(/\n+$/, ''))}</code></pre>`);
      continue;
    }
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
    out.push(`<p>${inline(buf.join('\n'), opts)}</p>`);
  }
  return { html: out.join('\n'), toc };
}
