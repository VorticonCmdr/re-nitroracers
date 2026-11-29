import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os';
import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5199,strictPort:true,open:false}, logLevel:'warn' });
await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('console',m=>logs.push('['+m.type()+'] '+m.text())); page.on('pageerror',e=>logs.push('[pageerror] '+e.message));
await page.goto('http://localhost:5199/game.html',{waitUntil:'load'});
 await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter'); await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});
await page.waitForTimeout(1200);
console.log('STATUS:',await page.textContent('#status').catch(()=>''));
const mode=process.argv[2]||'single';
if(mode==='arcade'){ await page.click('button[data-mode="arcade"]'); }
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000}).catch(()=>{});
await page.waitForTimeout(1500); await page.screenshot({path:join(DIR,'r_countdown.png')}); // during countdown
// drive: hold Up, wiggle steering
await page.keyboard.down('ArrowUp');
for(let i=0;i<10;i++){ await page.keyboard.down('ArrowRight'); await page.waitForTimeout(250); await page.keyboard.up('ArrowRight'); await page.waitForTimeout(500);}
await page.screenshot({path:join(DIR,'r_mid.png')});
await page.keyboard.up('ArrowUp');
const info=await page.evaluate(()=>({lap:document.getElementById('hLap').textContent,pos:document.getElementById('hPos').textContent,spd:document.getElementById('hSpd').textContent}));
console.log('HUD:',JSON.stringify(info));
console.log('LOGS:\n'+logs.slice(-15).join('\n'));
await browser.close(); await srv.close(); console.log('done');
