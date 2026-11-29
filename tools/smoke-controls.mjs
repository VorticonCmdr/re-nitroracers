import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5214,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
const sz=()=>page.evaluate(()=>({w:game.width,h:game.height}));
await page.goto('http://localhost:5214/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter');
await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});

// OPTIONS -> DIFFICULTY (item1) -> HARD
await page.click('#optionsBtn'); await page.waitForTimeout(500);
await page.keyboard.press('ArrowDown'); // to DIFFICULTY
await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); // NORMAL->HARD (wraps?) 1->2->0; so 2 rights = HARD then EASY. do once:
await page.waitForTimeout(100);
let diff = await page.evaluate(()=>document.getElementById('diff').value);
await page.screenshot({path:join(DIR,'ctrl_options6.png')});
// go to CONTROLS (item4): from DIFFICULTY(1) press down x3 -> CONTROLS(4)
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
console.log('CONTROLS screen:', JSON.stringify(await sz()));
await page.screenshot({path:join(DIR,'ctrl_controls.png')});
// rebind P1 ACCEL (row0) to KeyJ
await page.keyboard.press('Enter'); // listening
await page.waitForTimeout(150);
await page.keyboard.press('KeyJ');
await page.waitForTimeout(300);
const km = await page.evaluate(()=>window.__getKeymap());
await page.screenshot({path:join(DIR,'ctrl_rebound.png')});
// DONE: go to row8 and enter. From row0 press up -> wraps to 8
await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
await page.waitForTimeout(400);
const backAtOptions = await page.evaluate(()=>document.getElementById('stage').style.display);
// BACK out of options (item5): press down to BACK then enter. Currently sel? after controls we set renderOptions sel stays 4(CONTROLS). press down to 5 then enter
await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
await page.waitForTimeout(400);
const stageAfter = await page.evaluate(()=>document.getElementById('stage').style.display);
console.log('diff after 2x right (1->2->0):', diff, ' p1.up rebound to:', km.p1.up, ' stage after BACK:', stageAfter);

// difficulty effect: race Easy vs Hard, compare AI leader sector after 6s
async function aiLead(diffVal){
  // ensure the classic shell is visible (after a race, Menu lands on the in-engine MAIN menu)
  if (await page.evaluate(()=>document.getElementById('stage').style.display==='flex')){
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  }
  await page.selectOption('#diff', diffVal);
  await page.selectOption('#laps','0');
  await page.selectOption('#view','1');
  await page.click('#go');
  await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000});
  await page.waitForFunction(()=>window.__ex.race_phase()===2,{timeout:15000});
  await page.waitForTimeout(6000);
  const lead = await page.evaluate(()=>{ const ex=window.__ex; let best=-1; const n=ex.car_count();
    for(let i=0;i<n;i++){ if(!ex.car_is_player(i)){ const s=ex.car_lap(i)*1000+ex.car_sector(i); if(s>best)best=s; } } return best; });
  await page.evaluate(()=>window.__ex.dbg_finish());
  await page.waitForTimeout(800);
  await page.evaluate(()=>{ const b=[...document.querySelectorAll('.panelBar button')].find(x=>/Menu/i.test(x.textContent)); if(b)b.click(); });
  await page.waitForTimeout(500);
  return lead;
}
const easy = await aiLead('0');
const hard = await aiLead('2');
console.log('AI leader progress  easy:', easy, ' hard:', hard, ' hard>easy:', hard>easy);
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
