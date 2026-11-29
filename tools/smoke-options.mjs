import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5212,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
const sz=()=>page.evaluate(()=>({w:game.width,h:game.height}));
await page.goto('http://localhost:5212/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter');
await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});

// open OPTIONS
await page.click('#optionsBtn');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:8000});
await page.waitForTimeout(600);
console.log('OPTIONS screen:', JSON.stringify(await sz()));
await page.screenshot({path:join(DIR,'opt_options.png')});
// set VIEW MODE to SPLIT (item0): cycle right once (SCROLLING->SPLIT)
await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300);
const viewVal1 = await page.evaluate(()=>document.getElementById('view').value);
// go to PLAYER NAMES (item3: down x3) and enter
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(200);
await page.keyboard.press('Enter'); await page.waitForTimeout(500);
console.log('NAMES screen:', JSON.stringify(await sz()));
// type P1 name
for(const ch of 'ACE'){ await page.keyboard.press('Key'+ch); }
await page.waitForTimeout(100);
await page.keyboard.press('ArrowDown'); // to P2
for(const ch of 'BOT'){ await page.keyboard.press('Key'+ch); }
await page.waitForTimeout(200);
await page.screenshot({path:join(DIR,'opt_names.png')});
const names = await page.evaluate(()=>window.__names ? window.__names : null);
await page.keyboard.press('Enter'); // back to options
await page.waitForTimeout(300);
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); // BACK (item5): sel at NAMES=3, down x2
await page.waitForTimeout(400);
const stageAfter = await page.evaluate(()=>document.getElementById('stage').style.display);
const viewSel = await page.evaluate(()=>document.getElementById('view').value);
console.log('view after SPLIT set:', viewVal1, ' final #view:', viewSel, ' stage after BACK:', stageAfter);
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
