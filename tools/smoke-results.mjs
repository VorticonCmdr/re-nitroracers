// Result screens in "original menus" mode: no HTML bar, exact original placings layout,
// unique places, keyboard flow RACE POSITIONS -> OVERALL POSITIONS -> (shop | next race | menu).
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR=process.env.SHOT_DIR||'/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5223,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
const st=()=>page.evaluate(()=>({...window.__state(), wrap:document.getElementById('wrap').style.display, stage:document.getElementById('stage').style.display,
  bar:!!document.querySelector('.panelBar'), msg:document.getElementById('msg').innerHTML.length}));
const press=async(k,n=1)=>{ for(let i=0;i<n;i++){ await page.keyboard.press(k); await page.waitForTimeout(90); } };
const shot=n=>page.locator('#game').screenshot({path:join(DIR,n)});
// run the race at high speed with nobody at the wheel, then end it
const fastForward = secs => page.evaluate((secs)=>{ const ex=window.__ex; for(let i=0;i<secs*30;i++) ex.tick(33,0,0); ex.dbg_finish(); }, secs);
const places = () => page.evaluate(()=>{ const ex=window.__ex, n=ex.car_count(), o=[]; for(let i=0;i<n;i++) o.push([ex.car_place(i), ex.car_time_ms(i), ex.car_best_lap_ms(i)]); return o; });

await page.goto('http://localhost:5223/game.html',{waitUntil:'load'});
await page.evaluate(()=>localStorage.removeItem('nitroMenuMode'));
await page.reload({waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await press('Space'); await page.waitForTimeout(700);

// ---- single race from the in-engine menus ----
await press('Enter'); await page.waitForTimeout(500);       // MAIN: START GAME -> setup
await press('ArrowDown',4); await press('Enter');           // RACE
await page.waitForFunction(()=>window.__ex.race_phase()===2,{timeout:30000});
await fastForward(150);
await page.waitForFunction(()=>window.__state().screenMode==='result',{timeout:10000});
await page.waitForTimeout(900);
const pl = await places();
const uniq = new Set(pl.map(p=>p[0])).size===pl.length && Math.min(...pl.map(p=>p[0]))===1 && Math.max(...pl.map(p=>p[0]))===pl.length;
const s1 = await st();
await shot('res_single_race.png');
console.log('SINGLE result: places', JSON.stringify(pl.map(p=>p[0])), 'unique 1..N:', uniq, ' finished cars:', pl.filter(p=>p[1]>=0).length, ' with best lap:', pl.filter(p=>p[2]>=0).length);
console.log('  html bar:', s1.bar, ' msg html len:', s1.msg, ' wrap:', JSON.stringify(s1.wrap), ' stage:', s1.stage);
await press('Enter'); await page.waitForTimeout(700);
const s2 = await st();
console.log('  Enter -> screenMode:', s2.screenMode, ' wrap:', JSON.stringify(s2.wrap));

// ---- management cup: race -> RACE POSITIONS -> OVERALL POSITIONS -> shop ----
await press('Enter'); await page.waitForTimeout(500);       // START GAME -> setup (GAME MODE selected)
for (let i=0;i<3 && (await st()).mode!=='mgmt';i++) await press('ArrowRight');
console.log('MGMT mode selected:', (await st()).mode);
await press('ArrowDown',4); await press('Enter');
await page.waitForFunction(()=>window.__ex.race_phase()===2,{timeout:30000});
await fastForward(150);
await page.waitForFunction(()=>window.__state().screenMode==='result',{timeout:10000});
await page.waitForTimeout(900);
const m1 = await st(); await shot('res_mgmt_race.png');
await press('Enter'); await page.waitForTimeout(900);
const m2 = await st(); await shot('res_mgmt_overall.png');
console.log('MGMT race positions: html bar:', m1.bar, ' | overall: html bar:', m2.bar, ' screenMode:', m2.screenMode);
await press('Enter'); await page.waitForTimeout(1200);
const m3 = await st(); await shot('res_shop_cats.png');
console.log('after overall -> screenMode:', m3.screenMode, ' html in #msg:', m3.msg>0, ' wrap:', JSON.stringify(m3.wrap));
// in-engine shop: ENGINE -> level select -> cheat -> buy L1 -> try L3 (refused) -> back -> DONE
await press('ArrowDown',2); await page.waitForTimeout(300);
await press('Enter'); await page.waitForTimeout(900);
const sh1 = await st(); await shot('res_shop_level.png');
for (const ch of 'NITROX') await press('Key'+ch);
await page.waitForTimeout(500);
const sh2 = await st();
await press('Enter'); await page.waitForTimeout(700);
const sh3 = await st(); await shot('res_shop_bought.png');
await press('ArrowDown'); await page.waitForTimeout(500); await press('Enter'); await page.waitForTimeout(500); // level 3 pane: must be refused
const sh4 = await st();
await press('Escape'); await page.waitForTimeout(500);
const sh5 = await st();
console.log('SHOP level-select:', JSON.stringify(sh1.shop), ' cheat money:', sh2.champ.money, ' after buy:', JSON.stringify(sh3.champ), ' skip-level buy refused:', sh4.champ.upgrades.engine===1 && sh4.champ.money===sh3.champ.money, ' Esc -> mode', sh5.shop.mode, ' html:', sh5.msg>0);
await press('ArrowDown',3); await page.waitForTimeout(300); await shot('res_shop_done.png');
await press('Enter');
await page.waitForFunction(()=>window.__ex.race_phase()>=1 && window.__state().screenMode===null,{timeout:30000});
const nx = await st();
console.log('DONE -> next race: champ idx', nx.champ.idx, ' screenMode:', nx.screenMode, ' track:', await page.evaluate(()=>document.getElementById('trackChip').textContent));
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
