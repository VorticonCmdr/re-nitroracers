/**
 * Nitro Racers (1997) sound-effect catalogue: filename -> metadata.
 *
 * Sources (see docs/findings/audio.md):
 *  - NITRO.EXE sound-set tables at linear 0x55670 (5-byte records {char* path, u8 slot}, three
 *    null-terminated sets: menu, race, shop) -> `set`, `slot`   [verified, disassembly]
 *  - playback calls: the raw loader defaults every .RAW to 8-bit mono 11025 Hz; the race/menu code
 *    plays at 11025 Hz, the shop-animation code passes 22050 Hz for every shop-set sound -> `rate`
 *    [verified, disassembly]
 *  - trigger sites (countdown, nitro counter, shop animation category/frame) -> some descriptions
 *    [inferred from disassembly]; everything else from file names + spectrogram inspection [guess].
 *
 * No sample is looped by the game: the loader zeroes the SOS sample struct and never sets loop
 * fields; repeating sounds (engines in the looping shop anims) are re-triggered. `loop` is
 * therefore false everywhere; `loopable` is a UI hint ("sounds OK when looped").
 *
 * confidence: 'high' = verified usage from the EXE, 'medium' = name + EXE context,
 *             'low' = name/analysis only, file not referenced by the game.
 */

export const SFX_SETS = {
  menu: 'Front-end menu set (always loaded, played at 11025 Hz)',
  race: 'Race set (played at 11025 Hz)',
  shop: 'Shop / upgrade-animation set (played at 22050 Hz)',
  unused: 'Not referenced by NITRO.EXE',
  setup: 'HMI setup utility (SSETP.EXE / SETUP.INI "DigitalTest")',
};

const M = (label, category, set, slot, rate, description, confidence = 'medium', loopable = false) =>
  ({ label, category, set, slot, rate, description, confidence, loop: false, loopable });

