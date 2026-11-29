// Parse the "CD TRACK LISTING" section of Nitro Racers README.TXT (present at the CD root and in the
// installed directory, identical). Browser + Node.

/** Decode README bytes (DOS text) to a string. */
export const decodeReadme = (bytes) => new TextDecoder('latin1').decode(bytes);

/**
 * @param {string} text README.TXT contents
 * @returns {{ tracks: Array<{number:number,title:string,credits:string|null,isData:boolean}>,
 *            credits: { all:string|null, exceptions:Array<{title:string,by:string}> }, musicBy: string|null }}
 */
export function parseTrackListing(text) {
  text = text.replace(/\r/g, '');
  // The heading appears in the table of contents and as the section header; use the last occurrence
  // that is followed by numbered lines.
  const parts = text.split(/^\s*\d+\.\s*CD TRACK LISTING\s*$/m);
  const section = (parts.length > 1 ? parts[parts.length - 1] : text).split(/^-{20,}\s*\n\s*\d+\.\s/m)[0];
  const tracks = [];
  for (const m of section.matchAll(/^\s*(\d{1,2})[\t ]+(.+?)\s*$/gm)) {
    tracks.push({ number: +m[1], title: m[2], isData: /data track/i.test(m[2]), credits: null });
  }
  const all = section.match(/All tracks written by\s+(.+)/i)?.[1].trim() ?? null;
  const exceptions = [...section.matchAll(/Except\s+(.+?)\s+by\s+(.+)/gi)].map((m) => ({ title: m[1].trim(), by: m[2].trim() }));
  for (const t of tracks) if (!t.isData) t.credits = exceptions.find((x) => x.title.toLowerCase() === t.title.toLowerCase())?.by ?? all;
  const musicBy = text.match(/MUSIC & SFX\s*\n\s*(.+)/)?.[1].trim() ?? null;
  return { tracks, credits: { all, exceptions }, musicBy };
}
