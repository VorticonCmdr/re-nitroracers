import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5220,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
const st=()=>page.evaluate(()=>window.__state());
const press=async(k,n=1)=>{ for(let i=0;i<n;i++){ await page.keyboard.press(k); await page.waitForTimeout(90);} };
await page.goto('http://localhost:5220/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(700);
console.log('after intro screenMode:', (await st()).screenMode);
// MAIN: START GAME
await press('Enter'); await page.waitForTimeout(500);
console.log('after START screenMode:', (await st()).screenMode);
// SETUP from item0. Cycle GAME MODE right->arcade, left->single (test it changes `mode`)
await press('ArrowRight'); const m1=(await st()).mode; await press('ArrowLeft'); const m0=(await st()).mode;
// TRACK: down to item1, Enter -> tracklist, down x2, Enter -> pick
await press('ArrowDown'); // ->TRACK
await press('Enter'); await page.waitForTimeout(400);
console.log('tracklist screenMode:', (await st()).screenMode);
await press('ArrowDown',2); await press('Enter'); await page.waitForTimeout(400);
const pickedTrack=(await st()).selTrack;
// setupSel reset to 0. LAPS: down x2 -> item2, left to change
await press('ArrowDown',2); await press('ArrowLeft'); const laps=(await st()).laps;
// DIFFICULTY: down -> item3, right -> HARD
await press('ArrowDown'); await press('ArrowRight'); const diff=(await st()).diff;
await page.screenshot({path:join(DIR,'fe_setup2.png')});
// RACE: down -> item4, Enter
await press('ArrowDown'); await press('Enter');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex' && window.__ex.race_phase()>=1,{timeout:20000});
await page.waitForTimeout(400);
const chip=await page.evaluate(()=>document.getElementById('trackChip').textContent);
console.log('mode right->', m1, ' left->', m0, ' pickedTrack=', pickedTrack, ' laps=', laps, ' diff=', diff);
console.log('RACE launched, trackChip=', chip, ' totalLaps=', await page.evaluate(()=>window.__ex.total_laps()));
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
