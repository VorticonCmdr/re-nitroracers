// Game data sources: CD image over HTTP (default), folder over HTTP (?src=folder), and a folder /
// CD image picked in the browser (chooser). Every source must decode to the same pixels.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir, tmpdir } from 'node:os'; import { join, resolve } from 'node:path';
import fs from 'node:fs';
const ROOT = resolve(import.meta.dirname, '..');
const PORT = 5224, URL0 = `http://localhost:${PORT}/game.html`;
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:PORT,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true, args:['--autoplay-policy=no-user-gesture-required'] });
const ctx=await browser.newContext({ viewport:{width:1200,height:800} });
await ctx.addInitScript(()=>{ try{ localStorage.setItem('nitroMenuMode','classic'); }catch(e){} });
const page=await ctx.newPage();
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
let fail=0; const ok=(name,cond,extra='')=>{ console.log((cond?'ok   ':'FAIL ')+name+(extra?'  '+extra:'')); if(!cond) fail++; };

const ready = want => page.waitForFunction(k=>{ const s=window.__source&&window.__source(); return s && s.kind===k && !document.getElementById('go').disabled; }, want, {timeout:30000});
// hash of what the engine decoded: the track preview, the TITLE picture and (after a short race) the frame buffer
const fingerprint = () => page.evaluate(async()=>{
  const h = d => { let x=2166136261>>>0; for(let i=0;i<d.length;i++){ x^=d[i]; x=Math.imul(x,16777619)>>>0; } return x.toString(16); };
  const ex=window.__ex, mem=()=>new Uint8Array(ex.memory.buffer);
  for(let i=0;i<400 && !ex.preview_w();i++) await new Promise(r=>setTimeout(r,25));
  const pw=ex.preview_w(), ph=ex.preview_h(), pp=ex.preview_ptr();
  const preview = h(mem().subarray(pp,pp+pw*ph*4));
  await window.__showScreen(window.__SCREEN.TITLE, []);
  const sw=ex.screen_w(), sh=ex.screen_h(), sp=ex.screen_ptr();
  const title = h(mem().subarray(sp,sp+sw*sh*4));
  return { preview:pw+'x'+ph+':'+preview, title:sw+'x'+sh+':'+title };
});
// load a track and run 3 simulated seconds: cars, sprites, paths and the EXE tables all come from the source
const raceProbe = async () => {
  await page.selectOption('#music','1');
  await page.click('#go');
  await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex' && window.__ex.car_count()>0,{timeout:30000});
  await page.waitForFunction(()=>window.__ex.race_phase()===2,{timeout:20000});
  await page.waitForTimeout(1200);
  const r = await page.evaluate(()=>{ const ex=window.__ex; const g=document.getElementById('game'); const d=g.getContext('2d').getImageData(0,0,g.width,g.height).data;
    let lit=0; for(let i=0;i<d.length;i+=4) if(d[i]>20||d[i+1]>20||d[i+2]>20) lit++;
    const m=window.__music;
    return { cars:ex.car_count(), lit:+(lit/(g.width*g.height)).toFixed(2), sfx:!!(window.__sfx&&window.__sfx.built), sfxN:window.__sfx?.buffers?.length||0,
      cdda:m.sources.length>0, file:!!m.el && !m.el.paused && m.el.loop && m.el.src.slice(0,5) }; });
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  return r;
};

// 1) default: the CD image next to the page
await page.goto(URL0,{waitUntil:'load'}); await ready('cd');
const cd = await page.evaluate(()=>window.__source());
const fpCd = await fingerprint();
ok('auto-detect picks the CD image', cd.kind==='cd' && cd.audioTracks>0, cd.status);
const rCd = await raceProbe();
ok('CD image: race loads, CD audio streaming', rCd.cars===8 && rCd.lit>0.5 && rCd.cdda && !rCd.file, JSON.stringify(rCd));

// 2) folder over HTTP, CD image present -> music still from the CD
await page.goto(URL0+'?src=folder',{waitUntil:'load'}); await ready('folder');
const f1 = await page.evaluate(()=>window.__source());
ok('?src=folder reads the folder, music from the CD image', f1.kind==='folder' && f1.cdAudio && f1.audioTracks===cd.audioTracks, f1.status);
const fpF1 = await fingerprint();
ok('folder decodes to the same pixels as the CD', JSON.stringify(fpF1)===JSON.stringify(fpCd), JSON.stringify(fpF1));
const rF1 = await raceProbe();
ok('folder: race loads, CD audio streaming', rF1.cars===8 && rF1.lit>0.5 && rF1.sfxN===rCd.sfxN && rF1.cdda, JSON.stringify(rF1));

