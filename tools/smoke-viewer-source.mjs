// viewer.html data sources: CD image over HTTP (default), folder over HTTP (?src=folder), and a
// folder / CD image chosen in the browser. Each must boot, list the same game files and decode them.
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join, resolve } from 'node:path';
const ROOT = resolve(import.meta.dirname, '..');
const PORT = 5226, URL0 = `http://localhost:${PORT}/`;
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:PORT,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true, args:['--autoplay-policy=no-user-gesture-required'] });
const logs=[]; let fail=0;
const ok=(name,cond,extra='')=>{ console.log((cond?'ok   ':'FAIL ')+name+(extra?'  '+extra:'')); if(!cond) fail++; };
const SHOTS = process.env.SHOT_DIR;
async function open(url){
  const page = await browser.newPage({ viewport:{width:1360,height:860} });
  page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
  page.on('console',m=>{ if(m.type()==='error' && !/Failed to load resource|No game data|not found/.test(m.text())) logs.push('CONSOLE: '+m.text().slice(0,200)); });
  await page.goto(url,{waitUntil:'domcontentloaded'});
  return page;
}
const booted = page => page.waitForSelector('.overview .catgrid',{timeout:40000});
const facts = page => page.evaluate(async()=>{
  const d=window.nitro.disc;
  const h = b => { let x=2166136261>>>0; for(let i=0;i<b.length;i++){ x^=b[i]; x=Math.imul(x,16777619)>>>0; } return x.toString(16); };
  const game = d.assets.filter(a=>a.source==='iso' && !a.cdOnly);
  const pick = ['TRACKS/TRACK03.LB_','SPRITES/CAR03.SP_','NITRO.EXE','LANGUAGE/SHOPENG.TXT','SFX/SKID.RAW'];
  const hashes = {}; for (const p of pick){ const r = await d.readAsset(p); hashes[p]=r.bytes.length+':'+h(r.bytes); }
  const range = h(await d.readRange('NITRO.EXE', 4096, 512));
  return { kind:d.kind, label:d.label, local:d.local, files:d.assets.filter(a=>a.source==='iso').length, game:game.length,
    cats: ['tracks','pictures','sprites','animations','fonts','sounds','data','text'].map(c=>c+'='+d.byCategory(c).length).join(' '),
    ids: game.map(a=>a.id.toUpperCase()), audio:d.audioTracks.length, dirs:d.dirs.length, hashes:JSON.stringify(hashes), range, rail:document.querySelector('.rail-foot').innerText.replace(/\s+/g,' ') };
});
// open a few assets and make sure a viewer renders something for each
async function tour(page, name){
  const errsBefore = logs.length;
  for (const id of ['TRACKS/TRACK03.LB_','SPRITES/CAR03.SP_','ANIMS/GAMEWON.AN_','SFX/SKID.RAW','NITRO.EXE','README.TXT']){
    await page.evaluate(i=>{ location.hash='#/f/'+i; }, id);
    await page.waitForSelector('.detail', {timeout:15000});
    await page.waitForTimeout(700);
  }
  const insp = await page.evaluate(()=>document.querySelector('.inspector, .insp')?.innerText.replace(/\s+/g,' ').slice(0,260) || '');
  await page.evaluate(()=>{ location.hash='#/tree/'; }); await page.waitForSelector('.files .tree',{timeout:15000});
  const tree = await page.evaluate(()=>document.querySelector('.tree-head').innerText);
  await page.evaluate(()=>{ location.hash='#/c/game'; }); await page.waitForTimeout(1200);
  await page.evaluate(()=>{ location.hash='#/c/music'; }); await page.waitForTimeout(600);
  await page.keyboard.press('m'); await page.keyboard.press('.'); await page.waitForTimeout(300); // music keys with or without tracks
  ok(name+': assets, tree, game and music pages open without errors', logs.length===errsBefore, tree+' | '+insp.slice(0,120));
  return insp;
}

// 1) default: CD image
let page = await open(URL0); await booted(page);
const cd = await facts(page);
ok('auto-detect uses the CD image', cd.kind==='cd' && !cd.local && cd.audio===16, cd.rail);
const cdInsp = await tour(page,'cd');
ok('cd: file facts show sectors', /LBA/.test(cdInsp) && /Bin offset/.test(cdInsp));
await page.close();

