import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5222,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const ctx=await browser.newContext({ viewport:{width:1200,height:800} });
const page=await ctx.newPage();
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
const vis=()=>page.evaluate(()=>({ wrap: getComputedStyle(document.getElementById('wrap')).display, stage: document.getElementById('stage').style.display, pref: (()=>{try{return localStorage.getItem('nitroMenuMode')}catch(e){return null}})() }));
await page.goto('http://localhost:5222/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
// default = original: intro plays, HTML wrap hidden
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{});
const v1 = await vis();
console.log('DEFAULT (original): wrap=', v1.wrap, ' stage=', v1.stage, ' (expect wrap=none, stage=flex)');
await page.screenshot({path:join(DIR,'mm_original.png')});
// dismiss intro -> MAIN, then EXIT (down x2, Enter) -> switch to classic
await page.keyboard.press('Space'); await page.waitForTimeout(500);
await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await page.waitForTimeout(500);
const v2 = await vis();
console.log('after EXIT (classic): wrap=', v2.wrap, ' stage=', v2.stage, ' pref=', v2.pref, ' (expect wrap=block, stage=none, pref=classic)');
await page.screenshot({path:join(DIR,'mm_classic.png')});
// reload: should boot straight to classic (no intro, wrap visible)
await page.reload({waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForTimeout(800);
const v3 = await vis();
const introShown = await page.$('.introHint')!==null;
console.log('after RELOAD: wrap=', v3.wrap, ' stage=', v3.stage, ' introShown=', introShown, ' (expect wrap=block, stage=none, intro=false)');
// click "Original menu" -> back to original (intro), wrap hidden
await page.click('#origMenuBtn'); await page.waitForTimeout(800);
const v4 = await vis();
console.log('after Original menu btn: wrap=', v4.wrap, ' stage=', v4.stage, ' pref=', v4.pref, ' (expect wrap=none, stage=flex, pref=original)');
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
