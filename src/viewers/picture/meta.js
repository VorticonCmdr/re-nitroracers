// What each IFF picture is and where the game shows it. Static knowledge distilled from
// docs/findings/{pictures,exe,tracks,sprites}.md, enriched at runtime from ctx.gamedata().
// Pure data + tiny helpers: safe to import from index.js (no decoders here).

export const pad2 = (n) => String(n).padStart(2, '0');

/** Groups of the Pictures category page, in game-flow order. */
export const GROUPS = [
  { id: 'boot', title: 'Boot sequence', blurb: 'Splash screens shown in this order before the main menu' },
  { id: 'menus', title: 'Menus & screens', blurb: 'Backgrounds of the menu engine, shop and set-up screens' },
  { id: 'results', title: 'Results & endings', blurb: 'Between races and at the end of a championship' },
  { id: 'credits', title: 'Credits', blurb: 'Shown in sequence after GAME OVER' },
  { id: 'loading', title: 'Loading screens', blurb: 'PREnn — shown while track nn loads (the only place the track names exist)' },
  { id: 'unused', title: 'Unused', blurb: 'On the CD but never referenced by NITRO.EXE' },
];

/** PICTURES/<base> → { title, group, desc, order } */
export const PICTURES = {
  LEGAL: { group: 'boot', title: 'Legal notice', desc: 'Small-print copyright screen; only two colours are used.' },
  '3DOLOGO': { group: 'boot', title: 'Studio 3DO logo', desc: 'Publisher logo on black.' },
  TORCLOGO: { group: 'boot', title: 'Torc Interactive logo', desc: 'Developer logo, gold letters on black.' },
  MAIN: { group: 'menus', title: 'Main menu', desc: 'Main menu background with the NITRO RACERS logo. Also hosts the ARCADE / MANAGEMENT track lists.' },
  OPTIONS: { group: 'menus', title: 'Options', desc: 'OPTIONS menu: link mode, view mode, controllers, network.' },
  NET: { group: 'menus', title: 'Network link', desc: 'NETWORK LINK screen (IPX socket number).' },
  SINGLE: { group: 'menus', title: 'Single player set-up', desc: 'Game set-up menu in single mode (race, players, difficulty, game mode, names).' },
  MULTINET: { group: 'menus', title: 'Network set-up', desc: 'The same set-up menu in network mode; swapped in at run time for SINGLE.' },
  CONTROL: { group: 'menus', title: 'Controllers', desc: 'CONTROLS screen: three player panels with CONFIG buttons. CONTROL.SP_/CONTROL.AN_ draw on it.' },
  NAMES: { group: 'menus', title: 'Name entry', desc: 'NAME ENTRY screen with three player slots.' },
  SHOP: { group: 'menus', title: 'Shop', desc: 'Management-mode shop: pit crew, mechanic, engine, brakes, tyres.' },
  NETPIC: { group: 'menus', title: 'Network wait', desc: 'NETWORK SEARCH with 8 player boxes; “WAITING FOR PLAYERS / PRESS SPACE TO START”.' },
  RACE_P: { group: 'results', title: 'Race positions', desc: 'Podium 1-2-3 after each race; RACEP.SP_ draws the cars.' },
  OVER_P: { group: 'results', title: 'Overall positions', desc: 'Championship standings podium.' },
  GAMEOVER: { group: 'results', title: 'Game over', desc: 'GAME OVER, followed by the four credits pages.' },
  CONGRATU: { group: 'results', title: 'Congratulations', desc: 'Championship won on NORMAL/HARD: the GAMEWON animation plays in the black window.' },
  EASY: { group: 'results', title: 'Ending, no finale', desc: 'Blank “CONGRATULATIONS” background; the game prints “…SO NO NICE RENDERED ENDING FOR YOU” over it with MENU.FN_.' },
  CREDITS1: { group: 'credits', title: 'Credits 1 / 4', desc: 'Game design.' },
  CREDITS2: { group: 'credits', title: 'Credits 2 / 4', desc: 'Production.' },
  CREDITS3: { group: 'credits', title: 'Credits 3 / 4', desc: '3DO staff.' },
  CREDITS4: { group: 'credits', title: 'Credits 4 / 4', desc: 'Thanks. The only uncompressed (BMHD compression 0) picture in PICTURES/.' },
  TITLE: { group: 'unused', title: 'Title screen (unused)', desc: 'Racing helmet with the NITRO RACERS decal in front of a chequered flag. Never loaded; ANIMS/TITLE.AN_ is unused too.' },
  NEARLY: { group: 'unused', title: 'Not-first ending (unused)', desc: 'Earlier version of EASY.LB_ with the “YOU DIDN’T COME FIRST” text painted into the picture. The shipped game draws that text at run time instead.' },
};

