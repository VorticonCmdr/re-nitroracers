# Game structure: facts added while building the Game map

Scope: small facts established while building the **Game** category (`src/viewers/game/`) that are not
already in [exe.md](exe.md). Everything else (menus, modes, screens, shop, points and prizes, cheat, CD
codes) is documented in exe.md and is read live from `NITRO.EXE` by the plug-in
(`src/viewers/game/exe.js` is a browser port of `tools/exe/le.py`; it rebuilds the LE image with all 12,124
fixups and reads the tables at the exe.md addresses).

Labels as in every document ([FINDINGS.md](../FINDINGS.md#status-and-legend)): **[V]** verified, **[I]** inferred, **[G]** guess.
The summary of modes, ladders, points, prizes and the cheat is in [FINDINGS.md, "Game structure"](../FINDINGS.md#game-structure).

## Status and confidence

| | |
|---|---|
| Verified | CD code sets (table values and set arithmetic), shop and prize totals, laps per championship, the NEARLY text match, the unreferenced-file search |
| Inferred | That the disjoint code sets support "CD track = code + 1"; the design intent of the economy; NEARLY.LB_ being replaced by EASY.LB_ + text |
| Open | The money amount of a blue pickup; the code-to-track offset |

## CD audio codes: races and front end use disjoint sets that cover 1..15 exactly

- The 30 per-track race codes (table 0x52cc9) use **11 distinct values**: {1, 2, 5, 6, 7, 8, 9, 11, 12, 14, 15}.
  Each of them is used by 2 or 3 tracks. The Arcade list and the Management list each use all 11. **[V]**
- The front-end codes are {3 (game over), 4 (shop, race placings), 10 (splash screens and menus), 13 (game won)}. **[V]** (exe.md §6)
- The two sets do not overlap, and together they are exactly {1..15}: one code for each of the 15 music
  tracks (CD tracks 2..16). Track 17 "The End" (a 4.6 s sting) is never addressed. **[V]** for the set arithmetic.
- This supports the exe.md guess "CD track = code + 1" (15 codes ↔ 15 music tracks). It does not prove the offset. **[I]**

## Economy: the prize money can't buy the whole shop

- All 20 shop upgrades together cost **£600,000**: 5 categories × (10,000 + 20,000 + 40,000 + 50,000). **[V]** (from table 0x51fd3)
- A perfect 15-race management championship pays at most 15 × £20,000 = **£300,000** in prize money and scores 15 × 10 = 150 points. **[V]** (from tables 0x52bcd / 0x52bad)
- So prize money alone pays for at most half of the shop. The rest has to come from blue money pick-ups (amount not traced) or the NITROX cheat (£500,000). **[V]** for the arithmetic, **[I]** for the design intent.
- Laps per championship: 96 (Management list), 97 (Arcade list). **[V]**

## The NEARLY picture is the predecessor of the runtime text

- `PICTURES/NEARLY.LB_` (never referenced) has the not-won message painted into the picture: "you have finished the
  game but you didn't come first so no nice rendered ending for you! Try again!" (pictures.md).
- These are the same words as the EXE strings 0x5b770, 0x5b786, 0x5b799, 0x5b7af and 0x5b7c7 ("YOU HAVE FINISHED THE",
  "GAME BUT YOU DIDNT", "COME FIRST SO NO NICE", "RENDERED ENDING FOR YOU", "TRY AGAIN"). The shipped endings 0x280e9 /
  0x283e9 draw that text with MENU.FN_ over the text-free `EASY.LB_`. **[V]** for the match (visual + strings).
- So NEARLY.LB_ was most likely replaced by EASY.LB_ + runtime text. That also let the game show a second message
  ("…BUT NOT IN NORMAL OR HARD MODE…") for a win on EASY. **[I]**

## Unreferenced files: re-checked in the browser

The Unused page searches the `NITRO.EXE` bytes read from the CD (case-insensitive) for each file name at runtime:

- `title.an_`, `title.lb_`, `nearly.lb_`, `info.fn_`, `handling.sp_`, `t29_.grd`, `amber.raw`, `brakes2.raw`, `camera.raw`,
  `dr_shrt2.raw`, `skidsnow.raw`, `menu.raw`, `test.raw`, `test.hmi` and `test.hmp` have **0 matches**. **[V]**
- `cd_rom.drv` is found at **file offset 0x61e42**. There is no `SFX/CD_ROM.DRV` on the disc. **[V]**