// 2) folder over HTTP
page = await open(URL0+'?src=folder'); await booted(page);
const f = await facts(page);
ok('?src=folder uses the folder', f.kind==='folder' && !f.local && f.audio===0, f.rail);
const missing = cd.ids.filter(id=>!f.ids.includes(id)), extra = f.ids.filter(id=>!cd.ids.includes(id));
const noText = c => c.replace(/ text=\d+/,''); // an installed copy adds its own config file (NITRO-X.CFG) to Text
ok('folder has every game file of the CD, in the same categories', missing.length===0 && extra.length<=2 && noText(f.cats)===noText(cd.cats), `${f.game} files in the folder, ${cd.game} game files on the CD (+${cd.files-cd.game} CD-only extras); only in the folder: ${extra.join(', ')||'none'} · ${f.cats}`);
ok('folder files decode to the same bytes', f.hashes===cd.hashes && f.range===cd.range, f.hashes.slice(0,90));
const fInsp = await tour(page,'folder');
ok('folder: file facts have no sector rows', !/LBA|Bin offset/.test(fInsp) && /Source/.test(fInsp), fInsp.slice(0,140));
await page.evaluate(()=>{ location.hash='#/'; }); await page.waitForSelector('.overview .catgrid');
const ov = await page.evaluate(()=>({ stats:document.querySelector('.stats').innerText.replace(/\s+/g,' '), disc:!!document.querySelector('.discmap'), play:[...document.querySelectorAll('.hero-actions *')].some(x=>/Play soundtrack/.test(x.textContent)), player:document.querySelector('.player')?.hidden }));
ok('folder: overview without disc map, soundtrack or player', !ov.disc && !ov.play && ov.player===true && /needs the CD image/.test(ov.stats), ov.stats);
if (SHOTS) await page.screenshot({ path: join(SHOTS,'viewer_folder_overview.png') });
// "Change game data…" reloads onto the chooser
await page.click('.rail-src'); await page.waitForSelector('#pick-dir',{state:'attached',timeout:15000});
ok('“Change game data…” leads to the chooser', await page.evaluate(()=>new URLSearchParams(location.search).get('src')==='pick' && /Choose the game data/.test(document.querySelector('.boot-card h1').textContent)));
if (SHOTS) await page.screenshot({ path: join(SHOTS,'viewer_chooser.png') });

// 3) chooser: a wrong selection, then the game folder
await page.setInputFiles('#pick-dir', join(ROOT,'docs'));
await page.waitForFunction(()=>/not the game/.test(document.querySelector('.boot-card h1')?.textContent||''),{timeout:15000});
ok('a folder without the game is refused with the reason', await page.evaluate(()=>/neither/.test(document.querySelector('.boot-problem').textContent)));
await page.setInputFiles('#pick-dir', join(ROOT,'game/NITRO')); await booted(page);
const p1 = await facts(page);
ok('chosen folder is used', p1.kind==='folder' && p1.local && p1.label==='NITRO' && p1.game===f.game && p1.hashes===cd.hashes && p1.range===cd.range, p1.rail);
await tour(page,'chosen folder');
await page.close();

// 4) chooser: CD image with its cue sheet
page = await open(URL0+'?src=pick'); await page.waitForSelector('#pick-img',{state:'attached'});
await page.setInputFiles('#pick-img', [join(ROOT,'game/CD/NITRO.bin'), join(ROOT,'game/CD/NITRO.cue')]); await booted(page);
const p2 = await facts(page);
ok('chosen CD image (.bin + .cue) is used, with the soundtrack', p2.kind==='cd' && p2.local && p2.files===cd.files && p2.audio===16 && p2.hashes===cd.hashes, p2.rail);
await page.evaluate(()=>{ location.hash='#/f/@audio/02'; }); await page.waitForSelector('.detail',{timeout:15000});
await page.evaluate(()=>window.nitro.audio.music.play(2)); await page.waitForTimeout(1500);
const st = await page.evaluate(()=>{ const s=window.nitro.audio.music.state.get(); return { playing:s.playing, pos:s.position, err:s.error }; });
ok('chosen CD image: CD audio plays from the local file', st.playing && st.pos>0.3 && !st.err, JSON.stringify(st));
await page.close();

// 5) chooser: the .bin alone (no cue sheet) -> data track only
page = await open(URL0+'?src=pick'); await page.waitForSelector('#pick-img',{state:'attached'});
await page.setInputFiles('#pick-img', join(ROOT,'game/CD/NITRO.bin')); await booted(page);
const p3 = await facts(page);
ok('chosen .bin without .cue: files but no soundtrack', p3.kind==='cd' && p3.files===cd.files && p3.audio===0 && p3.hashes===cd.hashes, p3.rail);
await page.close();

// 6) chooser: parent folder holding both NITRO/ and CD/ -> the image wins (it has the music and the extras)
page = await open(URL0+'?src=pick'); await page.waitForSelector('#pick-dir',{state:'attached'});
await page.setInputFiles('#pick-dir', join(ROOT,'game')); await booted(page);
const p4 = await facts(page);
ok('parent folder with image + folder: the CD image is used', p4.kind==='cd' && p4.audio===16 && p4.files===cd.files, p4.rail);
await page.close();

// 7) nothing next to the page -> the chooser explains, with the expected layout
page = await open(URL0+'?cd=/game/CD/NOPE.bin&folder=/game/NOPE');
await page.waitForSelector('.boot-card',{timeout:15000});
ok('nothing found: chooser with the reason and both buttons', await page.evaluate(()=>/Game data not found/.test(document.querySelector('.boot-card h1').textContent) && !!document.getElementById('pick-dir') && !!document.getElementById('pick-img')));
await page.close();

console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
if (fail || logs.length){ console.log(fail+' check(s) failed'); process.exit(1); }
console.log('all viewer source checks passed');
