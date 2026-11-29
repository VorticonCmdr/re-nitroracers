# Fonts (`FONTS/*.FN_`)

Code: [`src/formats/font.js`](../../src/formats/font.js) — `parseFont`, `layoutText`, `renderText`, `codeToChar`, `charToCode`.
Check: `node tools/sprites/verify.mjs` (renders sample text to `extracted/sprites-check/text_*.png`),
`tools/sprites/fontsurvey.mjs`, `tools/sprites/fontsheet.mjs NAME ramp|PALETTE`.

Legend as in every document ([FINDINGS.md](../FINDINGS.md#status-and-legend)): **[V]** verified, **[I]** inferred, **[G]** guess.

## Status and confidence

| | |
|---|---|
| Verified | Container layout (5/5 files), glyph counts, code page 850 charset, pictograms, which screen uses which font (EXE strings, [exe.md, section 2](exe.md#2-screens-and-the-assets-they-use)) |
| Inferred | Header bytes = space width and line height; metrics; that the game upper-cases ASCII a–z only; how colour numbers 1–4 become palette entries |
| Open | The runtime colour mapping; the colours of palette entries 112–120 used by `INGAME.FN_` |
| Unused | `INFO.FN_` is never referenced by NITRO.EXE (`tools/exe/refs.py`) |

## Format

**[V]** 5/5 files.

```
u8  spaceWidth     (header A)
u8  lineHeight     (header B)
u32 offset[256]    relative to byte 1026 (end of the table), offset[0] = 0, must tile the file
256 sprite frames  u16 w,h,hotX,hotY + w*h bytes; undefined characters are 0x0 frames (8 bytes)
```

| Font | A (space) | B (line) | Glyphs | Glyph h | Pixel values | Used by (EXE strings) |
|---|---:|---:|---:|---|---|---|
| INFO | 10 | 14 | 48 | 12–13 | 1 face, 2–4 shading | not referenced by NITRO.EXE (unused) |
| INGAME | 10 | 14 | 85 | 11–13 | absolute indices 112–120 | race HUD |
| MENU | 21 | 23 | 71 | 23 | 1 face, 2 outline | main/options/net menus |
| SHOP | 9 | 14 | 138 | 11–15 | 1 face, 2–4 RGB gauge, 8/9 icons, 135 tick | shop, race results |
| STANDARD | 6 | 8 | 64 | 7–8 | 1 face (178 only in junk glyph 255) | controls / names screens |

Header names: **A = width of a space** (**[I]**: equals the typical glyph advance — INFO/INGAME digit width 10,
SHOP 9, STANDARD 6; code 32 has no glyph in 4 fonts); **B = line height** (**[I]**: always ≥ the tallest
letter glyph, MENU 23 = glyph height 23).

## Metrics

**[I]**

* Advance = glyph width. Letter glyphs already contain blank side columns (INFO 44/47, MENU 39/41, SHOP 48/48,
  STANDARD 57/58 have an empty left column), so no extra spacing is needed; INGAME glyphs are tighter.
* Vertical placement: by hot spot (`hotY` ≈ h/2) — taller glyphs (`$`, `,`) then extend above/below evenly,
  as the generic hot-spot sprite blitter would draw them. `layoutText` puts glyph top at `lineTop + floor(B/2) − hotY`.
* Missing characters advance by A.

## Charset

**[V]**

Codes are **DOS code page 850**: MENU/SHOP contain accented capitals at 181 Á, 182 Â, 183 À, 199 Ã, 209 Ð,
210 Ê, 211 Ë, 212 È, 214 Í, 215 Î, 216 Ï, 222 Ì, 224 Ó, 226 Ô, 227 Ò, 229 Õ, 233 Ú, 234 Û, 235 Ù, 237 Ý and
157 Ø, 158 × — positions that are box-drawing in CP437 but letters in CP850. SHOP also has the lower-case
accented range 128–165 (ç ü é â ä à å ç ê ë è ï î ì Ä Å É æ Æ ô ö ò û ù Ö Ü … á í ó ú ñ Ñ) used by
`LANGUAGE/SHOP{FRE,GER,ITA,SPA}.TXT` (their high bytes 129–164 all have SHOP glyphs). The glyph art is
upper-case only; **no font has real lower-case letters**, so `layoutText` upper-cases by default. Note that a full
upper-case mapping is wrong for the shop texts: their accented bytes (ü é à …) have their own SHOP glyphs at 129–164, while
ASCII a–z (97–122) are gauge / alternate-digit pictograms in SHOP. So the game must upper-case **ASCII a–z only** and draw
the accented bytes as they are (**[I]**; the font viewer's default "Game case" does this; with it the five
SHOP*.TXT files need no missing glyph except a single '/' in SHOPFRE.TXT).

* INFO, STANDARD: plain ASCII 33–95 subset (no accents). MENU: digits, A–Z, `, - . : ; _` and accented capitals
  (no `!`/`?`). INGAME: ASCII 32–92 subset (no accents).
* Pictograms (verified visually): INGAME `!` (33) = "NITRO" label 46×11, `@` (64) = "MONEY" label 53×11,
  93–124 = 31×11 bar gauge in 32 fill levels, 125 = spanner icon. SHOP 0 = tick, 91/92 = red icons,
  93–96 and 110–122 = bar gauges, 97–109 = alternate digit set (97 symbol, 98–107 '0'–'9', 108, 109 ','),
  31 = arrow (also in INFO/STANDARD). STANDARD 255 = 173×35 almost empty frame (junk).
  Reach them with `layoutText(font, s, { upperCase: false })`.

## Colours

**[I]** and **[G]** as marked.

All fonts except INGAME store *colour numbers* 1–4, not palette indices: the backdrop pictures' entries 1–4
are unrelated colours (e.g. MAIN.LB_ 1 = dark green), while text on screen is red/yellow — so the game must map
value → colour at draw time (**[I]**; mechanism unknown: base + value or a lookup). MENU: 1 = face, 2 = outline.
INFO: 1 face, 2–4 three shading tones. SHOP: 1 = text, 2/3/4 = red/green/blue pixels in gauge glyphs.
INGAME uses palette entries 112–120, which every track CMAP leaves as one flat placeholder colour → set at run
time (**[I]**). `renderText(font, text, colours)` takes a `{value: [r,g,b]}` map or a 768-byte palette.
