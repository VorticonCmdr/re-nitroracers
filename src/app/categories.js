// Left-rail categories. `match(asset)` assigns every catalogue asset to at most one category
// (first match wins, in this order). 'overview', 'files' and 'findings' are special pages.
// `key` is the stable go-to chord (shown in rail tooltips and the ? sheet) — never derive it from the order.
export const EXTRA_DIRS = new Set(['ACROBAT', 'ATT', 'BACKWEB', 'CATALOG', 'DOCS', 'GAMEGURU', 'REGCARD']);
const TEXT_EXT = new Set(['TXT', 'CFG', 'INI', 'BAT', 'BKP', 'CUE']);

export const CATEGORIES = [
  { id: 'overview', key: 'g o', title: 'Overview', icon: 'home', special: true },
  // Game modes & structure: no files of its own (no `match`); the page is provided by src/viewers/game.
  { id: 'game', key: 'g g', title: 'Game', icon: 'gauge', blurb: 'Modes, screen flow, championship, shop, cars and cut content: the map that ties the assets together' },
  { id: 'tracks', key: 'g t', title: 'Tracks', icon: 'track', blurb: 'Race-track backgrounds and their masks', match: (a) => a.dir === 'TRACKS' || a.dir === 'MASKS' },
  { id: 'pictures', key: 'g p', title: 'Pictures', icon: 'image', blurb: '640×480 menu, title and preview screens', match: (a) => a.dir === 'PICTURES' },
  { id: 'sprites', key: 'g s', title: 'Sprites', icon: 'sprite', blurb: 'Cars, crowds, traffic, pick-ups, pit crew', match: (a) => a.dir === 'SPRITES' },
  { id: 'animations', key: 'g a', title: 'Animations', icon: 'film', blurb: 'DeluxePaint LPF animations', match: (a) => a.dir === 'ANIMS' },
  { id: 'fonts', key: 'g n', title: 'Fonts', icon: 'font', blurb: 'Bitmap fonts', match: (a) => a.dir === 'FONTS' },
  { id: 'music', key: 'g m', title: 'Music', icon: 'music', blurb: 'CD soundtrack, HMI MIDI and instrument banks', match: (a) => a.source === 'cdda' || ['HMP', 'HMI', 'BNK'].includes(a.ext) && !a.cdOnly },
  { id: 'sounds', key: 'g x', title: 'Sounds', icon: 'sound', blurb: '8-bit PCM sound effects', match: (a) => a.ext === 'RAW' && !a.cdOnly },
  { id: 'data', key: 'g d', title: 'Data & Paths', icon: 'data', blurb: 'Track grids, AI paths, motion tables, collision', match: (a) => ['DATA', 'PATHS', 'MOTION'].includes(a.dir) || a.name === 'CAR2CAR.DA_' },
  { id: 'text', key: 'g r', title: 'Text', icon: 'text', blurb: 'Readme, shop texts, config files', match: (a) => !a.cdOnly && a.source === 'iso' && (TEXT_EXT.has(a.ext) || a.dir === 'LANGUAGE') },
  { id: 'extras', key: 'g c', title: 'Extras', icon: 'extras', blurb: 'CD-only: manual, GameGuru, bundled installers', badge: 'CD', match: (a) => a.cdOnly },
  { id: 'files', key: 'g f', title: 'All Files', icon: 'folder', special: true },
  { id: 'findings', key: 'g b', title: 'Findings', icon: 'book', blurb: 'Reverse-engineering notes', match: (a) => a.source === 'doc' },
];

export const categoryById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export function categorize(asset) {
  for (const c of CATEGORIES) if (c.match && c.match(asset)) return c.id;
  return 'other';
}
