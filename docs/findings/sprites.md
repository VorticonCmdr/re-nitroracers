# Sprites (`SPRITES/*.SP_`, `CAR2CAR.DA_`)

Code: [`src/formats/sprite.js`](../../src/formats/sprite.js) (decoder),
[`src/formats/sprite-meta.js`](../../src/formats/sprite-meta.js) (per-file semantics / palette),
[`src/formats/collision.js`](../../src/formats/collision.js) (`CAR2CAR.DA_`).
Verification tools: `tools/sprites/` (`node tools/sprites/verify.mjs [--sheets]`, `survey.mjs`, `palrank.mjs`, `render.mjs`, `rows.mjs`);
they write PNGs to `extracted/sprites-check/` (gitignored).

Legend (the same in every document, see [FINDINGS.md](../FINDINGS.md#status-and-legend)): **verified** or **[V]** = checked by program on
every file and/or by looking at rendered output, or read in the EXE; **[I]** inferred = strong evidence but not confirmed in the EXE;
**[G]** guess = plausible.

## Status and confidence

| | |
|---|---|
| Verified | Both sprite layouts (87/87 files), transparent index 0, palette pairing for every file, the 8 liveries, the heading convention, CARDD/CARnn frame arithmetic (from the EXE), `CAR2CAR.DA_` format |
| Inferred | What CARDD's non-driving frame sets show in play, crowd animation grouping, `CAR2CAR.DA_` zone meaning (2 front, 3 rear), which pickup crate is which |
| Open | See [Unknowns](#unknowns) |
| Corrected | Heading 0 faces **south**, not north as an earlier version said; with it the zone values swapped to 2 = front, 3 = rear. The code constants in `sprite-meta.js` and `collision.js` still carry the old wording, see [Known decoder issues](#known-decoder-issues) |

## Format (verified, 87/87 files)

```
frame:     u16 width, u16 height, u16 hotX, u16 hotY, u8 pixels[width*height]   (row-major palette indices)
'table':   u16 count; u32 offset[count] (relative to end of table, offset[0]=0); frames      — 77 files
'sequence': frames back to back, no header                                               — 10 files
```

`parseSprites` tries the table first (offsets must tile the file exactly), then the sequence (must end exactly
at EOF). Both checks are strict, so no file is ambiguous. Hot spot is always ≈ (w/2, h/2).

**Transparent index = 0** for every file (verified visually: index 0 surrounds every car, crowd and pickup;
UI panels are opaque rectangles anyway).

## Palette rules

Sprites carry no palette. Track palettes (`TRACKS/TRACKnn.LB_` CMAP) are split (verified, all 30 tracks):

| Range | Content |
|---|---|
| 0–111 | track-specific scenery colours |
| 112–127 | placeholders — one flat colour (green or white) in every track CMAP; **overwritten at run time** (**[I]**): 112–120 = in-game HUD font (`INGAME.FN_`), 123/125/127 = start-light lamps (`TRAFnn`) |
| 128–191 | identical in all 30 tracks (64/64 entries) — the shared "sprite" range |
| 192–255 | identical in all tracks except 1–2 entries |

Rules (verified by rendering + `palrank.mjs`, which scores every candidate CMAP by colour smoothness of
adjacent sprite pixels):

* **Cars, `PICKUPS`, `PITMEN`** use only 129–191 → any track CMAP gives the identical result (default `TRACK01`;
  `CARnn` default `TRACKnn`).
* **`CROWDnn`, `TRAFnn`** use 0–127 → `TRACKS/TRACKnn.LB_` (for CROWD the matching track is the unique best of
  83 candidates for all 30 files; TRAF checked visually — other tracks give garbage).
  `TRAFnn` files are the same picture remapped into each track palette (index sets differ per file).
* **Shop panels** (`PITCREW MECHANIC ENGINE BRAKES TYRE DONE`) use 128–255 → `PICTURES/SHOP.LB_`
  (`CONTROL.LB_` has the same upper half and scores identically).
* `CONTROL.SP_` → `PICTURES/CONTROL.LB_`; `NAMES.SP_` → `PICTURES/NAMES.LB_`; `RACEP.SP_` → `PICTURES/RACE_P.LB_`
  (`OVER_P`, `NETPIC` equivalent). All verified visually and each is the unique best score.
* `HANDLING.SP_` — no CMAP fits well (best `NEARLY.LB_`, still noisy); the file is not referenced by NITRO.EXE (**[G]**: unused leftover).

**Car colours are not palette remaps**: each of the 8 liveries is stored as separate frames (verified).

The EXE loads `sprites\cardd.sp_` plus one of a table `car03 car04 car08 … car29` (strings from 0x86610 in
NITRO.EXE, per-track pointer table 0x856a4), `crowd01..30`, `traf%02d` (template `traf00.sp_`), `pitmen`, `pickups`, `racep`, the shop panel
set, `control`, `names`. `handling.sp_` does not occur.

## Frame grouping

### Headings

**[V]** (corrected, see the status box).
32-step turntables: frame k faces **down the screen (south) for k = 0** and turns **clockwise on screen** by 11.25° per
step: 0 = S, 8 = W, 16 = N, 24 = E (compass bearing = 180° + k × 11.25°). Evidence:
* the art: in livery 2 ("red with flames") the flames are painted on the bonnet (see the `RACEP` front view, which also
  shows livery 1's blue stripes are *bonnet* stripes). In CARDD frame 0x7C + 0 the flames are at the bottom, in 0x7C + 8 at the left;
* MOTION/DEFAULT.GRD: heading 0 moves along (0, +1) = down, 8 = left, 16 = up, 24 = right (docs/findings/tracks.md §2);
* the EXE start-grid headings put the cars' bonnets along their direction of travel (tracks.md §2);
* `CAR2CAR.DA_` mask k overlays the car frame for heading k exactly (checked in the viewer's overlay).

An earlier version of this note said "k × 11.25° clockwise from north" (it read the bonnet stripes as rear stripes);
the rotation sense was right, the origin was off by 180°. `HEADINGS.start` in `sprite-meta.js` still says
'north (up)'. Cars are drawn in a slight 3/4 perspective, so the N and S frames differ.

### Liveries

**[V]**
8 liveries in this order everywhere (`CARnn`, `CARDD`, `RACEP`): white/blue, red with flames, white/red
("Mobil"), yellow/blue, yellow/white, blue, black, white/silver.

### CARnn tilted cars

`CARnn.SP_`: layout **[V]**, meaning of the variants **[I]** (the EXE picks them on DATA layer-0 zones painted on ramps and banking, see [tracks.md](tracks.md#layer-0-car-look-and-steering-zone)).
`frames = 8 liveries × V × 32`, V = frames/256 ∈ {1,2,3,4}: `frame = livery*V*32 + variant*32 + heading`.
The V variants are the same car seen with different pitch/roll (e.g. CAR04: flat, nose-up, strongly tilted
showing the side, slightly tilted): the car on that track's ramps, banking and bridges. `nn` = track
number (**[V]**: the EXE's per-track table 0x856a4 names them; only those 14 tracks have one).

### CARDD frame layout

`CARDD.SP_`: period **[V]**, segment meanings **[I]**.
2152 = 8 liveries × 269. Within each livery (boundaries identical in all 8, checked via frame sizes):

| Frames | Content |
|---|---|
| 0–16 | half turn, 17 frames = headings 0–16 (S → W → N); 17–31 are drawn mirrored (EXE "third state", frames 0 + heading) |
| 17–48 | full 32-heading turntable (EXE: frames 0x11 + heading, "another state") |
| 49–123 | 75-frame crash / roll-over tumble animation (car flips onto roof and back) |
| 124–140 | second 17-frame half turn — **normal driving** (EXE: frame 0x7C + heading, headings 17–31 = horizontal mirror of 32 − heading; verified visually: the mirrored E half matches the stored W half) |
| 141–172, 173–204, 205–236, 237–268 | four more 32-heading turntables (slightly different perspective/height). EXE: the 0x8D… and 0xCD… sets are used on DATA plane-0 codes 16 and 17 (exe.md §4.1) |

### Others
* `CROWDnn`, `PITMEN`: animated objects = runs of consecutive equal-sized frames (`sizeRuns()`; **[I]**;
  two objects of identical size stored consecutively would merge).
* `PICKUPS`: 2 × 24 (blue crate, red crate); each: frames 0–4 grow from a dot, then spin (verified visually). The README says red = nitro and blue = money, so the blue crate is presumably money (**[I]**; the pickup code 0x2d658 plays PICKUPM / PICKUPN, which are byte-identical).
* `TRAFnn`: 1 frame 132×60, start-light gantry with 8 lamps (verified visually).
* Shop panels (6 files, 20 frames each, same layout): 0–11 = six buttons PIT CREW / MECHANIC / ENGINE / BRAKES /
  TYRES / DONE, each normal then highlighted; 12–15 = four 201×139 upgrade pictures for that page; 16–19 =
  YES, YES, NO, NO small buttons (verified visually).
* `CONTROL`: 0–4 PLAYER 1/2/3, CONFIG, DONE normal (red); 5–9 highlighted (yellow).
* `NAMES`: PLAYER 1–3 normal (red), then selected (magenta). `RACEP`: front view of each livery.

## Per-file table

Generated from the decoders (`frames`, size ranges) + `spriteMeta()`.

| File | Layout | Frames | W × H range | Category | Grouping | Palette |
|---|---|---:|---|---|---|---|
| BRAKES.SP_ | sequence | 20 | 59–201 x 23–139 | shop-ui |  | PICTURES/SHOP.LB_ |
| CAR03.SP_ | table | 256 | 14–38 x 13–25 | cars | 1 variants | TRACKS/TRACK03.LB_ |
| CAR04.SP_ | table | 1024 | 16–38 x 12–30 | cars | 4 variants | TRACKS/TRACK04.LB_ |
| CAR08.SP_ | table | 512 | 14–39 x 13–29 | cars | 2 variants | TRACKS/TRACK08.LB_ |
| CAR09.SP_ | table | 1024 | 14–39 x 13–30 | cars | 4 variants | TRACKS/TRACK09.LB_ |
| CAR12.SP_ | table | 512 | 15–39 x 13–27 | cars | 2 variants | TRACKS/TRACK12.LB_ |
| CAR13.SP_ | table | 512 | 14–39 x 13–27 | cars | 2 variants | TRACKS/TRACK13.LB_ |
| CAR15.SP_ | table | 1024 | 15–39 x 13–31 | cars | 4 variants | TRACKS/TRACK15.LB_ |
| CAR16.SP_ | table | 768 | 14–38 x 13–30 | cars | 3 variants | TRACKS/TRACK16.LB_ |
| CAR17.SP_ | table | 768 | 14–39 x 13–30 | cars | 3 variants | TRACKS/TRACK17.LB_ |
| CAR19.SP_ | table | 512 | 14–38 x 12–31 | cars | 2 variants | TRACKS/TRACK19.LB_ |
| CAR20.SP_ | table | 1024 | 14–39 x 12–30 | cars | 4 variants | TRACKS/TRACK20.LB_ |
| CAR24.SP_ | table | 1024 | 14–39 x 12–31 | cars | 4 variants | TRACKS/TRACK24.LB_ |
| CAR26.SP_ | table | 1024 | 14–39 x 13–28 | cars | 4 variants | TRACKS/TRACK26.LB_ |
| CAR29.SP_ | table | 1024 | 14–39 x 13–28 | cars | 4 variants | TRACKS/TRACK29.LB_ |
| CARDD.SP_ | table | 2152 | 14–39 x 10–31 | cars |  | TRACKS/TRACK01.LB_ |
| CONTROL.SP_ | sequence | 10 | 197–600 x 46–116 | menu-ui |  | PICTURES/CONTROL.LB_ |
| CROWD01.SP_ | table | 16 | 84–104 x 16–16 | crowd | 2 runs | TRACKS/TRACK01.LB_ |
| CROWD02.SP_ | table | 99 | 20–144 x 16–132 | crowd | 9 runs | TRACKS/TRACK02.LB_ |
| CROWD03.SP_ | table | 96 | 12–192 x 8–124 | crowd | 12 runs | TRACKS/TRACK03.LB_ |
| CROWD04.SP_ | table | 117 | 16–60 x 13–43 | crowd | 13 runs | TRACKS/TRACK04.LB_ |
| CROWD05.SP_ | table | 152 | 4–68 x 10–59 | crowd | 18 runs | TRACKS/TRACK05.LB_ |
| CROWD06.SP_ | table | 112 | 12–68 x 21–101 | crowd | 14 runs | TRACKS/TRACK06.LB_ |
| CROWD07.SP_ | table | 152 | 12–68 x 12–44 | crowd | 19 runs | TRACKS/TRACK07.LB_ |
| CROWD08.SP_ | table | 96 | 8–68 x 16–73 | crowd | 10 runs | TRACKS/TRACK08.LB_ |
| CROWD09.SP_ | table | 112 | 12–112 x 8–74 | crowd | 14 runs | TRACKS/TRACK09.LB_ |
| CROWD10.SP_ | table | 112 | 12–112 x 8–74 | crowd | 14 runs | TRACKS/TRACK10.LB_ |
| CROWD11.SP_ | table | 70 | 20–124 x 6–38 | crowd | 10 runs | TRACKS/TRACK11.LB_ |
| CROWD12.SP_ | table | 119 | 8–104 x 12–39 | crowd | 17 runs | TRACKS/TRACK12.LB_ |
| CROWD13.SP_ | table | 70 | 16–72 x 6–29 | crowd | 10 runs | TRACKS/TRACK13.LB_ |
| CROWD14.SP_ | table | 114 | 8–96 x 13–47 | crowd | 19 runs | TRACKS/TRACK14.LB_ |
| CROWD15.SP_ | table | 77 | 24–64 x 16–36 | crowd | 11 runs | TRACKS/TRACK15.LB_ |
| CROWD16.SP_ | table | 91 | 12–80 x 10–50 | crowd | 13 runs | TRACKS/TRACK16.LB_ |
| CROWD17.SP_ | table | 91 | 8–56 x 10–63 | crowd | 13 runs | TRACKS/TRACK17.LB_ |
| CROWD18.SP_ | table | 30 | 132–132 x 100–100 | crowd | 1 runs | TRACKS/TRACK18.LB_ |
| CROWD19.SP_ | table | 84 | 8–116 x 6–118 | crowd | 12 runs | TRACKS/TRACK19.LB_ |
| CROWD20.SP_ | table | 7 | 16–16 x 16–16 | crowd | 1 runs | TRACKS/TRACK20.LB_ |
| CROWD21.SP_ | table | 70 | 12–60 x 16–49 | crowd | 10 runs | TRACKS/TRACK21.LB_ |
| CROWD22.SP_ | table | 84 | 8–28 x 13–76 | crowd | 11 runs | TRACKS/TRACK22.LB_ |
| CROWD23.SP_ | table | 96 | 4–72 x 12–45 | crowd | 16 runs | TRACKS/TRACK23.LB_ |
| CROWD24.SP_ | table | 119 | 12–84 x 11–64 | crowd | 17 runs | TRACKS/TRACK24.LB_ |
| CROWD25.SP_ | table | 28 | 20–68 x 13–29 | crowd | 4 runs | TRACKS/TRACK25.LB_ |
| CROWD26.SP_ | table | 56 | 16–84 x 9–54 | crowd | 8 runs | TRACKS/TRACK26.LB_ |
| CROWD27.SP_ | table | 49 | 28–52 x 11–40 | crowd | 7 runs | TRACKS/TRACK27.LB_ |
| CROWD28.SP_ | table | 152 | 8–52 x 14–63 | crowd | 19 runs | TRACKS/TRACK28.LB_ |
| CROWD29.SP_ | table | 32 | 16–48 x 15–40 | crowd | 4 runs | TRACKS/TRACK29.LB_ |
| CROWD30.SP_ | table | 119 | 8–92 x 13–53 | crowd | 17 runs | TRACKS/TRACK30.LB_ |
| DONE.SP_ | sequence | 20 | 59–201 x 23–139 | shop-ui |  | PICTURES/SHOP.LB_ |
| ENGINE.SP_ | sequence | 20 | 59–201 x 23–139 | shop-ui |  | PICTURES/SHOP.LB_ |
| HANDLING.SP_ | sequence | 7 | 91–91 x 25–25 | unused |  | PICTURES/NEARLY.LB_ |
| MECHANIC.SP_ | sequence | 20 | 59–201 x 23–139 | shop-ui |  | PICTURES/SHOP.LB_ |
| NAMES.SP_ | sequence | 6 | 120–120 x 126–126 | menu-ui |  | PICTURES/NAMES.LB_ |
| PICKUPS.SP_ | table | 48 | 16–16 x 16–16 | pickups |  | TRACKS/TRACK01.LB_ |
| PITCREW.SP_ | sequence | 20 | 59–201 x 23–139 | shop-ui |  | PICTURES/SHOP.LB_ |
| PITMEN.SP_ | table | 268 | 20–24 x 9–20 | pitmen | 9 runs | TRACKS/TRACK01.LB_ |
| RACEP.SP_ | sequence | 8 | 87–87 x 96–96 | menu-ui |  | PICTURES/RACE_P.LB_ |
| TRAF01.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK01.LB_ |
| TRAF02.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK02.LB_ |
| TRAF03.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK03.LB_ |
| TRAF04.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK04.LB_ |
| TRAF05.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK05.LB_ |
| TRAF06.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK06.LB_ |
| TRAF07.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK07.LB_ |
| TRAF08.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK08.LB_ |
| TRAF09.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK09.LB_ |
| TRAF10.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK10.LB_ |
| TRAF11.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK11.LB_ |
| TRAF12.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK12.LB_ |
| TRAF13.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK13.LB_ |
| TRAF14.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK14.LB_ |
| TRAF15.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK15.LB_ |
| TRAF16.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK16.LB_ |
| TRAF17.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK17.LB_ |
| TRAF18.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK18.LB_ |
| TRAF19.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK19.LB_ |
| TRAF20.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK20.LB_ |
| TRAF21.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK21.LB_ |
| TRAF22.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK22.LB_ |
| TRAF23.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK23.LB_ |
| TRAF24.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK24.LB_ |
| TRAF25.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK25.LB_ |
| TRAF26.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK26.LB_ |
| TRAF27.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK27.LB_ |
| TRAF28.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK28.LB_ |
| TRAF29.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK29.LB_ |
| TRAF30.SP_ | table | 1 | 132–132 x 60–60 | traffic-lights |  | TRACKS/TRACK30.LB_ |
| TYRE.SP_ | sequence | 20 | 59–201 x 23–139 | shop-ui |  | PICTURES/SHOP.LB_ |

## CAR2CAR collision masks

`CAR2CAR.DA_`: format **[V]**, meaning **[I]**.

32 frames back to back: `u16 widthBytes, u16 height, u16 hotX (pixels), u16 hotY`, then `widthBytes*height`
bytes at **2 bpp, 4 px/byte, leftmost pixel in bits 7–6**. Mask k belongs to car heading k (0 = facing down the
screen, clockwise on screen; see Headings). Values: 0 outside, 1 body/sides (centre), **2 front, 3 rear** — **[I]**
from shapes over the car art: overlaid on CARDD 0x7C + k, value 2 covers the bonnet end and 3 the boot at every heading.
(This note previously said 2 = rear, 3 = front, from the wrong heading origin; `collision.js` `ZONES` still has that order.) Use: car-vs-car collision
zones (**[I]** from the name; the EXE loads it right after "Sound card found").

## Other `DATA/*.DA_`

All 30 files in `DATA/` are `TRACKnn.DA_` of exactly 96 000 bytes — none is sprite-like (verified). The only other
`.DA_` is `CAR2CAR.DA_`.

## Unknowns

The consolidated list for all topics is in [FINDINGS.md, "Open questions"](../FINDINGS.md#open-questions).

* What CARDD's frame 0–16 / 17–48 / 141–268 sets look like in play (EXE arithmetic known, see [exe.md, section 4.1](exe.md#41-sprites)).
* Exact run-time colours of palette entries 112–127 (HUD and start lights).
* Which pickup crate is which (README text suggests blue = money, red = nitro).
* How the game uses the `CAR2CAR.DA_` zone values in a collision.

## Known decoder issues

These are code issues, recorded here so the documentation does not contradict the code silently (state as of this writing):

* `sprite-meta.js` builds turntable segments as `{ start: 17, …, ...HEADINGS }`; `HEADINGS.start` ('north (up)') overwrites the
  numeric start, so CARDD turntables 1–5 and all CARnn groups get `start` = "0north (up)" etc. The sprite viewer rebuilds the
  starts from the (contiguous) counts; the decoder should spread HEADINGS first or rename that field. The string itself should
  read 'south (down)'.
* `collision.js` `ZONES` is `['outside', 'side', 'rear', 'front']`, the pre-correction order; by the corrected heading origin value 2
  is the front and 3 the rear.
