// CUE sheet parser. Pure, browser + Node.
export const SECTOR_RAW = 2352;
export const SECTORS_PER_SECOND = 75;

export const msfToLba = (msf) => { const [m, s, f] = msf.split(':').map(Number); return (m * 60 + s) * 75 + f; };
export const lbaToMsf = (lba) =>
  [Math.floor(lba / 4500), Math.floor(lba / 75) % 60, lba % 75].map((n) => String(n).padStart(2, '0')).join(':');

const SECTOR_SIZES = { AUDIO: 2352, 'MODE1/2048': 2048, 'MODE1/2352': 2352, 'MODE2/2336': 2336, 'MODE2/2352': 2352, CDG: 2448 };

/**
 * Parse a cue sheet.
 * @param {string} text  cue contents
 * @param {number|Object<string,number>} [binSize] byte size of the (single) bin file, or {filename: size};
 *        needed to compute the last track's length (it ends at end of file).
 * @returns {{ files: string[], tracks: Array<{number:number,type:string,file:string,sectorSize:number,
 *   isAudio:boolean,indexes:Object<number,number>,pregapLba:number,startLba:number,endLba:number|null,
 *   lengthSectors:number|null,offset:number,length:number|null,startMSF:string,lengthMSF:string|null}>}}
 * startLba = INDEX 01, endLba exclusive = next track's INDEX 00 (or INDEX 01) in the same file, else end of file.
 * offset/length are byte positions inside the bin file. With no INDEX 00 in the cue (as in NITRO.cue)
 * any inter-track gap is part of the previous track's range.
 */
export function parseCue(text, binSize) {
  const files = [], tracks = [];
  let file = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let m;
    if ((m = line.match(/^FILE\s+(?:"([^"]+)"|(\S+))\s+(\S+)/i))) { file = m[1] ?? m[2]; files.push(file); }
    else if ((m = line.match(/^TRACK\s+(\d+)\s+(\S+)/i))) {
      const type = m[2].toUpperCase();
      tracks.push({ number: +m[1], type, file, sectorSize: SECTOR_SIZES[type] ?? 2352, isAudio: type === 'AUDIO', indexes: {} });
    } else if ((m = line.match(/^INDEX\s+(\d+)\s+(\d+:\d+:\d+)/i)) && tracks.length) tracks.at(-1).indexes[+m[1]] = msfToLba(m[2]);
    else if ((m = line.match(/^PREGAP\s+(\d+:\d+:\d+)/i)) && tracks.length) tracks.at(-1).pregapSectors = msfToLba(m[2]);
  }
  tracks.forEach((t, i) => {
    t.startLba = t.indexes[1] ?? t.indexes[0];
    t.pregapLba = t.indexes[0] ?? t.startLba;
    const next = tracks[i + 1];
    const size = typeof binSize === 'number' ? binSize : binSize?.[t.file];
    if (next && next.file === t.file) t.endLba = next.indexes[0] ?? next.indexes[1];
    else t.endLba = size != null ? Math.floor(size / t.sectorSize) : null; // all sectors same size in single-mode bins
    t.lengthSectors = t.endLba != null ? t.endLba - t.startLba : null;
    t.offset = t.startLba * t.sectorSize;
    t.length = t.lengthSectors != null ? t.lengthSectors * t.sectorSize : null;
    t.startMSF = lbaToMsf(t.startLba);
    t.lengthMSF = t.lengthSectors != null ? lbaToMsf(t.lengthSectors) : null;
    t.durationSec = t.lengthSectors != null ? t.lengthSectors / 75 : null;
  });
  return { files, tracks };
}
