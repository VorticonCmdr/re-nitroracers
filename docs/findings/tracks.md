# Track anatomy

Viewer: the **Tracks** collection (`src/viewers/track/`) shows every item below as toggleable layers over the background, with a probe that decodes each value under the cursor.
Decoders: [`trackdata.js`](../../src/formats/trackdata.js) (DATA layers), [`path.js`](../../src/formats/path.js) (racing lines),
[`grd.js`](../../src/formats/grd.js) (MOTION tables), [`track.js`](../../src/formats/track.js) (file list per track, start grid
and other tables read from NITRO.EXE), [`iff.js`](../../src/formats/iff.js) (background and mask, see [pictures.md](pictures.md)).

Legend (the same in every document, see [FINDINGS.md](../FINDINGS.md#status-and-legend)): **[V] verified**: read in the NITRO.EXE code
(address given) and/or checked by running over all 30 tracks. **[I] inferred**: follows from the evidence but not proven. **[G] guess**.
NITRO.EXE addresses are linear addresses of the DOS/4GW LE image (as in [exe.md](exe.md); tools in `tools/exe/`).
That document covers the same loader from the EXE side.

## Status and confidence

| | |
|---|---|
| Verified | File set per track, coordinates and headings, mask codes, all 5 DATA layers, racing-line format and AI use, line schedule, MOTION slot selection, start grid, surface table |
| Inferred | Names of most surfaces, "ramps/slopes" for the tilted-car zones, line 7 = pit lane, Alcatraz gates |
| Open | See [section 9](#9-still-unknown) |
| Resolved disagreements | exe.md used to call layer 4 a level switch, to assign MOTION tables per path, and to list the start-grid records as unknown. The code readings below were adopted there too |

## Verification tools

All in `tools/tracks/`; all decode the original `game/NITRO` files:

| Script | What it does |
|---|---|
| `verify-tracks.mjs [--png]` | runs every decoder on all 30 tracks and cross-checks them against the tables read from NITRO.EXE (motion assignment, CARnn list, start grid, racing-line schedule). Prints per-track stats. `--png` renders composites (walls, checkpoints, finish line, pits, the 8 lines and the start grid) to `extracted/png/composite/Tnn.png` |
| `overlay.mjs <n> [dir] [--only=v,v] [--skip0]` | renders each DATA layer, the mask and the paths over the background, one colour per value |
| `bbox.py <n>` | prints count and pixel bounding box of every value in every DATA layer (needs `npm run extract`) |
| `masks.mjs` | histogram of mask values for all 30 tracks |
| `traf.mjs`, `cardd.mjs`, `titles.mjs` | identification aids (start lights, car frames, PRE title strips) |

## 1. Files that make up a track

**[V]** for track *nn*.

Loaded by the race-start code 0x23d61 and the race loader 0x28d9a (index = track-1 into the tables at 0x8553c ff.):

| Role | File | Notes |
|---|---|---|
| background | `TRACKS/TRACKnn.LB_` | 640x480 PBM. Its CMAP is the race palette (loaded last) |
| mask | `MASKS/TRACKnnM.LB_` | 640x480, one byte per pixel, occlusion/shadow codes (§3) |
| logic grid | `DATA/TRACKnn.DA_` | 5 layers of 160x120 cells (§4) |
| racing lines | `PATHS/P_nn_00..07.BI_` | 8 per track, for **all 30** tracks (an early note said odd tracks only; that was wrong). 109 of the 240 are empty stubs (§5) |
| steering tables | 8 x `MOTION/*.GRD` | slot *s* is used where DATA layer 0 = *s*. 18 non-default entries (§6) |
| car banks | `SPRITES/CARnn.SP_` | only tracks 3 4 8 9 12 13 15 16 17 19 20 24 26 29, exactly the tracks whose layer 0 uses values 1..4 (checked) |
| start lights | `SPRITES/TRAFnn.SP_` | 1 frame 132x60: the 8-lamp start-light gantry (rendered with the track palette, all lamps green) |
| crowd | `SPRITES/CROWDnn.SP_` | spectator animation |
| preview | `PICTURES/PREnn.LB_` | loading/selection screen with the track name |
| shared | `SPRITES/CARDD.SP_`, `PITMEN.SP_`, `PICKUPS.SP_`, `FONTS/INGAME.FN_`, `CAR2CAR.DA_` | same for every track |
| in NITRO.EXE | start grid, racing-line schedule, surface physics, laps, palette tint, CD track | §7, and exe.md §3 |

`DATA/` holds only `TRACK01..30.DA_` (30 files). `MASKS/` holds only `TRACK01M..30M.LB_`. `PATHS/` holds exactly
30 x 8 `P_tt_nn.BI_`. `MOTION/` holds 13 GRD files: DEFAULT plus 11 track-specific ones referenced by the EXE, and the
unreferenced `T29_.GRD`. The root `CAR2CAR.DA_` is the 2-bpp car collision masks (sprites.md / exe.md).

**Tracks do not come in pairs**: TRACK01 and TRACK02 (and every other pair) are completely different layouts, images and data.

`track.js` → `trackFiles(n)` returns this list with roles. `readExeTrackTables(exeBytes)` reads the EXE tables at runtime.

## 2. Coordinates and headings

**[V]**

Everything is in 640x480 track pixels. DATA cells are 4x4 px: the game samples layer *L* at pixel (x, y) as
`L[(y>>2)*160 + (x>>2)]`, using row-pointer table 0x84d9c and bounds 0..639 / 0..479 (e.g. 0x104af, 0x10530, 0x119a3).
Cars have 32 headings. Heading *h* moves along `GRD[h]`. With DEFAULT.GRD: h=0 is down the screen (0, 1), 8 left, 16 up and 24 right,
so headings run clockwise as seen on screen.

The car sprites agree with this. The game draws heading *h* with CARDD frame `0x7C + h` (h ≤ 16, mirrored for 17..31, §4 layer 0).
Rendered in the Track explorer, the grid cars point along their GRD vector: on Ultra 2000 (all grid headings 24 = right) the
"red with flames" livery has its flames at the right-hand end, and every grid row's pole car is the car furthest along that
direction. So frame `0x7C` (and frame 0 of each 32-frame turntable) shows the car **facing down the screen (south)**, and the rotation
is clockwise. **[V]** from the grid tables and the art, by eye. [sprites.md](sprites.md#headings) was corrected to the same convention
(an early version said north).

## 3. Masks

**[V]** for `MASKS/TRACKnnM.LB_`.

Read per sprite pixel by the car blitters 0x12c1d (car on the ground, car flag +0x48 = 1) and 0x12c88 (car on the upper level),
and by the skid-mark/shadow writer 0x136a6:

| Value | Ground-level car | Upper-level car (on a bridge) | Typical use |
|---|---|---|---|
| 0 | drawn | drawn | open track |
| 1..127 except 32 (33 almost everywhere. Track 17 uses 3, track 16 uses 8, track 9 has a few 3) | drawn with colour **+64** (shadow) | drawn with +64 | shadows, dark areas (Spooky's unlit arena, tunnels) |
| 32 | hidden | drawn with +64 | under a bridge, in its shadow (tracks 3, 8, 19, 29) |
| 128..254 (only 254 occurs) | hidden | drawn | bridge decks and other upper-level scenery |
| 255 | hidden | hidden | foreground scenery: tower tops, gantries, trees, roofs |

Colour +64 maps the sprite colours 128..191 to their darkened copy 192..255. Skid marks are not drawn where the mask is 255,
and for a ground-level car not where it is 32 or 254. Value sets per track: `tools/tracks/masks.mjs`. 23 of 30 masks contain
254 (bridge tracks and overpass scenery); 1, 2, 7, 8, 23, 24, 28 have none.

Viewer suggestion: render masks with a legend palette (0 transparent, 33 = translucent dark, 32 = blue, 254 = orange, 255 = white).

## 4. DATA layers

The 5 logic layers of `DATA/TRACKnn.DA_`. **[V]** for the layout; the meaning is marked per layer below.

96000 bytes = 5 x 19200 = 5 x (160x120). The pointers are set up in the loader at 0x28df3: layer 0 = +0, 1 = +0x4B00, 2 = +0x9600,
3 = +0xE100, 4 = +0x12C00. Each frame, for every car, the main loop at 0x24494 calls: layer-1 triggers 0x11995 → layer-3 walls 0x116a5 →
layer-4 0x11cd6 → AI/physics 0x18e7d → layer-2 level 0x104a1 → layer-0 sprite zone 0x10517.

### Layer 0 car look and steering zone

**[V]**
Handler 0x10517. Value *v* < 0x10 is stored in car+0xD5. Values ≥ 0x10 go to car+0xF0, and +0xD5 is set to 0.
* **0**: normal. The car sprite comes from CARDD, frame `0x7C + heading`, mirrored for headings 17..31.
* **1..4** (up to 15 would work): sprite from **CARnn**, frame `(v-1)*32 + heading`, and the car moves with **MOTION slot v**
  (table 0x51828 indexed by car+0xD5, read at 0x16f5d, 0x174f4 and others). Painted on ramps and banked sections: on Double Barrel they
  are the four bands across the bridge ramps. CARnn frames show the car tilted (looked at CAR04 banks 0..3), **[V]** for the mechanism,
  **[I]** for "ramps/slopes".
* **0x10 / 0x11**: CARDD frames `0x8D + heading` / `0xCD + heading`, plus 32 when `(x&8) xor (y&8)`, so the frame alternates in an 8-px
  checkerboard as the car drives. Painted over sand patches and bumpy ground (Spooky's sand beds, all of Palm Beach). The frames
  show the car body at slightly different heights, so this is suspension bounce on rough ground. **[V]** mechanism, **[I]** meaning.

### Layer 1 surface and triggers

**[V]**
Every frame the value at the car's centre is dispatched through the 256-entry jump table 0x8e7e1 (0x119d6):

| Value | Handler | Meaning |
|---|---|---|
| 1..15 | 0x11a06 | **surface type**: copies 5 bytes from 0x51024 + (v-1)*5 into the car (+0x9D, +0x9B, +0x7B, +0x16, +0x99). Skipped in one game mode (0x7735c = 1) |
| 0x80..0x83 | 0x11a4e.. | **pit stall 1..4**: if the stall is free and the car is not busy, the car enters it (pit-crew sequence) and the stall is marked occupied (0x8ed15+n) |
| 0x84 | 0x11b4e | **pit lane / leave stall**: frees the stall the car was in |
| 0xF6..0xFE | 0x11b62.. | **checkpoints 1..9**: counted only if car+0x43 equals this value, then +0x43 becomes v+1 and the split time is recorded |
| 0xFF | 0x11c67 | **start/finish line**: valid only after checkpoint 9 (car+0x43 = 0xFF). +0x43 is reset to 0xF6, the lap is counted (the ASCII laps-left digits at +0x33/+0x34 go down, laps per track in exe.md), and the lap time and best lap are updated |
| anything else (0, 0xF1 on Spooky, ...) | 0x11a04 | no effect |

Every track has exactly the 10 checkpoint/finish values F6..FF, painted as bars across the track. Pit stalls exist on 15 tracks
(1 2 4 10 11 14 21 22 23 25 26 27 28 30 with stalls 1..4, and track 24 with stalls 3 and 4 only).

Surface parameter table (EXE 0x51024). p3 is **top speed in %** ([V]: the speed cap is p3/100 x car+0x71 x 0.0625, at 0x16fef). p2 = 1 marks
off-road surfaces ([V] that it gates a heading/steering update at 0x17476; "off-road" is [I]). p0, p1 and p4 multiply car upgrade
stats (p0 x car+0x9E at 0x17585, p1 x car+0x9C at 0x1736e: grip/acceleration-like, [I]). Names come from where the values are painted:

| v | p0 p1 p2 p3 p4 | Name | Where (tracks) |
|---|---|---|---|
| 1 | 12 6 1 65 0 | grass/verge [G] | 4 7 14 21 22 27 |
| 2 | 12 6 1 50 5 | rough infield [G] | 1 5 10 11 25 |
| 3 | 12 6 1 20 20 | sand/gravel trap [I] (Spooky's sand beds) | 1 4 10 11 25 |
| 4 | 16 4 1 50 0 | dirt [G] | 24 |
| 5 | 12 5 1 70 0 | snow/soft ground [G] (Snowdrift fields) | 13 15 19 21 22 23 26 28 |
| 6 | 10 4 0 80 0 | road variant [G] | 10 11 12 19 22 23 26 28 |
| 7 | 6 4 0 90 0 | fast road [I] (the only surface on Ultra 2000/5000) | 6 18 |
| 8 | 8 4 0 80 0 | **tarmac, the standard road** [I] | 23 tracks |
| 9 | 6 4 0 80 0 | road variant (Chernobyl's tubes) [G] | 2 3 4 5 7 9 20 23 30 |
| 10 | 2 3 0 80 0 | low-grip road [G] | 5 15 21 |
| 11 | 4 4 0 75 0 | road (the only surface on Chosugoi) [G] | 29 |
| 12 | 64 5 0 54 27 | toxic waste [I] (Chernobyl's green pools) | 9 |
| 13 | 6 6 1 40 0 | deep snow [I] | 13 30 |
| 14 | 1 4 0 60 0 | ? (a single cell) | 26 |
| 15 | 32 4 1 80 0 | ice [I] (Snowdrift's frozen ponds, Ice Baby) | 13 30 |

### Layer 2 height level

**[V]**
Handler 0x104a1: `v == 3` → keep the previous value (car+0x45). Then `v == 0` → ground (car+0x30 = 0, car+0x48 = 1). Anything else (1, 2,
and 0x10/0x20 on Yellowstone) → **upper level** (+0x30 = 1, +0x48 = 0). Painted on bridge decks and their ramps. 3 marks the
crossing area, where a car keeps whichever level it came in on. Bridges exist on 3 4 8 9 12 13 15 16 17 19 20 24 26 29. This is exactly the set of tracks with a CARnn bank: every multi-level track also has tilted-car zones.
+0x30 selects the wall bit in layer 3, and +0x48 selects the mask rule in §3.

### Layer 3 walls and lap sectors

**[V]**
Handler 0x116a5. For each car the value is sampled at 6 probe points around it (offset tables 0x8ed1b/0x8ed9b/0x8ee1b/0x8ee9b
indexed by heading±1) and passed through jump table 0x8ebe1 (0x11510). The result *r* blocks the car if `r < 8`, and only
if `r & levelbit` (levelbit 1 on the ground, 2 upper). Values 4..7 are ignored for human cars (car+0x13 = 1, set for local and network players
at 0x250f5). The value under the car's centre also feeds race-progress tracking (0x19d95) when it is 0 or 0x10..0x3F.

| Value | Meaning |
|---|---|
| 3 | **wall at both levels**: everything off the track (about 7000 of 19200 cells everywhere) |
| 1 / 2 | wall only at ground level / only at upper level (around bridges) |
| 4..7 | the same, for computer cars only: invisible guide walls, e.g. the wedges at Spooky's barrier ends (7) |
| 8..0x0B | pit stall 1..4 gate: humans pass. A computer car passes only if it is in a pit stop or the stall flag is set, otherwise it is a wall |
| 0x0C..0x0F | pit stall 1..4 gate: wall while the stall flag is set (unless the car itself is pitting) |
| 0x10 | start-line sector (resets the car's sector, +0xD6 = 0xFF). 0 is also part of the start area |
| 0x11..0x1D | **lap sectors** in race order. Computer cars treat a step of more than ±1 sector as a wall, which keeps them from cutting across. Racing-line waypoints store `sector = value - 0x11` |
| 0x3C / 0x3D | wall when car+0x94 bit 7 is set / clear, humans exempt (Alcatraz only: gates, **[I]**) |
| other (0x3F on Alcatraz, ...) | no effect |

Path check: per track, 44..99 % of all waypoints lie exactly in the layer-3 cell `sector + 0x11`. Nearly all
the rest are within ±1 sector or in the 0/0x10 start area (`verify-tracks.mjs`). Rodeo (28) is a single sector 0x11.

### Layer 4 draw-level override

**[V]** for the code. The layer has no effect.
Handler 0x11cd6: `v == 2` → car+0x48 = 0, `v == 1` → car+0x48 = 1, anything else → unchanged. It runs **before** the layer-2 handler in the same
frame, and layer 2 unconditionally rewrites +0x48 (inside the same bounds), so the value never reaches the blitters
(blitters and the other readers of +0x48: 0x12c1d, 0x12cf2, 0x136b8, 0x13805, 0x13e79, 0x13f08). Only tracks 1 and 4 contain 1 (Spooky: along the
top walkway and the L-shaped barrier. Double Barrel: under the bridge). Everything else is 2. An early version of exe.md called this layer a
"level switch, 1 = go up, 2 = go down"; the code writes +0x48 (draw/mask flag), not the level +0x30, and exe.md now agrees
(re-checked: 0x11cd6 runs at 0x244a3, the layer-2 handler 0x104a1 at 0x244ad).

## 5. Racing lines

**[V]** for `PATHS/P_tt_nn.BI_`.

`s16 x, s16 y, s16 speed, s16 sector` records, terminated by `-1,-1,-1,-1` (no -1 occurs anywhere else).
AI routine 0x199bb: the car steers towards waypoint car+0xD8 (direction from atan table 0x80d9c). It advances when it is within
**64 px** of the waypoint **and** its current sector (+0xD7) equals `sector + 0x11` (sector 0x7F would skip the sector test, but is never used).
The target speed is `speed/100 x car top speed (+0x71) x 0.0625` (0x19cb1), and the car accelerates or brakes towards it (+0x6F).
At the terminator it wraps to waypoint 0, increments its lap counter +0xDF (mod 8) and **picks its next line** from a
per-track 8x8 schedule at EXE 0x80550: `line = schedule[track][car slot +0xD4][lap mod 8]`.
In other words, the 8 files are alternative racing lines that the computer cars rotate through lap by lap.
They are not one line per car.

* speed ∈ 12..108 (7429 of the 12 007 points are 100). sector ∈ 0..12.
* 109 files are empty (terminator only; re-counted over all 240 files). The schedule only references non-empty lines, except on 6 tracks (3, 4, 21, 22 → line 4;
  23, 25 → line 3), where the referenced line is empty. **[I]** For those, a car hits the terminator immediately and moves to the next lap's line.
* **Line 7 is the pit-lane line [I]**: on all 15 pit tracks it runs through the layer-1 pit-lane cells 0x84. Other lines do so only on
  tracks 4, 10, 11, 14, 25 and 30 (Spooky: along the top lane past the 4 stalls, with lower speeds of 30..50). On Chernobyl (no pits) it is an ordinary line.
* Three non-empty lines are never named by the schedule: `P_11_06`, `P_20_03` and `P_28_03` (`verify-tracks.mjs` prints the non-empty
  lines and the scheduled set per track).

## 6. MOTION tables

**[V]** for `MOTION/*.GRD`.

ASCII, 64 numbers → 32 (x, y) unit vectors, one per heading (parsed by 0x29738 into 8 fixed buffers 0x5cfcc.., pointer
table 0x51828). The movement code reads `table[car+0xD5][heading]`, so the **slot is selected by DATA layer 0**, not by the
racing-line index (an early version of exe.md §4.5 said per path; it now agrees). The 240-entry name table at 0x85bcc is laid out `[slot 0..7][track]`.
Slot 0 is always DEFAULT. Non-default slots (= `MOTION_OVERRIDES` in track.js, checked against the EXE strings):

| Track | Slot → file | Rotation of entry 0 vs DEFAULT |
|---|---|---|
| 4 Double Barrel | 1,2 → T04_01, 3,4 → T04_03 | -14°, +24° |
| 9 Chernobyl | 2,3 → T09_03, 4 → T09_04 | -13°, -3° |
| 13 Snowdrift | 1 → T13_01 | +6° |
| 24 Bombay Mix | 2 → T24_25, 3 → T24_12 | +14°, +2° |
| 26 Yellowstone | 1..4 → T26_03 | +11° |
| 29 Chosugoi | 1,2 → T29_01, 3 → T29_03, 4 → T29_04 | +10°, +10°, -14° |

Each table is DEFAULT rotated by a constant angle. It is used together with the tilted CARnn bank on the same layer-0 zone, so a car
on a diagonal ramp moves along the ramp's axis. **[I]** Note that tracks 3, 8, 12, 15, 16, 17, 19, 20 have CARnn banks but use DEFAULT for every slot.
`T29_.GRD` = T26_03 written with ',' as decimal separator (`-,191,\t,981,`). The EXE does not reference it. `decodeGRD` repairs it and sets `garbled`.
`T24_*.GRD` use spaces instead of tabs (hence the larger size). The values are the same kind.

## 7. Tables inside NITRO.EXE

**[V]**

Read at runtime by `readExeTrackTables(exeBytes)` (minimal LE page-map reader, so no fixups are needed. All values are range-checked, and it returns null for another build):

* **Start grid**: positions at 0x889aa (30 x 8 x `u16 x, u16 y`), headings at 0x88d6a (30 x 8 bytes). Per-track pointer tables 0x85794 / 0x8571c
  (the first entries point to 0x889aa / 0x88d6a, re-read with `le.py`) are consumed by 0x103e8 (sets car x/y +0x23/+0x25 by grid slot +0x12)
  and 0x1042c (heading +0x29). These are the 32- and 8-byte per-track records that early versions of exe.md listed as unknown.
  Slot 0 is pole. No grid position lies on a wall cell (their layer-3 values are all 0, 0x10 or a sector). `gridFor(n)` has a built-in copy for use without the EXE (checked equal).
* **Racing-line schedule**: 0x80550, 30 x 8 x 8 bytes (row = track-1).
* **Surface table**: 0x51024, 15 x 5 bytes (§4, layer 1).
* **MOTION names**: 240 strings `motion\*.grd` in `[slot][track]` order. **CARnn names**: `sprites\carNN.sp_` strings.
* Laps, CD track, palette tint: see exe.md §3 (not re-read here).

## 8. Per-track table

Theme = what the background image shows (looked at all 30, **[I]**). Names = as painted on PREnn (glyphs uncertain for 3, 11, 29; PRE21 clearly reads "MUD BATH", two words).
Surfaces = layer-1 values 1..15 present. Pits = number of stalls. L0 = non-zero layer-0 values. Lines = non-empty racing lines.
Sectors = number of layer-3 sector values ≥ 0x11. Grid = pole position (x, y, heading). Laps from exe.md.

| # | Name | Theme | Laps | Surfaces | Pits | Bridge | L0 | Lines | Sectors | Pole |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Spooky | dark indoor arena lit by spotlights, cacti, sand beds, tower | 6 | 2,3,8 | 4 | - | 0x10 | 01234567 | 9 | 69,270 h0 |
| 2 | Alcatraz | prison yard, concrete, big cage | 4 | 8,9 | 4 | - | - | 0127 | 9 | 69,240 h0 |
| 3 | U Benz | grey tarmac U-bends with an overpass | 6 | 8,9 | - | yes | 1 | 0123 | 10 | 146,161 h16 |
| 4 | Double Barrel | stadium oval with a crossover bridge, sand centre | 8 | 1,3,8,9 | 4 | yes | 1-4,0x10 | 01237 | 12 | 231,113 h7 |
| 5 | Arizona | desert, red rock arch | 6 | 2,8,9,10 | - | - | 0x10 | 01234 | 11 | 40,268 h0 |
| 6 | Ultra 2000 | futuristic neon platforms (purple/green) | 6 | 7 | - | - | - | 0123 | 11 | 352,41 h24 |
| 7 | Ring Piece | ring circuit round a central building | 15 | 1,8,9 | - | - | - | 012345 | 6 | 474,324 h20 |
| 8 | Jagged Edge | concrete and rock, long wall shadows | 6 | 8 | - | yes | 1,2 | 0123 | 11 | 271,27 h8 |
| 9 | Chernobyl | nuclear plant: tubes, cooling tanks, toxic pools | 6 | 8,9,12 | - | yes | 1-4,0x10 | 017 | 13 | 191,454 h8 |
| 10 | Palm Beach | dark sandy beach with palms (night) | 8 | 2,3,6 | 4 | - | 0x10 | 0123467 | 8 | 261,33 h8 |
| 11 | Kabutz | ochre desert with palms | 8 | 2,3,6 | 4 | - | 0x10 | 0123467 | 6 | 110,262 h2 |
| 12 | Collossus | ruins with a giant statue | 6 | 6,8 | - | yes | 1,2 | 012 | 8 | 447,277 h8 |
| 13 | Snowdrift | snow fields, frozen ponds ("DANGER SLOW") | 5 | 5,8,13,15 | - | yes | 1,2 | 0123 | 8 | 211,238 h8 |
| 14 | F1 Circuit | grass circuit with pit straight | 8 | 1,8 | 4 | - | 0x10 | 012347 | 8 | 284,88 h8 |
| 15 | Crossroads | tarmac crossings, trees | 6 | 5,8,10 | - | yes | 1-4,0x10 | 01 | 8 | 181,140 h8 |
| 16 | Psychodelia | tarmac with painted arrows/blocks | 6 | 8 | - | yes | 1-3 | 0123 | 11 | 393,56 h9 |
| 17 | Down Town | city at night (blue) | 6 | 8 | - | yes | 1-3 | 0123 | 7 | 50,172 h16 |
| 18 | Ultra 5000 | futuristic platforms (blue/green) | 6 | 7 | - | - | - | 0123 | 12 | 34,318 h16 |
| 19 | Old McDonald | farm, mud and fields | 5 | 5,6 | - | yes | 2 | 01 | 12 | 33,292 h0 |
| 20 | Scrap Yard | junkyard | 6 | 8,9 | - | yes | 1-4 | 0123 | 8 | 160,247 h17 |
| 21 | Mud Bath | brown mud circuit, trees | 6 | 1,5,8,10 | 4 | - | - | 01237 | 11 | 195,136 h18 |
| 22 | Daisy Derby | dirt/grass with grandstand | 6 | 1,5,6,8 | 4 | - | 0x10 | 0127 | 9 | 555,258 h0 |
| 23 | Lucky Clover | four-leaf-clover stadium | 6 | 5,6,8,9 | 4 | - | 0x10 | 0127 | 12 | 371,432 h23 |
| 24 | Bombay Mix | dirt and tarmac with stands | 7 | 4,8 | 2 | yes | 1-4,0x10 | 01237 | 10 | 583,260 h0 |
| 25 | New Forest | pine forest | 6 | 2,3,8 | 4 | - | 0x10 | 0127 | 9 | 230,82 h8 |
| 26 | Yellowstone | park with pines, log bridge | 6 | 5,6,8,14 | 4 | yes | 1-4,0x10 | 0127 | 9 | 453,228 h1 |
| 27 | Big Top | circus tent (blue/purple) | 7 | 1,8 | 4 | - | - | 0127 | 9 | 129,269 h30 |
| 28 | Rodeo | dirt arena with numbered pens | 6 | 5,6,8 | 4 | - | 0x10 | 01237 | 1 | 243,82 h2 |
| 29 | Chosugoi | wooden boardwalks, multi-level | 6 | 11 | - | yes | 1-4 | 012 | 12 | 363,413 h24 |
| 30 | Ice Baby | ice rink ("ICE BABY" painted) | 4 | 9,13,15 | 4 | - | 0x10 | 017 | 13 | 245,67 h8 |

## 9. Still unknown

The consolidated list for all topics is in [FINDINGS.md, "Open questions"](../FINDINGS.md#open-questions).

* Exact physical meaning of surface parameters p0, p1, p4 (grip / acceleration / bump?), and the names of surfaces 1, 2, 4, 6, 9, 10, 11, 14.
* What sets car+0x94 bit 7 (Alcatraz conditional walls 0x3C/0x3D) and the exact semantics of the pit-stall flags as seen by layer-3 gates 8..0x0F.
* What the progress routine 0x19d95 does with sectors (race position ranking is assumed).
* Whether layer 4 has any effect in the network/other branch of the main loop (0x244b9 skips both handlers).
* How a car picks its car slot +0xD4 for the schedule (probably the grid/AI index).
* The PRE title glyphs of tracks 3, 11 and 29 ("U Benz", "Kabutz", "Chosugoi").
* Where the start sequence (0x2668d) draws the TRAFnn gantry on screen. The Track explorer centres it on the finish line and labels that placement as illustrative.
* Which livery each grid slot gets. The explorer assumes livery = grid slot (slot 0 = white/blue).
* Surface 5 ("snow / soft ground") is painted on Old McDonald, Mud Bath, Daisy Derby and Rodeo as well as the snow tracks, so "soft ground" fits it better than "snow". Only 13 (deep snow) and 15 (ice) are clearly winter surfaces.
