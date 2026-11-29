// Heuristic "related assets" for the inspector: same track number across folders, same base name
// across ANIMS/SPRITES/SFX/PICTURES, CD-audio <-> MIDI, etc. Plug-ins can add more via viewer.related().
const trackNo = (a) => {
  let m;
  if ((m = /^TRACK(\d\d)M?$/.exec(a.base))) return m[1];
  if ((m = /^(?:PRE|CROWD|TRAF)(\d\d)$/.exec(a.base))) return m[1];
  if ((m = /^P_(\d\d)_\d\d$/.exec(a.base))) return m[1];
  if ((m = /^T(\d\d)_/.exec(a.base)) && a.dir === 'MOTION') return m[1];
  return null;
};
const stem = (base) => base.replace(/\d+$/, '').replace(/^MECHANI$/, 'MECHANIC');

export function relatedAssets(asset, disc) {
  if (asset.source !== 'iso') return [];
  const out = [];
  const seen = new Set([asset.id]);
  const push = (a, why) => { if (a && !seen.has(a.id)) { seen.add(a.id); out.push({ asset: a, why }); } };
  const n = trackNo(asset);
  if (n) {
    for (const a of disc.assets) {
      if (a.source !== 'iso' || a.cdOnly) continue;
      if (trackNo(a) === n && !(a.dir === 'PATHS' && asset.dir === 'PATHS')) push(a, `track ${n}`);
    }
    const paths = disc.assets.filter((a) => a.dir === 'PATHS' && trackNo(a) === n);
    if (paths.length && asset.dir !== 'PATHS') push(paths[0], `track ${n} · ${paths.length} AI paths`);
  }
  const s = stem(asset.base);
  if (s.length >= 3 && !n) {
    for (const a of disc.assets) {
      if (a.source !== 'iso' || a.cdOnly || a.dir === asset.dir && asset.dir !== 'ANIMS') continue;
      if (stem(a.base) === s && a.ext !== asset.ext) push(a, 'same name');
    }
    if (asset.dir === 'ANIMS') for (const a of disc.assets) if (a.dir === 'ANIMS' && stem(a.base) === s) push(a, 'same sequence');
  }
  return out.slice(0, 16);
}
