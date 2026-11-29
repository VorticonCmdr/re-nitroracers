// Convenience entry: open the Nitro Racers CD image (cue + bin) from any byte source.
import { parseCue } from './cue.js';
import { openIso } from './iso9660.js';
import { parseTrackListing, decodeReadme } from './readme.js';
export * from './cue.js';
export * from './iso9660.js';
export * from './audio.js';
export * from './readme.js';
export * from './source.js';

/**
 * @param {{size:number,read:Function}} binSource
 * @param {string} cueText
 * @returns {Promise<{ cue, tracks, dataTrack, audioTracks, iso, titles }>}
 */
export async function openCd(binSource, cueText) {
  const cue = parseCue(cueText, binSource.size);
  const dataTrack = cue.tracks.find((t) => !t.isAudio);
  const iso = dataTrack ? await openIso(binSource, { startLba: dataTrack.startLba, sectorSize: dataTrack.sectorSize === 2048 ? 2048 : undefined }) : null;
  let listing = null;
  if (iso && (await iso.stat('README.TXT'))) listing = parseTrackListing(decodeReadme(await iso.readFile('README.TXT')));
  const audioTracks = cue.tracks.filter((t) => t.isAudio).map((t) => ({
    ...t, title: listing?.tracks.find((x) => x.number === t.number)?.title ?? null,
    credits: listing?.tracks.find((x) => x.number === t.number)?.credits ?? null,
  }));
  return { cue, tracks: cue.tracks, dataTrack, audioTracks, iso, listing };
}
