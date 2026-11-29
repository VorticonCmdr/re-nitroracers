import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5202,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('console',m=>logs.push(m.type()+': '+m.text())); page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page.goto('http://localhost:5202/game.html',{waitUntil:'load'}); await page.waitForTimeout(1200);
 await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter'); await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});
await page.click('button[data-mode="mgmt"]'); await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000}).catch(()=>{});
await page.waitForTimeout(4500);
await page.evaluate(()=>window.__ex.dbg_finish());
await page.waitForTimeout(400);
await page.screenshot({path:join(DIR,'mgmt_results.png')});
// click "To the shop"
await page.evaluate(()=>{ const b=[...document.querySelectorAll('#msg button')].find(x=>/shop/i.test(x.textContent)); if(b)b.click(); });
await page.waitForTimeout(300);
await page.screenshot({path:join(DIR,'shop1.png')});
// NITROX then buy a couple
await page.evaluate(()=>{ const b=[...document.querySelectorAll('#msg button')].find(x=>/NITROX/i.test(x.textContent)); if(b)b.click(); });
await page.waitForTimeout(150);
await page.evaluate(()=>{ document.querySelectorAll('#msg .buy')[2]?.click(); }); // buy Engine L1
await page.evaluate(()=>{ document.querySelectorAll('#msg .buy')[4]?.click(); }); // buy Tyres L1
await page.waitForTimeout(150);
await page.screenshot({path:join(DIR,'shop2.png')});
const money=await page.evaluate(()=>document.getElementById('shopMoney')?.textContent);
console.log('money after cheat+2 buys:', money);
// start next race
await page.evaluate(()=>{ const b=[...document.querySelectorAll('#msg button')].find(x=>/Start next/i.test(x.textContent)); if(b)b.click(); });
await page.waitForFunction(()=>document.getElementById('msg').innerHTML==='' ,{timeout:20000}).catch(()=>{});
await page.waitForTimeout(3000);
const trackChip=await page.textContent('#trackChip').catch(()=>'');
console.log('after next race, trackChip=', trackChip);
console.log('ERRORS:', logs.filter(l=>l.includes('PAGEERROR')||l.startsWith('error')).join(' | ')||'none');
await browser.close(); await srv.close(); console.log('done');
