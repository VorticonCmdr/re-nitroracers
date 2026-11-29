import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5203,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('console',m=>logs.push(m.type()+': '+m.text())); page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page.goto('http://localhost:5203/game.html',{waitUntil:'load'}); await page.waitForTimeout(1200);
 await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter'); await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});
await page.selectOption('#grid','0'); // pole so we drive onto the line/pickups
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000}).catch(()=>{});
await page.waitForTimeout(4200);
// drive forward and steer to follow track, try to collect nitro
await page.keyboard.down('ArrowUp');
let maxNitro=0;
for(let i=0;i<40;i++){ await page.keyboard.down('ArrowRight'); await page.waitForTimeout(120); await page.keyboard.up('ArrowRight'); await page.waitForTimeout(180); const n=await page.evaluate(()=>window.__ex.player_nitro()); if(n>maxNitro)maxNitro=n; }
await page.keyboard.up('ArrowUp');
await page.screenshot({path:join(DIR,'drive.png')});
console.log('max nitro seen:', maxNitro, 'pickupMoney:', await page.evaluate(()=>window.__ex.player_pickup_money()));
console.log('ERRORS:', logs.filter(l=>l.includes('PAGEERROR')||l.startsWith('error')).join(' | ')||'none');
await browser.close(); await srv.close(); console.log('done');
