import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5205,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page.goto('http://localhost:5205/game.html',{waitUntil:'load'}); await page.waitForTimeout(1200);
 await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter'); await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});
await page.click('#go'); // default camera = scrolling
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000}).catch(()=>{});
await page.waitForTimeout(6000);
const c1=await page.evaluate(()=>({w:game.width,h:game.height}));
await page.screenshot({path:join(DIR,'view_scroll.png')});
await page.keyboard.press('KeyV'); // toggle to whole track
await page.waitForTimeout(500);
const c2=await page.evaluate(()=>({w:game.width,h:game.height}));
await page.screenshot({path:join(DIR,'view_whole.png')});
console.log('canvas scrolling:', JSON.stringify(c1), ' after V:', JSON.stringify(c2));
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
