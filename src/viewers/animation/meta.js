// Static knowledge about the 24 ANIMS/*.AN_ files: purpose groups and the shop sound triggers.
import { SHOP_SFX, shopTriggers } from '../../formats/shop-sfx.js';
// Kept free of heavy imports: index.js (loaded at start-up) uses it for match() and the gallery.

/** Shop categories in EXE table order (0..4), with the sprite / anim base names. */
export const SHOP_CATEGORIES = [
  { id: 'pitcrew', anim: 'PITCREW', title: 'Pit crew', blurb: 'How fast the wheels come off and on' },
  { id: 'mechanic', anim: 'MECHANI', title: 'Mechanic', blurb: 'Who repairs the car between races' },
  { id: 'engine', anim: 'ENGINE', title: 'Engine', blurb: 'From 1.3 l diesel to nitrous straight-8' },
  { id: 'brakes', anim: 'BRAKES', title: 'Brakes', blurb: 'Will it stop before the cliff?' },
  { id: 'tyres', anim: 'TYRE', title: 'Tyres', blurb: 'Bald and patched to “good grip”' },
];

export const SCREENS = [
  { base: 'DONE', title: 'Shop exit', where: 'Shop “Done” button (PICTURES/SHOP.LB_)' },
  { base: 'CONTROL', title: 'Controls screen', where: 'Controls set-up (PICTURES/CONTROL.LB_)' },
  { base: 'GAMEWON', title: 'Championship won', where: 'Ending, with PICTURES/CONGRATU.LB_' },
];
export const UNUSED = [{ base: 'TITLE', title: 'Torc logo intro', where: 'Not referenced by NITRO.EXE (the game shows PICTURES/TORCLOGO.LB_)' }];

/** Purpose of an animation by base name: { group: 'shop'|'screen'|'unused', cat?, level?, title, where } */
export function animPurpose(base) {
  base = String(base).toUpperCase();
  const m = /^(PITCREW|MECHANI|ENGINE|BRAKES|TYRE)([1-4])$/.exec(base);
  if (m) {
    const ci = SHOP_CATEGORIES.findIndex((c) => c.anim === m[1]);
    const cat = SHOP_CATEGORIES[ci];
    return { group: 'shop', cat, catIndex: ci, level: Number(m[2]), title: `${cat.title} · level ${m[2]}`, where: `Shop upgrade preview, ${cat.title.toLowerCase()} level ${m[2]}` };
  }
  const s = SCREENS.find((x) => x.base === base);
  if (s) return { group: 'screen', ...s };
  const u = UNUSED.find((x) => x.base === base);
  if (u) return { group: 'unused', ...u };
  return { group: 'other', title: base, where: '' };
}

/** Shop animations (and DONE, which is shown in the same shop panel) are blitted as a 200×138 box. */
export const isPanelAnim = (base) => animPurpose(base).group === 'shop' || String(base).toUpperCase() === 'DONE';
export const PANEL_BOX = { x: 0, y: 0, w: 201, h: 139 };
/** Crop box of the shop panel art: 201×139 for the upgrade previews (outside is index 0 or 12), DONE's sign is 199×137 on grey. */
export const panelBoxFor = (base) => (String(base).toUpperCase() === 'DONE' ? { x: 0, y: 0, w: 199, h: 137 } : { ...PANEL_BOX });

/**
 * Shop SFX triggers in displayed-frame terms ({ onStart, frames: [[frame0, name, exeCounter]] }), from the
 * shared table src/formats/shop-sfx.js (EXE counter N fires while 0-based frame N − 1 is on screen).
 */
export const SHOP_TRIGGERS = Object.fromEntries(Object.keys(SHOP_SFX).map((k) => [k, shopTriggers(k)]));

/** Sounds that plausibly belong to non-shop animations (not triggered by the EXE: shown as unconfirmed). */
export const CANDIDATE_SOUNDS = {
  DONE: [{ file: 'DONE', why: 'Menu-set “done” jingle; the EXE plays it from the shop exit, not from animation frames' }],
  GAMEWON: [{ file: 'CAMERA', why: 'Unused shutter/flash sample; the frames flash white like camera bulbs' }],
  CONTROL: [{ file: 'SELECT', why: 'Menu-set click used on the controls screen' }, { file: 'OPTION', why: 'Menu-set option change' }],
};

/** CD-DA scene music (game code + 1, see docs/findings/exe.md §6 — the +1 is inferred). */
export function sceneMusic(base) {
  const p = animPurpose(base);
  if (p.group === 'shop' || base === 'DONE') return { track: 5, why: 'Shop music (CD code 4)' };
  if (base === 'GAMEWON') return { track: 14, why: 'Game-won music (CD code 13)' };
  return null;
}
