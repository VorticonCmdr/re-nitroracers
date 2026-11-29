# Animations (`ANIMS/*.AN_`) — DeluxePaint Animation LPF

Legend as in every document ([FINDINGS.md](../FINDINGS.md#status-and-legend)): **[V]** verified, **[I]** inferred, **[G]** guess.

## Status and confidence

| | |
|---|---|
| Verified | Structure and decoding of all 24 files (every record decodes exactly; see "Verification"); usage (EXE strings, shop texts); shop SFX triggers and their frame numbering (disassembly of 0x1c225, 0x11120, 0x11199, 0x21f39); frame delay = `60 div fps` |
| Inferred | Why the anims use only half the palette; the shop tick rate (and so the real playback speed) |
| Unused | `TITLE.AN_` (never referenced); the loop-delta record of every file (the game re-opens the animation instead) |
| Corrected | An earlier version assumed that trigger frame numbers are 0-based. The disassembly shows they are **1-based** (see [Playback in the shop](#playback-in-the-shop)) |

Implementation: [`src/formats/lpf.js`](../../src/formats/lpf.js) (runtime, browser + Node, no deps).
Tools: `tools/anims/verify-lpf.mjs` (full check), `tools/anims/stats.mjs` (bboxes, timing),
`tools/anims/dump-png.mjs` (contact sheets into `extracted/anims-png/`, visual check only).

`*.AN_` = Nitro LZSS ([compression.md](compression.md)) around a standard DeluxePaint Animation
"large page file" (`.ANM`). All files: 320x200, 256 colours, RunSkipDump compression, one palette.

## File layout (all integers little-endian)

```
0x000  header, 128 bytes (below)
0x080  colour cycles: 16 x 8 bytes
0x100  palette: 256 x 4 bytes  B, G, R, 0   (8-bit components, full 0..255; 4th byte always 0)
0x500  large-page (LP) table: 256 x 6 bytes {u16 baseRecord, u16 nRecords, u16 nBytes}; first nLps used, rest 0
0xB00  large page 0; large page p starts at 0xB00 + p*0x10000. Last page is not padded (file ends at its data end).
```

### Header

| Off | Type | Name | Value in these files |
|---:|---|---|---|
| 0 | char[4] | id | `"LPF "` |
| 4 | u16 | maxLps | 256 |
| 6 | u16 | nLps | 1..26 (number of large pages used) |
| 8 | u32 | nRecords | frames + 1 (includes the loop-delta record) |
| 12 | u16 | maxRecsPerLp | 256 |
| 14 | u16 | lpfTableOffset | 0x500 |
| 16 | char[4] | contentType | `"ANIM"` |
| 20 | u16 | width | 320 |
| 22 | u16 | height | 200 |
| 24 | u8 | variant | 0 |
| 25 | u8 | version | 0 |
| 26 | u8 | hasLastDelta | 1 in all files |
| 27 | u8 | lastDeltaValid | 1, except 0 in BRAKES4, ENGINE3, MECHANI2, MECHANI3, PITCREW3, TYRE4 |
| 28 | u8 | pixelType | 0 (256-colour) |
| 29 | u8 | compressionType | 1 (RunSkipDump) |
| 30 | u8 | otherRecsPerFrm | 0 |
| 31 | u8 | bitmapType | 1 (320x200) |
| 32 | u8[32] | recordTypes | all 0 |
| 64 | u32 | nFrames | == nRecords (DPaint counts the loop delta too) |
| 68 | u16 | framesPerSecond | 10..70, see table |
| 70 | u16[29] | pad | all 0 |

### Colour cycles (0x80, 16 entries of `u16 count, u16 rate, u16 flags, u8 low, u8 high`)

All files have the DPaint default ranges 16–31, 32–47, 96–111, 144–159 (CONTROL: 0–127 instead of 16–31)
with **rate 0 and flags 0 = inactive**. No colour cycling is used. `parseLpf` returns them in `cycles`
and the (always empty) active subset in `activeCycles`.

### Large page

```
+0  u16 baseRecord        (copy of the table entry; verified equal)
+2  u16 nRecords
+4  u16 nBytes            (sum of the record sizes)
+6  u16 nBytesContinuation  always 0: no record spans two pages
+8  u16 recordSize[nRecords]
    record data, back to back, unpadded (sizes can be odd); size 0 = "frame unchanged"
```

Pages are stored in arbitrary physical order (e.g. TITLE page 0 holds records 4..12, page 2 records 0..3),
so locate record *r* via the table (`baseRecord <= r < baseRecord+nRecords`). Every record 0..nRecords-1 is
in exactly one page (verified).

### Record

```
+0 u8  id     always 0x42 'B'
+1 u8  flags  always 0   (if non-zero, the u16 at +2 is a length of extra data to skip, padded to even)
+2 u16        always 1 here (ignored when flags == 0)
+4    RunSkipDump stream, to the end of the record
```

### RunSkipDump (applied in place to the previous frame, 64000 bytes, row-major)

Read a byte `cnt`:

| cnt | meaning |
|---|---|
| 0x01..0x7F | **dump**: copy the next `cnt` bytes |
| 0x00 | **run**: `u8 n, u8 colour` → `n` pixels of colour |
| 0x81..0xFF | **skip** `cnt & 0x7F` pixels |
| 0x80 | long op, read `u16 w`: |
| … w = 0 | **stop** (end of frame) |
| … 0x0001..0x7FFF | skip `w` pixels |
| … 0x8000..0xBFFF | dump `w & 0x3FFF` bytes |
| … 0xC000..0xFFFF | run of `w & 0x3FFF` pixels, colour = next byte |

Verified: every stream ends with the stop opcode exactly at the record end and never writes past
pixel 64000 (some streams stop earlier — the remaining pixels are unchanged).

### Frames, loop delta, keyframes

* Record 0 is drawn onto a zero-filled screen (it covers the full screen); records 1..n-1 are deltas
  against the previous frame. **There are no other keyframes.**
* The last record (`nRecords-1`) is the DPaint *loop delta*: applied to the last real frame it yields
  frame 0 again. Displayable frames = `nRecords - 1` (`parseLpf().frameCount`).
  Verified: in 23/24 files the loop delta reproduces frame 0 bit-exactly — including 5 of the 6 files
  flagged `lastDeltaValid = 0`; only BRAKES4 (flag 0) is really invalid (1385 px differ). The player uses
  the loop delta only when `lastDeltaValid = 1`, otherwise it clears and redraws record 0. The game itself never applies it: it
  re-opens the file at the end of each loop (see [Playback in the shop](#playback-in-the-shop)).
* No palette records, no other record types, one palette per file (each of the 24 palettes is different).

## Decoder API (`src/formats/lpf.js`)

```js
isLpf(bytes) -> boolean
parseLpf(bytes) -> { bytes, header, width, height, frameCount, fps, duration, palette /*Uint8Array(768) RGB*/,
                     cycles, activeCycles, hasLastDelta, lastDeltaValid, keyframes /*[0]*/, pages, records }
applyRunSkipDump(src, start, length, fb) -> { consumed, pixels }   // throws on overrun / missing stop
applyRecord(anim, recordIndex, fb)
createLpfPlayer(anim, { snapshotInterval = 0, useLoopDelta = true }) -> player
  player.decodeNext(fb) -> frameIndex   // next frame in place, wraps after the last
  player.seek(n, fb)    -> n            // forward: decodes on; backward: nearest snapshot or replay from 0
  player.reset(fb), player.frame, player.frameCount, player.snapshotCount, player.decodeAll()
indexedToRgba(fb, palette, out?) -> Uint8ClampedArray(width*height*4)
```

Performance (Node 25, Apple Silicon, `tools/anims/stats.mjs`): decodeNext 5–62 µs/frame for the shop
animations, 34 µs TITLE, 205 µs GAMEWON (worst; mostly full-screen records up to 32 KB); `indexedToRgba`
≈150 µs/frame; LZSS of GAMEWON.AN_ 5.7 ms; parse < 0.4 ms. Seek: cold seek to TITLE frame 200 = 9 ms;
backwards without snapshots replays from 0 (≤ 9 ms); with `snapshotInterval: 16` ≈ 0.15 ms (12 snapshots
× 64000 bytes for TITLE).

## Per-file table

Frames = displayable frames (excluding the loop delta). Duration = frames / header fps.
Box = union bounding box of non-black pixels (x0,y0,x1,y1).
Colours = palette indices actually used.

| File | Frames | fps | Duration | .AN_ bytes | Decompressed | Box | Indices | Depicts |
|---|---:|---:|---:|---:|---:|---|---|---|
| TITLE | 201 | 70 | 2.87 s | 1 124 559 | 1 601 634 | full screen | 0–255 | "Torc Interactive" logo: letters fly in around a glass sphere on a blue/purple gradient. **Not referenced by NITRO.EXE** (game shows `PICTURES/TORCLOGO.LB_` instead), so unused |
| GAMEWON | 51 | 10 | 5.1 s | 1 113 677 | 1 692 938 | full screen | 0–191 | driver in helmet raising a "1st" trophy (flash-lit), camera zooms to the trophy plaque, ends on a "1st" wood-panel card. Loaded together with `pictures\congratu.lb_` (championship won) |
| DONE | 38 | 12 | 3.17 s | 137 172 | 196 874 | 200x137 + grey | 0–127 | hand flips a hanging "OPEN" sign to "CLOSED" — shop exit ("Done") button |
| CONTROL | 11 | 10 | 1.1 s | 105 664 | 118 667 | 290x149 | 129–255 | keyboard + "PRO PAD" joypad + "NA" logo wobbling — controls config screen (`pictures\control.lb_`) |
| PITCREW1 | 41 | 18 | 2.28 s | 22 170 | 29 387 | 201x139 | 0–127 | pit stop, a single slow crewman (shop: "tea break" crew) |
| PITCREW2 | 21 | 10 | 2.1 s | 34 277 | 39 182 | 201x140 | 0–127 | pit stop, small crew in yellow |
| PITCREW3 | 40 | 30 | 1.33 s | 73 809 | 130 658 | 204x139 | 0–126 | pit stop, full crew in white/blue |
| PITCREW4 | 41 | 10 | 4.1 s | 172 001 | 197 418 | 201x139 | 0–127 | pit stop, crew motion-blurred into speckles (super-fast crew; the speckles are in the source art, present in frame 0) |
| MECHANI1 | 25 | 10 | 2.5 s | 29 023 | 37 919 | 103x79 | 0–126 | hand hitting a nut with a yellow mallet (inexperienced kid) |
| MECHANI2 | 20 | 10 | 2.0 s | 29 412 | 41 426 | (full, dark bg) | 0–108 | hand turning a screwdriver into a nut |
| MECHANI3 | 15 | 10 | 1.5 s | 41 807 | 57 420 | (full, dark bg) | 0–98 | hand turning a ring/open spanner on a nut |
| MECHANI4 | 7 | 16 | 0.44 s | 24 114 | 34 498 | (full, dark bg) | 0–88 | hand working a socket ratchet |
| ENGINE1 | 21 | 10 | 2.1 s | 41 422 | 46 720 | 98x42 | 0–126 | small 4-cylinder engine (1.3 l diesel), light sweep |
| ENGINE2 | 20 | 20 | 1.0 s | 96 659 | 131 467 | 98x69 | 0–127 | 2.0 l engine |
| ENGINE3 | 20 | 14 | 1.43 s | 141 135 | 195 408 | 106x90 | 0–126 | 6-cylinder supercharged |
| ENGINE4 | 20 | 16 | 1.25 s | 158 418 | 197 687 | 125x97 | 0–127 | straight-8 with intake trumpets |
| BRAKES1 | 33 | 10 | 3.3 s | 53 105 | 66 718 | 201x139 | 0–127 | car fails to stop, smashes through the "STOP DANGER" barrier and flies off |
| BRAKES2 | 37 | 10 | 3.7 s | 93 791 | 132 189 | 201x135 | 0–127 | car crashes into the barrier, damaged |
| BRAKES3 | 25 | 10 | 2.5 s | 36 503 | 47 113 | 200x135 | 0–127 | car stops cleanly before the barrier |
| BRAKES4 | 27 | 10 | 2.7 s | 24 786 | 33 964 | 201x138 | 0–127 | car stops dead, driver (green) is catapulted out ("last thing through your head is the window") |
| TYRE1 | 50 | 15 | 3.33 s | 201 757 | 329 537 | 201x139 | 0–126 | bald, patched (X) tyre rotating over a green grid |
| TYRE2 | 25 | 15 | 1.67 s | 119 670 | 197 111 | 201x139 | 0–126 | treaded tyre rotating |
| TYRE3 | 25 | 15 | 1.67 s | 110 119 | 193 959 | 201x139 | 0–126 | better tyre rotating |
| TYRE4 | 25 | 15 | 1.67 s | 130 093 | 195 179 | 201x139 | 0–126 | "GOOD GRIP" racing tyre rotating |

## Usage in the game

Verified from NITRO.EXE strings: one table lists
`anims\pitcrew1..4, mechani1..4, engine1..4, brakes1..4, tyre1..4, done.an_` followed by
`sprites\pitcrew, mechanic, engine, brakes, tyre, done.sp_` — the **shop** (`pictures\shop.lb_`) has six
categories, and `<category><level>` is the preview animation for upgrade level 1–4 (cheapest → best).
The 4×4 descriptions in `LANGUAGE/SHOPENG.TXT` match the pictures exactly (pit crew, mechanic, engine,
brakes, tyres; e.g. engine 1 "1.3 Liter diesel, 4 cylinder", brakes 1 "get ready to bail out when that cliff appears").
`anims\control.an_` is next to `pictures\control.lb_`/`sprites\control.sp_` (controls screen),
`anims\gamewon.an_` next to `pictures\congratu.lb_`. `title.an_` does not occur in the EXE.

Shop animations only use palette indices 0–127 and draw inside a 201x139 box at the top left of the
320x200 canvas (outside it the files hold index 0, or index 12 in MECHANI2–4); DONE's sign sits in a 199x137
box on a grey (index 54) surround. CONTROL uses only 129–255 (plus 0/1 and four stray low indices). **[G]**: the
game loads only the anim's half of the palette so the other half stays free for the 640x480 screen it is
composited onto. **[V]** The shop's per-tick routine blits the anim (`call 0x140ce` at 0x1c378) with width 200 and height
138 (`mov edx, 0xc8` / `mov ebx, 0x8a`) to a screen offset taken from the 4-entry table 0x51fc3, indexed by the **level**:
offsets 0xe891, 0xe963, 0x25d11, 0x25de3 = (17, 93), (227, 93), (17, 242), (227, 242) at 640 bytes per row, a 2x2 grid that matches
the four 201x139 upgrade pictures of the shop panel sprites (**[I]** for the screen layout).

### Playback in the shop

**[V]** for the code (shop tick function 0x1c225, around 0x1c240), **[I]** where marked.

The animation interface is three small routines:

* **open** `0x11120(anim)`: stores the file pointer, sets the current record (word 0x8d8c2) to **0**, converts the palette, and sets
  the frames-left counter 0x8d5c0 to `nRecords - hasLastDelta` (header bytes +8 and +0x1a), i.e. the number of displayable frames.
  It also sets the delay 0x8d8ce = `[0x8d8d0] div fps` with the constant `[0x8d8d0] = 60` and fps = header byte +0x44. **It does not
  decode anything.**
* **next** `0x11199`: decodes the current record (`0x111ec`, RunSkipDump onto the frame buffer), then increments the current record and
  decrements frames-left. It returns 1 when frames-left reaches 0, i.e. right after the last displayable frame. The loop-delta record
  is never applied.

The shop tick: a counter (0x77340) is incremented; once it reaches the delay, the **frame counter 0x77334 is incremented first**, the
counter is cleared, and `0x11199` decodes the next record (with 320 stored to 0x9039e first). When it reports the end (and the play-once
flag 0x7730c is clear) the shop calls `0x11120` again (at 0x1c2b8) and sets the frame counter back to 0. Then the frame is blitted and
`0x21f39(level, category, frame counter)` runs. The trigger is called only on ticks that decoded a frame. Selecting an item also calls
`0x11120` and sets the frame counter to 0 (for example at 0x1b1c3).

So the frame counter is 1 while record 0 is shown, 2 while record 1 is shown, and so on: **trigger frame N fires when record N-1, the
N-th frame, is drawn (1-based)**. On the tick that draws the last frame the counter is reset to 0 before the trigger runs, and no trigger
uses frame 0. Examples: frame 1 sounds start every loop on the first picture; BRAKES4 frames 11/13/15 (SHRT2, LRGSHAT, OOOEEE) fall on
records 10/12/14. (An earlier version of this section assumed 0-based numbering because the inside of 0x11120 had not been traced.)

The header fps (table) is DPaint's per-file speed; DPaint's maximum is 70 (= VGA retrace rate), which TITLE uses ("as fast as possible").
The shop advances one frame every `60 div fps` ticks (at least every tick), so with a 60 Hz tick the game plays each animation at its
header speed. The tick rate itself was not traced **[I]**.

### SFX triggers

**[V]** disassembly of 0x21f39 and table 0x1a96d. Frame numbers below are 1-based (see above).

`0x21f39(eax = level 0..3, edx = category 0..4, ebx = frame)` is a chain of
`cmp category / cmp level / cmp frame → play(slot, 22050)`; slots resolve through the shop sound bank
(0x55706). A second routine (0x222d0) plays one slot per (category, level) from the 5x4-byte table at
0x1a96d **once, when the item is selected** (frame counter reset to 0): engine 2–4 → slots 16–18
(ENGINE2–4), tyres 1–4 → slots 3–6 (TYRE1–4); all other entries are 0.

| Animation | Frame → sound |
|---|---|
| PITCREW1 | 1 SNORE |
| PITCREW2, PITCREW3 | 1 DR_SHRT1 |
| PITCREW4 | 1 SUPER, 16 TAKE, 18 SUPER, 21 TAKE, 28 SUPER, 36 THUD, 40 THUD |
| MECHANI1 | 13 SQUEAK3, 18 SQUEAK3, 23 SQUEAK2 |
| MECHANI2 | 5 SPANNER, 10 SPANNER |
| MECHANI3 | 13 SPANNER2 |
| MECHANI4 | 1 RATCHET, 5 SPANNER |
| ENGINE1 | 1 ENGINE1, 19 FRRRP |
| ENGINE2–4 | on select: ENGINE2–4 |
| BRAKES1 | 1 PASSBY, 13 HEAVBRK |
| BRAKES2 | 1 CARTOON, 16 HEAVBRK, 29 PARTS |
| BRAKES3 | 10 SHRT1 |
| BRAKES4 | 11 SHRT2, 13 LRGSHAT, 15 OOOEEE |
| TYRE1–4 | on select: TYRE1–4 |

Frame-1 sounds repeat on every loop (the counter restarts, and frame 1 is the first picture of each loop); the on-select sounds play once.
DONE, CONTROL, GAMEWON and TITLE have no frame-triggered sounds (DONE.RAW is the menu-set "done"
jingle; CAMERA.RAW, which would suit GAMEWON's flash frames, is not referenced by the EXE at all).

## Verification

`node tools/anims/verify-lpf.mjs` (reads the original `game/NITRO/ANIMS/*.AN_`, LZSS + LPF in memory):

* LP table entries == in-page headers; record sizes add up to `nBytes` in every page; every record
  present exactly once; `nBytesContinuation` = 0 everywhere.
* all 863 records: id 0x42, flags 0; RunSkipDump consumes exactly the record and ends with the stop
  opcode; no write beyond 64000 px.
* loop delta → frame 0 bit-exact in 23 files (BRAKES4 excepted, flagged invalid).
* player: 2+ full loops via `decodeNext` and 40 random `seek`s per file match a straight linear decode.
* visual: contact sheets of all 24 (sampled frames, `tools/anims/dump-png.mjs`) inspected — clean, no
  smearing or drift (the loop-delta check also proves no error accumulates over a full cycle).
