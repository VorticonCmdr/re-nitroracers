import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5207,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
const canvasStats = () => page.evaluate(()=>{
  const g=document.getElementById('game'); const ctx=g.getContext('2d');
  const d=ctx.getImageData(0,0,g.width,g.height).data; let lit=0;
  for(let i=0;i<d.length;i+=4){ if(d[i]>20||d[i+1]>20||d[i+2]>20) lit++; }
  return { w:g.width, h:g.height, litFrac:+(lit/(g.width*g.height)).toFixed(3) };
});
await page.goto('http://localhost:5207/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});

// 1) intro title screen
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000}).catch(()=>{});
await page.waitForTimeout(1500);
const intro = await canvasStats();
const introHint = await page.$('.introHint')!==null;
await page.screenshot({path:join(DIR,'screen_intro.png')});
console.log('INTRO title:', JSON.stringify(intro), 'hint:', introHint);
await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter'); // dismiss
await page.waitForTimeout(400);

// 2) single race -> force finish -> RACE POSITIONS screen
await page.selectOption('#laps','2');
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000});
await page.waitForTimeout(3500); // let it race a moment (crowds visible)
const raceFrame = await canvasStats();
const crowd = await page.evaluate(()=>({ objs: window.__ex.dbg_u32(14), frames: window.__ex.dbg_u32(15) }));
await page.screenshot({path:join(DIR,'screen_race_crowd.png')});
await page.evaluate(()=>window.__ex.dbg_finish());
await page.waitForTimeout(1500);
const racePos = await canvasStats();
const singleBar = await page.evaluate(()=>document.querySelector('.panelBar')?.innerText.replace(/\s+/g,' ').trim());
await page.screenshot({path:join(DIR,'screen_race_positions.png')});
console.log('RACE frame:', JSON.stringify(raceFrame), 'crowd objs/frames:', JSON.stringify(crowd));
console.log('RACE_POSITIONS:', JSON.stringify(racePos), 'bar:', singleBar);
await page.click('.panelBar #toMenu'); await page.waitForTimeout(400);

// 3) management cup -> finish race 1 -> shop bar + standings toggle (OVER_P)
await page.click('#modeSeg button[data-mode="mgmt"]');
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000});
await page.waitForTimeout(2500);
await page.evaluate(()=>window.__ex.dbg_finish());
await page.waitForTimeout(1500);
const mgmtBar = await page.evaluate(()=>document.querySelector('.panelBar')?.innerText.replace(/\s+/g,' ').trim());
await page.screenshot({path:join(DIR,'screen_mgmt_racepos.png')});
await page.click('.panelBar #viewStand'); await page.waitForTimeout(1200);
const standPos = await canvasStats();
await page.screenshot({path:join(DIR,'screen_overall_positions.png')});
console.log('MGMT bar:', mgmtBar);
console.log('OVERALL_POSITIONS:', JSON.stringify(standPos));
await page.click('.panelBar #toMenu'); await page.waitForTimeout(400);

// 4) ending screens direct (CONGRATU / EASY) via dev hook
async function endShot(name, id, lines){
  await page.evaluate(async({id,lines})=>{ document.getElementById('stage').style.display='flex'; await window.__showScreen(id, lines); }, {id, lines});
  await page.waitForTimeout(400);
  const s = await canvasStats();
  await page.screenshot({path:join(DIR,'screen_'+name+'.png')});
  return s;
}
const S = await page.evaluate(()=>window.__SCREEN);
const congrat = await endShot('congratu', S.CONGRATU, [
  {t:'YOU ARE THE',x:325,y:210,c:1,ctr:1},{t:'CHAMPION',x:325,y:255,c:1,ctr:1},{t:'150 POINTS',x:325,y:312,c:0,ctr:1}]);
const easy = await endShot('easy', S.EASY, [
  {t:'YOU HAVE FINISHED THE',x:325,y:150,c:1,ctr:1},{t:'TRY AGAIN',x:325,y:300,c:0,ctr:1}]);
const gameover = await endShot('gameover', S.GAMEOVER, []);
console.log('CONGRATU:', JSON.stringify(congrat));
console.log('EASY:', JSON.stringify(easy));
console.log('GAMEOVER:', JSON.stringify(gameover));

console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
