import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5211,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page.goto('http://localhost:5211/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter');
await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});
await page.selectOption('#view','2'); // split screen
await page.selectOption('#laps','2');
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000});
// wait past countdown
await page.waitForFunction(()=>window.__ex.race_phase()===2,{timeout:15000});
const np = await page.evaluate(()=>window.__ex.num_players());
// capture both players' start positions
const start = await page.evaluate(()=>{
  const ex=window.__ex; const n=ex.car_count(); const ps=[];
  for(let i=0;i<n;i++) if(ex.car_is_player(i)) ps.push({i,x:ex.car_x(i),y:ex.car_y(i)});
  return ps;
});
// P1 steers right + accel; P2 steers left + accel -> they should diverge
await page.keyboard.down('ArrowUp'); await page.keyboard.down('ArrowRight');
await page.keyboard.down('KeyW');    await page.keyboard.down('KeyA');
await page.waitForTimeout(2500);
await page.keyboard.up('ArrowUp'); await page.keyboard.up('ArrowRight'); await page.keyboard.up('KeyW'); await page.keyboard.up('KeyA');
const end = await page.evaluate(()=>{
  const ex=window.__ex; const n=ex.car_count(); const ps=[];
  for(let i=0;i<n;i++) if(ex.car_is_player(i)) ps.push({i,x:ex.car_x(i),y:ex.car_y(i),dir:0});
  return ps;
});
const canvas = await page.evaluate(()=>({w:game.width,h:game.height}));
const hud2vis = await page.evaluate(()=>getComputedStyle(document.getElementById('hud2')).display);
await page.screenshot({path:join(DIR,'split.png')});
// did both players move, and by different amounts (independent control)?
const moved = start.map((s,k)=>{ const e=end[k]; return Math.round(Math.hypot(e.x-s.x,e.y-s.y)); });
console.log('numPlayers:', np, 'canvas:', JSON.stringify(canvas), 'hud2:', hud2vis);
console.log('player moves (px):', JSON.stringify(moved), 'start:', JSON.stringify(start), 'end:', JSON.stringify(end));
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
