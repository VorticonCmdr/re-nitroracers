import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT=new URL('..', import.meta.url).pathname.replace(/\/$/,'');
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5204,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true, args:['--autoplay-policy=no-user-gesture-required'] });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page.goto('http://localhost:5204/game.html',{waitUntil:'load'}); await page.waitForTimeout(1200);
 await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter'); await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000}).catch(()=>{});
await page.waitForTimeout(1500);
const info=await page.evaluate(()=>{
  const s=window.__sfx;
  if(!s||!s.built) return {built:false};
  // peak amplitude of a few decoded buffers
  const peak=(id)=>{ const b=s.buffers[id]; if(!b) return null; const ch=b.getChannelData(0); let m=0; for(let i=0;i<ch.length;i++) m=Math.max(m,Math.abs(ch[i])); return +m.toFixed(3); };
  return { built:true, count:s.buffers.length, ctxState:window.__ex?s.gain?.context.state:'?',
    light1:peak(0), carcollt:peak(2), pos8:peak(21), nitro:peak(7) };
});
console.log('SFX:', JSON.stringify(info));
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
