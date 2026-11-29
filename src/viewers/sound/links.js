// Sound ↔ shop-animation links (sync, light: imported by the plug-in's index.js for related()).
import { shopTriggers } from '../../formats/shop-sfx.js';

// ------------------------------------------------------------------ where the game uses a sound
const ANIM_FOR = { 'pit crew': 'PITCREW', pitcrew: 'PITCREW', mechanic: 'MECHANI', engine: 'ENGINE', brakes: 'BRAKES', tyres: 'TYRE' };

/**
 * Shop animations that trigger a sound, from the gamedata label ("shop: brakes level-1 frame 13 / level-2 frame 16",
 * "mechanic level-2 frames 5/10, level-4 frame 5", "pit crew level-2/3 animation"): [{ path, level, frames }].
 */
export function animLinks(label, ctx, sfxName = null) {
  const out = animLinksFromLabel(label, ctx);
  // Frame numbers from the shared EXE table (0-based displayed frames, as in the Animation viewer).
  const nm = sfxName && String(sfxName).toUpperCase().replace(/\.RAW$/, '');
  if (nm) for (const l of out) {
    const t = shopTriggers(l.path);
    if (!t) continue;
    l.frames = t.frames.filter(([, n]) => n === nm).map(([f]) => f);
    l.onStart = t.onStart === nm;
  }
  return out;
}
function animLinksFromLabel(label, ctx) {
  if (!label) return [];
  const out = [];
  const re = /(pit crew|pitcrew|mechanic|engine|brakes|tyres)?\s*level-(\d)(?:\/(\d))?(?:(?:(?!level)[^;])*?frames? ([\d/]+))?/gi;
  let m, kind = null;
  while ((m = re.exec(label))) {
    if (m[1]) kind = m[1].toLowerCase();
    if (!kind) continue;
    const base = ANIM_FOR[kind];
    for (const lv of [m[2], m[3]].filter(Boolean)) {
      const path = `ANIMS/${base}${lv}.AN_`;
      if (!ctx.data.get(path)) continue;
      const prev = out.find((x) => x.path === path);
      const frames = m[4] ? m[4].split('/').map(Number) : [];
      if (prev) prev.frames.push(...frames); else out.push({ path, level: Number(lv), kind, frames });
    }
  }
  if (!out.length) { // "engine animation (level 2, inferred)"
    const m2 = /(pit crew|mechanic|engine|brakes|tyres)\b[^;]*?level (\d)/i.exec(label);
    const path = m2 && `ANIMS/${ANIM_FOR[m2[1].toLowerCase()]}${m2[2]}.AN_`;
    if (path && ctx.data.get(path)) out.push({ path, level: Number(m2[2]), kind: m2[1].toLowerCase(), frames: [], inferred: /inferred/.test(label) });
  }
  return out;
}