export const SFX_META = {
  // ---- menu set (slots 0..2) ----
  'SELECT.RAW': M('Menu select', 'ui', 'menu', 0, 11025, 'Front-end confirm / select click', 'high'),
  'OPTION.RAW': M('Menu option', 'ui', 'menu', 1, 11025, 'Front-end option change / cursor move', 'high'),
  'DONE.RAW': M('Menu done', 'ui', 'menu', 2, 11025, '"Done" jingle (menu / shop exit)', 'high'),
  // ---- race set (slots 3..27) ----
  'LIGHT1.RAW': M('Start light (red)', 'countdown', 'race', 3, 11025,
    'Countdown beep, pure tone 262.5 Hz (≈C4). Loaded twice (slots 3 and 4) and played on countdown steps 1 and 4', 'high'),
  'LIGHT2.RAW': M('Start light (green)', 'countdown', 'race', 5, 11025,
    'Countdown "go" tone, 164.6 Hz (≈E3), played on countdown step 7', 'high'),
  'DRILL.RAW': M('Air wrench', 'pit', 'race', 6, 11025, 'Pneumatic wheel-gun burst, repeated during an in-race pit stop', 'high'),
  'ROLL.RAW': M('Roll / tumble', 'collision', 'race', 7, 11025, 'Car rolling / tumbling impact sequence', 'medium'),
  'CARCOLLT.RAW': M('Car collision', 'collision', 'race', 8, 11025, 'Car-to-car contact thump', 'medium'),
  'BACKHIT.RAW': M('Rear hit', 'collision', 'race', 9, 11025, 'Light knock / car hit from behind', 'medium'),
  'BARRIER2.RAW': M('Barrier hit', 'collision', 'race', 10, 11025, 'Impact against a barrier / wall', 'medium'),
  'NITRO.RAW': M('Nitro boost', 'pickup', 'race', 11, 11025,
    'Nitro fired (played where the per-car nitro counter is decremented)', 'high'),
  'ON_SNOW.RAW': M('Driving on snow', 'surface', 'race', 12, 11025, 'Tyres crunching through snow', 'medium', true),
  'ON_WASTE.RAW': M('Driving on rough ground', 'surface', 'race', 13, 11025, 'Off-road / wasteland rumble', 'medium', true),
  'BRAKES.RAW': M('Brakes', 'surface', 'race', 14, 11025, 'Brake squeal on tarmac', 'medium'),
  'BRK_SNOW.RAW': M('Brakes on snow', 'surface', 'race', 15, 11025, 'Braking on snow (restarted, never stacked)', 'medium'),
  'SKID.RAW': M('Skid', 'surface', 'race', 16, 11025, 'Tyre skid / slide', 'medium', true),
  'PICKUPM.RAW': M('Money pickup', 'pickup', 'race', 17, 11025, 'Money pick-up (blue; README) - byte-identical to PICKUPN', 'high'),
  'PICKUPN.RAW': M('Nitro pickup', 'pickup', 'race', 18, 11025, 'Nitro pick-up (red; README) - byte-identical to PICKUPM', 'high'),
  'POS1.RAW': M('Position 1st', 'result', 'race', 19, 11025, 'Finishing-position sting for 1st place (crowd + tone)', 'medium'),
  'POS2.RAW': M('Position 2nd', 'result', 'race', 20, 11025, 'Finishing-position sting, 2nd', 'medium'),
  'POS3.RAW': M('Position 3rd', 'result', 'race', 21, 11025, 'Finishing-position sting, 3rd', 'medium'),
  'POS4.RAW': M('Position 4th', 'result', 'race', 22, 11025, 'Finishing-position sting, 4th', 'medium'),
  'POS5.RAW': M('Position 5th', 'result', 'race', 23, 11025, 'Finishing-position sting, 5th', 'medium'),
  'POS6.RAW': M('Position 6th', 'result', 'race', 24, 11025, 'Finishing-position sting, 6th', 'medium'),
  'POS7.RAW': M('Position 7th', 'result', 'race', 25, 11025, 'Finishing-position sting, 7th (voiced, speech-like formants)', 'medium'),
  'POS8.RAW': M('Position 8th', 'result', 'race', 26, 11025, 'Finishing-position sting, last place', 'medium'),
  'WARNING.RAW': M('Warning', 'ui', 'race', 27, 11025, 'Warning tone (rising sweep then steady); played from race-end/lap logic', 'medium'),
  // ---- shop set (slots 3..30, 22050 Hz) ----
  'TYRE1.RAW': M('Tyre 1', 'shop-tyres', 'shop', 3, 22050, 'Tyre upgrade animation 1 (bald patched tyre)', 'high'),
  'TYRE2.RAW': M('Tyre 2', 'shop-tyres', 'shop', 4, 22050, 'Tyre upgrade animation 2', 'high'),
  'TYRE3.RAW': M('Tyre 3', 'shop-tyres', 'shop', 5, 22050, 'Tyre upgrade animation 3', 'high'),
  'TYRE4.RAW': M('Tyre 4', 'shop-tyres', 'shop', 6, 22050, 'Tyre upgrade animation 4 ("good grip")', 'high'),
  'PASSBY.RAW': M('Pass-by', 'shop-brakes', 'shop', 7, 22050, 'Car driving past (brakes level-1 animation, frame 1)', 'high'),
  'HEAVBRK.RAW': M('Heavy braking', 'shop-brakes', 'shop', 8, 22050, 'Long heavy brake squeal (brakes level-1 frame 13, level-2 frame 16)', 'high'),
  'CARTOON.RAW': M('Cartoon crash', 'shop-brakes', 'shop', 9, 22050, 'Comic crash / flying-off effect (brakes level-2 animation, frame 1)', 'high'),
  'PARTS.RAW': M('Falling parts', 'shop-brakes', 'shop', 10, 22050, 'Debris / parts clattering (brakes level-2 animation, frame 29)', 'high'),
  'SHRT1.RAW': M('Crash 1', 'shop-brakes', 'shop', 11, 22050, 'Short crash (brakes level-3 animation, frame 10)', 'high'),
  'SHRT2.RAW': M('Crash 2', 'shop-brakes', 'shop', 12, 22050, 'Short crash variant (brakes level-4 animation, frame 11)', 'high'),
  'LRGSHAT.RAW': M('Large shatter', 'shop-brakes', 'shop', 13, 22050, 'Barrier / glass smash (brakes level-4 animation, frame 13)', 'high'),
  'OOOEEE.RAW': M('Oooeee', 'shop-brakes', 'shop', 14, 22050, 'Rising "ooo-eee" voice/whistle as the driver is catapulted out (brakes level-4, frame 15)', 'high'),
  'ENGINE1.RAW': M('Engine 1', 'engine', 'shop', 15, 22050, 'Engine upgrade 1 (1.3 l diesel) rev, started on anim frame 1', 'high', true),
  'ENGINE2.RAW': M('Engine 2', 'engine', 'shop', 16, 22050, 'Engine upgrade 2 (2.0 l) rev', 'high', true),
  'ENGINE3.RAW': M('Engine 3', 'engine', 'shop', 17, 22050, 'Engine upgrade 3 (6-cyl supercharged) rev', 'high', true),
  'ENGINE4.RAW': M('Engine 4', 'engine', 'shop', 18, 22050, 'Engine upgrade 4 (straight-8) rev', 'high', true),
  'FRRRP.RAW': M('Frrrp', 'engine', 'shop', 19, 22050, 'Backfire / splutter at frame 19 of engine animation 1', 'high'),
  'SQUEAK3.RAW': M('Squeak 3', 'shop-mechanic', 'shop', 20, 22050, 'Squeak (mechanic animation 1)', 'high'),
  'SQUEAK2.RAW': M('Squeak 2', 'shop-mechanic', 'shop', 21, 22050, 'Squeak (mechanic animation 1)', 'high'),
  'SPANNER.RAW': M('Spanner', 'shop-mechanic', 'shop', 22, 22050, 'Spanner clank (mechanic animations 2 and 4)', 'high'),
  'SPANNER2.RAW': M('Spanner 2', 'shop-mechanic', 'shop', 23, 22050, 'Spanner clank variant (mechanic animation 3)', 'high'),
  'RATCHET.RAW': M('Ratchet', 'shop-mechanic', 'shop', 24, 22050, 'Ratchet wrench (mechanic animation 4)', 'high'),
  'SNORE.RAW': M('Snore', 'shop-pitcrew', 'shop', 25, 22050, 'Snoring crewman (pit-crew animation 1, "tea break" crew)', 'high'),
  'DR_SHRT1.RAW': M('Wheel gun', 'shop-pitcrew', 'shop', 26, 22050, 'Short air-wrench burst (pit-crew animations 2 and 3)', 'high'),
  'TAKE.RAW': M('Take', 'shop-pitcrew', 'shop', 28, 22050, 'Pit-crew action sound (pit-crew animation 4, frames 16/21)', 'high'),
  'SUPER.RAW': M('Super', 'shop-pitcrew', 'shop', 29, 22050, 'Pit-crew action sound (pit-crew animation 4, frames 1/18/28)', 'high'),
  'THUD.RAW': M('Thud', 'shop-pitcrew', 'shop', 30, 22050, 'Heavy thud (pit-crew animation 4, frames 36/40)', 'high'),
  // ---- present on disk but not referenced by NITRO.EXE ----
  'AMBER.RAW': M('Amber light (unused)', 'countdown', 'unused', null, 11025, 'Harmonic chime; probably an amber start-light beep that was replaced by reusing LIGHT1', 'low'),
  'BRAKES2.RAW': M('Brakes 2 (unused)', 'surface', 'unused', null, 11025, 'Shorter variant of BRAKES', 'low'),
  'CAMERA.RAW': M('Camera (unused)', 'ui', 'unused', null, 11025, 'Shutter clicks followed by a tone (flash/whine)', 'low'),
  'DR_SHRT2.RAW': M('Wheel gun 2 (unused)', 'shop-pitcrew', 'unused', null, 22050, 'Variant of DR_SHRT1 (shop slot 27 is empty in the table)', 'low'),
  'SKIDSNOW.RAW': M('Skid on snow (unused)', 'surface', 'unused', null, 11025, 'Snow skid variant', 'low'),
  'MENU.RAW': M('MENU.RAW (unused)', 'ui', 'unused', null, 11025, 'Root-level file, not referenced by any shipped program (idles at 0x7F)', 'low'),
  'TEST.RAW': M('Sound test', 'ui', 'setup', null, 11025, 'HMI SOS setup "DigitalTest" sample (SSETP.INI / SETUP.INI: DigitalTest = test.raw)', 'medium'),
};

/** Look up metadata by file name or path (case-insensitive). Unknown files get a generic entry. */
export function sfxMeta(name) {
  const base = String(name).split(/[\\/]/).pop().toUpperCase();
  return SFX_META[base] || M(base, 'unknown', 'unused', null, 11025, 'Unknown raw PCM', 'low');
}

/** The sample rate the game plays a file at (11025 or 22050). */
export function sfxRate(name) {
  return sfxMeta(name).rate;
}
