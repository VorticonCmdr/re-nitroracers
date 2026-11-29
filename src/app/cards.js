// Asset cards / rows used by browse grids and lists.
import { h, formatBytes, formatTime } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { categoryById } from './categories.js';

export const CAT_HUE = {
  tracks: 24, pictures: 200, sprites: 150, animations: 280, fonts: 50, music: 330, sounds: 190, data: 100, text: 220, extras: 0, findings: 35, other: 220,
};

export function assetIcon(a) {
  if (a.source === 'cdda') return 'disc';
  if (a.source === 'doc') return 'book';
  if (a.kind === 'pdf') return 'pdf';
  if (a.kind === 'text' || a.kind === 'grid-text') return 'text';
  return categoryById[a.category]?.icon || (a.kind === 'unknown' ? 'binary' : 'file');
}

export function assetTitle(a) { return a.source === 'cdda' || a.source === 'doc' ? a.title : a.name; }
export function assetSubtitle(a) {
  if (a.source === 'cdda') return `Track ${a.track.number} · ${formatTime(a.duration)}`;
  if (a.source === 'doc') return a.path.replace(/^@docs\//, 'docs/');
  return `${formatBytes(a.size)} · ${a.label.split(',')[0]}`;
}

/** Placeholder tile: extension glyph on a category-tinted ground. */
export function glyphTile(a) {
  const hue = CAT_HUE[a.category] ?? 220;
  if (a.source === 'cdda') {
    return h('div.glyph.glyph-cd', { style: `--hue:${hue}` }, h('span.glyph-num', String(a.track.number).padStart(2, '0')), h('span.glyph-ext', 'CD-DA'));
  }
  return h('div.glyph', { style: `--hue:${hue}` }, icon(assetIcon(a), 22), h('span.glyph-ext', a.ext || 'FILE'));
}

/** Copy a thumbnail (ImageBitmap/canvas) into a fresh canvas element for display. */
export function thumbCanvas(src, { pixelated = src.width <= 200 } = {}) {
  const c = h('canvas.thumb-img', { class: pixelated ? 'pixelated' : '' });
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}
