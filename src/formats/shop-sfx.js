/**
 * Shop animation sound triggers — the single source for every plug-in (animation player, Game › Shop,
 * sound details). Transcribed from NITRO.EXE, dependency-free.
 *
 *  - Frame triggers: the shop tick (0x1c225) does `counter++` (0x1c27c), decodes the NEXT LPF record
 *    (0x11199), blits it, then calls 0x21f39(level, category, counter), which compares against hard-coded
 *    (category, level, counter) constants and plays a shop-bank slot at 22 050 Hz. Opening an animation
 *    (0x11120) resets the record index and decodes nothing; the counter is reset to 0 right after
 *    (0x1b1c8 …). So the first record drawn (record 0) is shown with counter 1: EXE counter N fires while
 *    record N − 1 is on screen. Verified by disassembly (0x1c225–0x1c391, 0x11120, 0x11199).
 *    On loop the file is re-opened and the counter reset (0x1c2b8), so frame triggers repeat every loop.
 *  - On-select sounds: 0x222d0 reads table 0x1a96d[category * 4 + level] once when the item is selected
 *    (right after the open) — engine levels 2–4 and tyres 1–4 have one; no frame triggers.
 * Slots resolve to SFX/*.RAW through the shop bank (0x55706); see docs/findings/audio.md.
 */

/** Per animation base name: EXE counter values (1-based) → sound name; onStart = played once on select. */
export const SHOP_SFX = {
  PITCREW1: { counters: [[1, 'SNORE']] },
  PITCREW2: { counters: [[1, 'DR_SHRT1']] },
  PITCREW3: { counters: [[1, 'DR_SHRT1']] },
  PITCREW4: { counters: [[1, 'SUPER'], [16, 'TAKE'], [18, 'SUPER'], [21, 'TAKE'], [28, 'SUPER'], [36, 'THUD'], [40, 'THUD']] },
  MECHANI1: { counters: [[13, 'SQUEAK3'], [18, 'SQUEAK3'], [23, 'SQUEAK2']] },
  MECHANI2: { counters: [[5, 'SPANNER'], [10, 'SPANNER']] },
  MECHANI3: { counters: [[13, 'SPANNER2']] },
  MECHANI4: { counters: [[1, 'RATCHET'], [5, 'SPANNER']] },
  ENGINE1: { counters: [[1, 'ENGINE1'], [19, 'FRRRP']] },
  ENGINE2: { onStart: 'ENGINE2', counters: [] },
  ENGINE3: { onStart: 'ENGINE3', counters: [] },
  ENGINE4: { onStart: 'ENGINE4', counters: [] },
  BRAKES1: { counters: [[1, 'PASSBY'], [13, 'HEAVBRK']] },
  BRAKES2: { counters: [[1, 'CARTOON'], [16, 'HEAVBRK'], [29, 'PARTS']] },
  BRAKES3: { counters: [[10, 'SHRT1']] },
  BRAKES4: { counters: [[11, 'SHRT2'], [13, 'LRGSHAT'], [15, 'OOOEEE']] },
  TYRE1: { onStart: 'TYRE1', counters: [] },
  TYRE2: { onStart: 'TYRE2', counters: [] },
  TYRE3: { onStart: 'TYRE3', counters: [] },
  TYRE4: { onStart: 'TYRE4', counters: [] },
};

/** EXE counter value → 0-based displayed frame (record) index, as numbered in the Animation viewer. */
export const counterToFrame = (n) => n - 1;

/**
 * Triggers for an animation in displayed-frame terms: { onStart, frames: [[frame0, name, counter]] } or null.
 * `base` = file base name ('PITCREW4') or path.
 */
export function shopTriggers(base) {
  const k = String(base).split('/').pop().toUpperCase().replace(/\.AN_?$/, '');
  const t = SHOP_SFX[k];
  if (!t) return null;
  return { onStart: t.onStart || null, frames: t.counters.map(([n, name]) => [counterToFrame(n), name, n]) };
}
