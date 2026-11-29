# Asset compression (`*_` files) — LZSS

Every one of the 500 LZSS files decodes to exactly its declared size, consumes its input exactly, and all structured
outputs are internally consistent (see "Verification"). The files are the same on the CD and in the installed copy `game/NITRO/`,
which the verifier reads.

Implementation: [`src/formats/lz.js`](../../src/formats/lz.js) (runtime, browser + Node).
Verifier: [`tools/verify-lz.mjs`](../../tools/verify-lz.mjs) (`npm run verify:lz`).

Legend as in every document ([FINDINGS.md](../FINDINGS.md#status-and-legend)): **[V]** verified, **[I]** inferred, **[G]** guess.

## Status and confidence

| | |
|---|---|
| Verified | Container and stream format; all 500 files decode to their declared size with 0 trailing bytes (re-run for this revision: 20,347,999 -> 37,346,997 bytes); no other file is compressed |
| Inferred | Nothing material |
| Open | The EXE's own decompressor (0x14a10, called by the loader 0x1cc20, see [exe.md, section 2](exe.md#2-screens-and-the-assets-they-use)) was not compared instruction by instruction; the black-box result is exact on every file |

## Which files

| Files | Format |
|---|---|
| every file whose extension ends in `_` (`.LB_ .AN_ .SP_ .FN_ .BI_ .DA_`), 500 files | this LZSS |
| `_INST16.EX_`, `_INST32I.EX_` (root) | **not** this format: InstallShield/Stirling Technologies compressed installer payload (starts `2a ab 79 d8`, then "Copyright (c) 1990-1995 Stirling Technologies") — irrelevant to the game |
| all other files (`.GRD .RAW .TXT .HMP .BNK .EXE` ...) | uncompressed (no file without `_` has a plausible LZSS header; checked by trial decode over all 116 such files) |

Note `MOTION/T29_.GRD` has `_` in the *name*, not the extension — it is plain text.

## Container

```
offset 0   u32 LE   uncompressed size (exact output length)
offset 4   ...      LZSS bit stream, until the end of the file
```

No magic, no checksum, no padding: the stream ends exactly when `size` output bytes
have been produced and the last token has been consumed (0 trailing bytes in all 500 files;
unused high bits of the final flag byte are 0-padding and ignored).

## Stream (classic Haruhiko Okumura LZSS, 1989 parameters)

| Parameter | Value |
|---|---|
| ring buffer (window) size N | 4096 bytes |
| max match F | 18 |
| THRESHOLD | 2 (min match = 3) |
| initial ring contents | all `0x00` (**not** spaces as in Okumura's original LZSS.C) |
| initial write position r | `N - F` = `0xFEE` |
| flag byte bit order | LSB first, 8 tokens per flag byte |
| flag bit = 1 | literal: next byte copied to output and ring |
| flag bit = 0 | match: 2 bytes `b0 b1` |

Match decoding:

```
pos = b0 | ((b1 & 0xF0) << 4)     // 12-bit ABSOLUTE ring position (not a distance)
len = (b1 & 0x0F) + 3             // 3..18
repeat len times:
    c = ring[pos]; pos = (pos + 1) & 0xFFF
    out.push(c); ring[r] = c; r = (r + 1) & 0xFFF
```

Byte-by-byte copy, so overlapping matches (pos just behind r, run-length style) work naturally.
Matches may point at ring positions never written yet: they read `0x00` (the encoder uses this
for runs of zeros at the start of a file, e.g. the zero fields of an IFF BMHD).

Reference decoder (pseudo-C):

```c
size = u32le(src); ip = 4; r = 0xFEE; memset(ring, 0, 4096); flags = 0;
while (op < size) {
    if (((flags >>= 1) & 0x100) == 0) flags = src[ip++] | 0xFF00;
    if (flags & 1) { c = src[ip++]; out[op++] = c; ring[r++ & 0xFFF] = c; }
    else {
        b0 = src[ip++]; b1 = src[ip++];
        pos = b0 | ((b1 & 0xF0) << 4); len = (b1 & 0x0F) + 3;
        for (k = 0; k < len && op < size; k++) {
            c = ring[(pos + k) & 0xFFF]; out[op++] = c; ring[r++ & 0xFFF] = c;
        }
    }
}
```

## Worked example — `PICTURES/TITLE.LB_`

```
d2 1d 03 00             size = 0x00031DD2 = 204242
ff                      flags: 8 literals
46 4f 52 4d 00 03 1d ca "FORM" 00 03 1d ca        (FORM length 0x31DCA + 8 = 0x31DD2 ✓)
ff                      8 literals
49 4c 42 4d 42 4d 48 44 "ILBM" "BMHD"
be = 1011 1110b         LSB first: M L L L L L M L
eb f0                   M: pos 0xFEB len 3  -> 00 00 00   (unwritten ring = zeros; BMHD length hi bytes)
14 02 80 01 e0          L x5 -> 14 (BMHD length 0x14), 02 80 (width 640), 01 e0 (height 480)
ea f1                   M: pos 0xFEA len 4  -> 00 00 00 00 (x = 0, y = 0)
08                      L -> nPlanes = 8
```

## Verification (what was actually run)

`node tools/verify-lz.mjs` over `game/NITRO`:

* 500/500 files: output length == header size, decoder never runs out of input,
  **0 trailing bytes** left over in every file (strong evidence the token grammar is exactly right).
* 113 `.LB_` -> IFF `FORM`: FORM length + 8 == decompressed size, and walking the chunk list
  (with IFF even-padding) lands exactly on EOF for all 113 (chunks e.g. `BMHD CMAP DPPS CRNG×16 TINY BODY`).
* 24 `.AN_` -> `LPF ` / `ANIM`: for every large page (LP) the 8-byte page header repeats the LP
  table entry (base record, record count, byte count), the per-record sizes sum to the byte count,
  pages fit in the file, and the LPs tile record numbers 0..nRecords-1 with no gaps/overlaps.
* 87 `.SP_`, 5 `.FN_`, `CAR2CAR.DA_`: their frame tables/sequences tile the decompressed file exactly
  (see [sprites.md](sprites.md) and [fonts.md](fonts.md)) — independent confirmation for non-IFF data.
* Initial ring position: decoding `TITLE.LB_` with r0 = 0, 0xFED, 0xFEF or 0xFF0 instead of 0xFEE
  corrupts ~118 000 of 204 242 bytes and breaks the IFF chunk list; only 0xFEE works.
* Zero fill: 11 504 output bytes (across all files) come from never-written ring slots; with zero
  fill they produce valid structures (e.g. BMHD x/y origin = 0).
* `isCompressed()` content-only heuristic: 500 true positives, 0 false negatives, 0 false positives over
  all 616 files.
* Browser: an early check fetched `TITLE.LB_` from the installed directory, decoded it to 204 242 bytes and sniffed
  "IFF ILBM 640x480x8" (headless Chrome, dev and preview servers). The viewer now reads the same file from the CD image
  (`src/app/data.js` `readAsset` decompresses every `*_` file with `lz.js`).

Not compared instruction by instruction with the EXE's own decompressor at 0x14a10 (the black-box analysis was conclusive).

## Statistics

| | |
|---|---|
| files | 500 |
| compressed total | 20 347 999 bytes |
| decompressed total | 37 346 997 bytes (35.6 MiB) |
| ratio | 54.5 % |
| tokens | 9 099 776 literals, 4 756 940 matches |
| match length histogram | 3: 2 067 261 · 4: 909 754 · 5: 459 878 · 6: 247 801 · 7: 149 035 · 8: 95 206 · 9: 71 849 · 10: 57 237 · 11: 48 083 · 12: 39 272 · 13: 33 478 · 14: 28 485 · 15: 23 821 · 16: 20 532 · 17: 18 150 · 18: 487 098 |

Performance: `ANIMS/GAMEWON.AN_` (1.1 MB -> 1.69 MB) decodes in ~8 ms in Node 25.

## API (`src/formats/lz.js`)

```js
import { decompress, isCompressed, uncompressedSize } from './src/formats/lz.js';
uncompressedSize(bytes)          // u32 header, -1 if < 4 bytes
isCompressed(bytes, name?)       // name (optional) must end in "_" and not be .EX_; + size plausibility
decompress(bytes, {strict=true}) // -> Uint8Array; strict: throw if input ends early (else return partial)
```