export const SEQUENCES = {
  boot: ['PICTURES/LEGAL.LB_', 'PICTURES/3DOLOGO.LB_', 'PICTURES/TORCLOGO.LB_'],
  credits: ['PICTURES/GAMEOVER.LB_', 'PICTURES/CREDITS1.LB_', 'PICTURES/CREDITS2.LB_', 'PICTURES/CREDITS3.LB_', 'PICTURES/CREDITS4.LB_'],
};

/** Mask values with their verified meanings (docs/findings/tracks.md §3, exe.md §4.3). */
export const MASK_CLASSES = [
  { id: 'clear', label: 'Clear', values: '0', rgb: [24, 27, 31], blend: null, ground: 'drawn', upper: 'drawn', desc: 'Open track: cars drawn normally' },
  { id: 'shade', label: 'Shadow', values: '1–127 (33; 3, 8)', rgb: [167, 139, 250], blend: [24, 12, 64, 0.62], ground: 'shaded', upper: 'shaded', desc: 'Car pixels drawn with colour index +64 → the darkened copy 192–255' },
  { id: 'under', label: 'Under bridge', values: '32', rgb: [69, 198, 232], blend: [69, 198, 232, 0.62], ground: 'hidden', upper: 'shaded', desc: 'Hides ground-level cars; upper-level cars are shaded' },
  { id: 'deck', label: 'Upper level', values: '128–254 (254)', rgb: [255, 140, 60], blend: [255, 120, 40, 0.62], ground: 'hidden', upper: 'drawn', desc: 'Bridge decks / overpasses: hides ground-level cars only' },
  { id: 'fore', label: 'Foreground', values: '255', rgb: [244, 244, 240], blend: [255, 255, 255, 0.5], ground: 'hidden', upper: 'hidden', desc: 'Tower tops, gantries, trees, roofs: always drawn over cars' },
];
export function maskClass(v) {
  if (v === 0) return MASK_CLASSES[0];
  if (v === 32) return MASK_CLASSES[2];
  if (v === 255) return MASK_CLASSES[4];
  if (v >= 128) return MASK_CLASSES[3];
  return MASK_CLASSES[1];
}

/** Palette structure of track backgrounds (docs/findings/sprites.md "Palette rules", exe.md §3/§4.2). */
export const TRACK_BANDS = [
  { lo: 0, hi: 111, label: 'Scenery', tone: 'scenery', desc: 'Track-specific colours of the background (and CROWDnn / TRAFnn sprites)' },
  { lo: 112, hi: 127, label: 'Runtime', tone: 'runtime', desc: 'Placeholders overwritten at run time: 112–120 HUD font (INGAME.FN_), 123/125/127 start lights (inferred)' },
  { lo: 128, hi: 191, label: 'Cars', tone: 'cars', desc: 'Shared sprite range — identical in all 30 tracks; tinted per track at run time' },
  { lo: 192, hi: 255, label: 'Shade', tone: 'shade', desc: 'Darkened copy of 128–191 used under mask shadows (sprite index +64)' },
];

/** Classify an LB_ asset. */
export function kindOf(asset) {
  if (!asset) return null;
  if (asset.dir === 'MASKS') return 'mask';
  if (asset.dir === 'TRACKS') return 'track';
  if (asset.dir === 'PICTURES' && /^PRE\d\d$/.test(asset.base)) return 'preview';
  return 'picture';
}

export function trackNo(asset) {
  const m = /^(?:TRACK|PRE)(\d\d)M?$/.exec(asset?.base || '');
  return m ? Number(m[1]) : null;
}

export const trackPaths = (n) => ({
  track: `TRACKS/TRACK${pad2(n)}.LB_`, mask: `MASKS/TRACK${pad2(n)}M.LB_`, preview: `PICTURES/PRE${pad2(n)}.LB_`,
  data: `DATA/TRACK${pad2(n)}.DA_`, crowd: `SPRITES/CROWD${pad2(n)}.SP_`, traf: `SPRITES/TRAF${pad2(n)}.SP_`, car: `SPRITES/CAR${pad2(n)}.SP_`,
});

/** Sprites whose palette donor is this picture (docs/findings/sprites.md). */
export function paletteClients(asset) {
  const n = trackNo(asset), k = kindOf(asset);
  if (k === 'track') {
    const p = trackPaths(n);
    return [
      { path: p.crowd, why: 'uses this CMAP (0–127)' },
      { path: p.traf, why: 'uses this CMAP (0–127)' },
      { path: p.car, why: 'ramp cars (128–191)' },
      ...(n === 1 ? [{ path: 'SPRITES/CARDD.SP_', why: 'cars (128–191)' }, { path: 'SPRITES/PICKUPS.SP_', why: '128–191' }, { path: 'SPRITES/PITMEN.SP_', why: '128–191' }] : []),
    ];
  }
  const map = {
    SHOP: ['PITCREW', 'MECHANIC', 'ENGINE', 'BRAKES', 'TYRE', 'DONE'].map((s) => ({ path: `SPRITES/${s}.SP_`, why: 'shop icon, uses this CMAP' })),
    CONTROL: [{ path: 'SPRITES/CONTROL.SP_', why: 'uses this CMAP' }, { path: 'ANIMS/CONTROL.AN_', why: 'plays on this screen' }],
    NAMES: [{ path: 'SPRITES/NAMES.SP_', why: 'uses this CMAP' }],
    RACE_P: [{ path: 'SPRITES/RACEP.SP_', why: 'uses this CMAP' }],
    OVER_P: [{ path: 'SPRITES/RACEP.SP_', why: 'drawn here (same CMAP)' }],
    NETPIC: [{ path: 'SPRITES/RACEP.SP_', why: 'drawn here (same CMAP)' }],
    NEARLY: [{ path: 'SPRITES/HANDLING.SP_', why: 'closest CMAP (unused sprite)' }],
    CONGRATU: [{ path: 'ANIMS/GAMEWON.AN_', why: 'plays in the window' }],
  };
  return k === 'picture' ? map[asset.base] || [] : [];
}