// 3) folder over HTTP with no CD image anywhere, and no Range requests needed for it
const ranged=[]; page.on('request', q=>{ const r=q.headers()['range']; if(r && !/^bytes=0-0$/.test(r) && /\/game\/NITRO\//.test(q.url())) ranged.push(q.url()); });
await page.goto(URL0+'?src=folder&cd=./game/CD/NOPE.bin',{waitUntil:'load'}); await ready('folder');
const f2 = await page.evaluate(()=>window.__source());
ok('folder without a CD image: no music, still runs', f2.kind==='folder' && !f2.cdAudio && f2.musicFiles===null && /no music/.test(f2.status), f2.status);
const rF2 = await raceProbe();
ok('folder only: race loads silent, whole-file requests only', rF2.cars===8 && rF2.lit>0.5 && ranged.length===0 && !rF2.cdda && !rF2.file, JSON.stringify(rF2));

// 4) nothing next to the page -> chooser; pick the game folder
await page.goto(URL0+'?src=pick',{waitUntil:'load'});
await page.waitForFunction(()=>document.getElementById('pick').style.display==='flex',{timeout:15000});
ok('chooser shown when there is no data', await page.evaluate(()=>window.__source()===null && document.getElementById('go').disabled));
await page.setInputFiles('#pickDir', join(ROOT,'game/NITRO')); await ready('folder');
const p1 = await page.evaluate(()=>({ ...window.__source(), pick:document.getElementById('pick').style.display }));
ok('picked folder is used', p1.kind==='folder' && p1.label==='NITRO' && p1.pick==='none', p1.status);
ok('picked folder decodes to the same pixels', JSON.stringify(await fingerprint())===JSON.stringify(fpCd));
const rP1 = await raceProbe();
ok('picked folder: race loads', rP1.cars===8 && rP1.lit>0.5, JSON.stringify(rP1));

// 5) switch at runtime: a bad selection is refused and changes nothing; then pick the CD image (.bin + .cue)
await page.click('#srcBtn');
await page.setInputFiles('#pickDir', join(ROOT,'docs'));
await page.waitForFunction(()=>/neither/.test(document.getElementById('pickErr').textContent),{timeout:15000});
ok('a folder without the game is refused', await page.evaluate(()=>window.__source().kind==='folder' && document.getElementById('pick').style.display==='flex'));
await page.setInputFiles('#pickImg', [join(ROOT,'game/CD/NITRO.bin'), join(ROOT,'game/CD/NITRO.cue')]); await ready('cd');
const p2 = await page.evaluate(()=>window.__source());
ok('picked CD image is used, with its audio tracks', p2.kind==='cd' && p2.audioTracks===cd.audioTracks, p2.status);
ok('picked CD image decodes to the same pixels', JSON.stringify(await fingerprint())===JSON.stringify(fpCd));
const rP2 = await raceProbe();
ok('picked CD image: race loads', rP2.cars===8 && rP2.lit>0.5, JSON.stringify(rP2));

// 6) parent folder holding both NITRO/ and CD/: files from the folder, music from the image
await page.click('#srcBtn');
await page.setInputFiles('#pickDir', join(ROOT,'game')); await ready('folder');
const p3 = await page.evaluate(()=>window.__source());
ok('parent folder: game folder + CD audio', p3.kind==='folder' && p3.label==='game/NITRO' && p3.cdAudio && p3.audioTracks===cd.audioTracks, p3.status);

// 7) ripped music tracks in a picked folder (synthetic selection)
const mf = await page.evaluate(async()=>{
  const f=(path,n=4)=>({ path, file:new File([new Uint8Array(n)], path.split('/').pop()) });
  const r = await window.__sourceFromFiles([f('MyGame/NITRO.EXE'), f('MyGame/TRACKS/TRACK01.LB_'), f('MyGame/SFX/SKID.RAW'),
    f('MyGame/music/Track 02.ogg'), f('MyGame/music/03 - tune.mp3'), f('MyGame/music/readme.txt')]);
  const got = await r.src.file('TRACKS/TRACK01.LB_'), none = await r.src.file('TRACKS/NOPE.LB_');
  let bad=''; try{ await window.__sourceFromFiles([f('x/readme.txt')]); }catch(e){ bad=e.message; }
  let iso=''; try{ await window.__sourceFromFiles([f('x/game.bin', 2352*30)]); }catch(e){ iso=e.message; }
  return { kind:r.src.kind, label:r.src.label, count:r.musicFiles?.count, u2:String(r.musicFiles?.url(2)).slice(0,5), u3:String(r.musicFiles?.url(3)).slice(0,5), u4:r.musicFiles?.url(4),
    got:got&&got.length, none, bad, iso };
});
ok('music track files are matched by number', mf.kind==='folder' && mf.label==='MyGame' && mf.count===2 && mf.u2==='blob:' && mf.u3==='blob:' && mf.u4===null, JSON.stringify(mf));
ok('folder lookups are case-insensitive, missing files are null', mf.got===4 && mf.none===null);
ok('unusable selections are explained', /neither/.test(mf.bad) && /not a raw CD image/.test(mf.iso));

// 8) a real folder with ripped tracks beside the game files: the track for this race plays, looped
const tmp = fs.mkdtempSync(join(tmpdir(),'nitro-src-'));
try {
  fs.cpSync(join(ROOT,'game/NITRO'), join(tmp,'Nitro'), { recursive:true });
  fs.mkdirSync(join(tmp,'Nitro/music'));
  const wav = Buffer.alloc(44+8820*2); // 0.2 s of 16-bit mono silence
  wav.write('RIFF',0); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(44100,24); wav.writeUInt32LE(88200,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(wav.length-44,40);
  for (let n=2;n<=cd.audioTracks+1;n++) fs.writeFileSync(join(tmp,'Nitro/music','track'+String(n).padStart(2,'0')+'.wav'), wav);
  await page.click('#srcBtn');
  await page.setInputFiles('#pickDir', join(tmp,'Nitro')); await ready('folder');
  const p4 = await page.evaluate(()=>window.__source());
  const rP4 = await raceProbe();
  ok('folder with ripped tracks: the race music plays from a file', p4.musicFiles===cd.audioTracks && !p4.cdAudio && rP4.file==='blob:' && !rP4.cdda, p4.status+' '+JSON.stringify(rP4));
} finally { fs.rmSync(tmp, { recursive:true, force:true }); }

// 9) dropping something that is not the game opens the chooser with the reason
await page.evaluate(()=>{ const dt=new DataTransfer(); dt.items.add(new File(['x'],'notes.txt'));
  dispatchEvent(new DragEvent('drop',{ dataTransfer:dt, bubbles:true, cancelable:true })); });
await page.waitForFunction(()=>/neither/.test(document.getElementById('pickErr').textContent) && document.getElementById('pick').style.display==='flex',{timeout:10000});
ok('a dropped non-game file is refused in the chooser', await page.evaluate(()=>window.__source().kind==='folder'));
await page.screenshot({ path: process.env.SHOT_DIR ? join(process.env.SHOT_DIR,'source_chooser.png') : join(tmpdir(),'nitro_source_chooser.png') });
await page.keyboard.press('Escape');
ok('Esc closes the chooser when a source is loaded', await page.evaluate(()=>document.getElementById('pick').style.display==='none'));

// 10) original-menu mode: after picking, the in-engine intro shows and no HTML panel
await page.evaluate(()=>localStorage.setItem('nitroMenuMode','original'));
const page2 = await browser.newPage({ viewport:{width:1200,height:800} }); page2.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page2.goto(URL0+'?src=pick',{waitUntil:'load'});
await page2.waitForFunction(()=>document.getElementById('pick').style.display==='flex',{timeout:15000});
await page2.setInputFiles('#pickDir', join(ROOT,'game/NITRO'));
await page2.waitForSelector('.introHint',{timeout:20000});
ok('original menus: picked folder leads into the title screen', await page2.evaluate(()=>document.getElementById('wrap').style.display==='none' && document.getElementById('stage').style.display==='flex' && window.__source().kind==='folder'));
await page2.close();

console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
if (fail || logs.length){ console.log(fail+' check(s) failed'); process.exit(1); }
console.log('all source checks passed');
