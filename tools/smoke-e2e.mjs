import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5213,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page.goto('http://localhost:5213/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter');
await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});
// OPTIONS (6 items: VIEW, DIFFICULTY, PLAYERS, NAMES, CONTROLS, BACK): SPLIT + names
await page.click('#optionsBtn'); await page.waitForTimeout(500);
await page.keyboard.press('ArrowRight'); // VIEW -> SPLIT
await page.screenshot({path:join(DIR,'opt_options_fixed.png')});
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); // -> PLAYER NAMES (item3)
await page.keyboard.press('Enter'); // -> NAMES
await page.waitForTimeout(400);
for(const ch of 'ACE') await page.keyboard.press('Key'+ch);
await page.keyboard.press('ArrowDown');
for(const ch of 'BOT') await page.keyboard.press('Key'+ch);
await page.keyboard.press('Enter'); // back to options (sel stays at NAMES=3)
await page.waitForTimeout(300);
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); // -> BACK (item5)
await page.waitForTimeout(400);
// race split, 2 laps, finish
await page.selectOption('#laps','2');
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000});
await page.waitForTimeout(2500);
const np=await page.evaluate(()=>window.__ex.num_players());
await page.evaluate(()=>window.__ex.dbg_finish());
await page.waitForTimeout(1500);
await page.screenshot({path:join(DIR,'e2e_results.png')});
const barTxt=await page.evaluate(()=>document.querySelector('.panelBar')?.innerText.replace(/\s+/g,' ').trim());
console.log('numPlayers in race:', np, ' result bar:', barTxt);
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