/**
 * Where the game uses an asset. Returns [{ label, detail?, href? }] (best effort; gamedata optional).
 */
export function usageOf(asset, gd) {
  const out = [];
  const k = kindOf(asset), n = trackNo(asset);
  const t = n && gd?.tracks?.[n - 1];
  if (k === 'preview') out.push({ label: 'Race start (0x23d61)', detail: `loading screen while track ${pad2(n)} loads; name built from template pictures\\pre00.lb_` });
  else if (k === 'track') out.push({ label: 'Race loader (0x28d9a)', detail: 'in-race background; its CMAP is the race palette (loaded after the mask)' });
  else if (k === 'mask') out.push({ label: 'Race loader (0x28d9a)', detail: 'read per sprite pixel by the car blitters and the skid-mark writer' });
  if (t && k !== 'picture') {
    const mode = t.mode === 'arcade' ? 'Arcade' : t.mode === 'management' ? 'Management' : t.mode;
    out.push({ label: `${mode} #${t.modeOrder}`, detail: `${t.laps} laps` });
  }
  if (k === 'picture' && gd) {
    for (const s of gd.screens || []) {
      const pics = s.pictures || (s.picture ? [s.picture] : []);
      if (!pics.includes(asset.path)) continue;
      const extras = [s.font && `font ${s.font.split('/').pop()}`, s.anim && `anim ${s.anim.split('/').pop()}`,
        s.sprites && typeof s.sprites === 'string' && `sprites ${s.sprites.split('/').pop()}`, s.cdCode != null && `CD code ${s.cdCode}`].filter(Boolean);
      out.push({ label: SCREEN_LABEL[s.id] || s.id, detail: [s.notes, ...extras].filter(Boolean).join(' · ') || null });
    }
    for (const m of gd.menus || []) {
      if (m.picture !== asset.path) continue;
      const items = m.items.map((i) => i.label?.en).filter(Boolean);
      out.push({ label: `Menu record ${m.addr}`, detail: items.join(', ') });
    }
    if (asset.base === 'SINGLE' || asset.base === 'MULTINET') out.push({ label: 'Menu record 0x52a63', detail: 'picture name patched at run time (0x1e4f2): SINGLE or MULTINET' });
    if ((gd.unreferencedFiles || []).includes(asset.path)) out.push({ label: 'Never referenced', detail: 'no string in NITRO.EXE names this file', tone: 'warn' });
  }
  return out;
}

const SCREEN_LABEL = {
  legal: 'Intro splash (0x1a981)', '3do-logo': 'Intro splash (0x1a981)', 'torc-logo': 'Intro splash (0x1a981)',
  'main-menu': 'Main menu', options: 'Options menu', 'network-options': 'Network options', 'game-setup-single': 'Game set-up (single)',
  'game-setup-network': 'Game set-up (network)', controllers: 'Controllers (0x1e87c)', 'player-names': 'Player names (0x21124)', shop: 'Shop (0x1ab8b)',
  'network-wait': 'Network wait (0x2aeb5)', 'race-placings': 'Race placings (0x25a88)', 'overall-placings': 'Overall placings (0x260a8)',
  'game-over': 'Game over (0x24e0e)', credits: 'Credits (0x272c1), template pictures\\credits?.lb_', 'no-ending': 'Not-won ending (0x280e9 / 0x283e9)',
  'game-won': 'Game won (0x22330)',
};

/** Human title for any LB_ asset. */
export function titleOf(asset, gd) {
  const k = kindOf(asset), n = trackNo(asset);
  const name = n && (gd?.tracks?.[n - 1]?.name || null);
  if (k === 'preview') return `Loading screen · ${name || `Track ${pad2(n)}`}`;
  if (k === 'track') return `Track ${pad2(n)} background${name ? ` · ${name}` : ''}`;
  if (k === 'mask') return `Track ${pad2(n)} mask${name ? ` · ${name}` : ''}`;
  return PICTURES[asset.base]?.title || asset.base;
}
