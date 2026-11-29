import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { homedir } from 'node:os'; import { join } from 'node:path';
const ROOT='/Users/valentin/projects/dosgames/NitroRacers';
const DIR='/private/tmp/claude-501/-Users-valentin-projects-dosgames-NitroRacers/504d43a5-25bb-4404-b3fe-e80b25ef8f94/scratchpad';
process.env.NO_OPEN='1';
const exe=join(homedir(),'Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const srv=await createServer({ root:ROOT, server:{port:5210,strictPort:true,open:false}, logLevel:'warn' }); await srv.listen();
const browser=await chromium.launch({ executablePath:exe, headless:true });
const page=await browser.newPage({ viewport:{width:1200,height:800} });
const logs=[]; page.on('pageerror',e=>logs.push('PAGEERROR: '+e.message));
await page.goto('http://localhost:5210/game.html',{waitUntil:'load'});
await page.waitForFunction(()=>window.__ex && document.getElementById('status').textContent.includes('CD image'),{timeout:30000});
await page.waitForSelector('.introHint',{timeout:15000}).catch(()=>{}); await page.keyboard.press('Space'); await page.waitForTimeout(450); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); await page.keyboard.press('Enter');
await page.waitForFunction(()=>document.getElementById('stage').style.display!=='flex',{timeout:6000}).catch(()=>{});

// --- GAMEWON ending clip inside CONGRATULATIONS ---
const S = await page.evaluate(()=>window.__SCREEN);
// drive the win ending directly: show CONGRATU then play GAMEWON overlay (mimic showChampEnding win)
await page.evaluate(async(S)=>{
  document.getElementById('stage').style.display='flex';
  await window.__showScreen(S.CONGRATU, []);
}, S);
// capture two frames ~500ms apart to prove the clip advances
function canvasHash(){ return page.evaluate(()=>{ const g=document.getElementById('game'); const d=g.getContext('2d').getImageData(160,160,320,200).data; let s=0,lit=0; for(let i=0;i<d.length;i+=4){ s=(s+d[i]+d[i+1]+d[i+2])>>>0; if(d[i]>16||d[i+1]>16||d[i+2]>16)lit++; } return {s,lit:+(lit/(320*200)).toFixed(3)}; }); }
// use the real animPlayer via showChampEnding path isn't exposed; drive overlay manually
await page.evaluate(async()=>{
  const ex=window.__ex, mem8=()=>new Uint8Array(ex.memory.buffer), gctx=document.getElementById('game').getContext('2d');
  async function fetchRange(off,len){ const r=await fetch('./game/CD/NITRO.bin',{headers:{Range:`bytes=${off}-${off+len-1}`}}); return new Uint8Array(await r.arrayBuffer()); }
  async function drive(fn){ for(let i=0;i<20000;i++){ const s=fn(); if(s===0)return; if(s===2)throw 0; const off=ex.cd_pending_off()>>>0,len=ex.cd_pending_len()>>>0; const b=await fetchRange(off,len); const p=ex.alloc(len); mem8().set(b,p); ex.cd_provide(off,p,len);} }
  await drive(()=>ex.load_anim(0));
  window.__step=()=>{ ex.anim_next(); ex.overlay_anim_on_screen(160,160,0); const p=ex.screen_ptr(),w=ex.screen_w(),h=ex.screen_h(); const img=new ImageData(w,h); img.data.set(mem8().subarray(p,p+w*h*4)); gctx.putImageData(img,0,0); };
});
await page.evaluate(()=>{ for(let k=0;k<5;k++) window.__step(); });
const gw1=await canvasHash();
await page.screenshot({path:join(DIR,'anim_gamewon.png')});
await page.evaluate(()=>{ for(let k=0;k<20;k++) window.__step(); });
const gw2=await canvasHash();
await page.screenshot({path:join(DIR,'anim_gamewon2.png')});
console.log('GAMEWON frame A:', JSON.stringify(gw1), ' frame B:', JSON.stringify(gw2), ' changed:', gw1.s!==gw2.s);

// --- shop clips: run a mgmt race, finish, go to shop, verify preview canvas has content ---
await page.evaluate(()=>{ document.getElementById('stage').style.display='none'; });
await page.click('#modeSeg button[data-mode="mgmt"]');
await page.click('#go');
await page.waitForFunction(()=>document.getElementById('stage').style.display==='flex',{timeout:20000});
await page.waitForTimeout(2500);
await page.evaluate(()=>window.__ex.dbg_finish());
await page.waitForTimeout(1200);
await page.click('.panelBar #nextRace'); // "To the shop"
await page.waitForSelector('#shopAnim',{timeout:10000});
await page.waitForTimeout(1500); // let the clip load + play
const shopA=await page.evaluate(()=>{ const c=document.getElementById('shopAnim'); const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let lit=0; for(let i=0;i<d.length;i+=4) if(d[i]>16||d[i+1]>16||d[i+2]>16)lit++; return +(lit/(c.width*c.height)).toFixed(3); });
await page.screenshot({path:join(DIR,'anim_shop.png')});
// hover another category
await page.evaluate(()=>{ document.querySelectorAll('.shopRow')[2].dispatchEvent(new Event('mouseenter')); });
await page.waitForTimeout(1500);
const shopCap=await page.evaluate(()=>document.getElementById('shopAnimCap').textContent);
const shopB=await page.evaluate(()=>{ const c=document.getElementById('shopAnim'); const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let lit=0; for(let i=0;i<d.length;i+=4) if(d[i]>16||d[i+1]>16||d[i+2]>16)lit++; return +(lit/(c.width*c.height)).toFixed(3); });
await page.screenshot({path:join(DIR,'anim_shop2.png')});
console.log('shop preview litFrac A:', shopA, ' after hover Engine:', shopB, ' cap:', shopCap);
console.log('ERRORS:', logs.join(' | ')||'none');
await browser.close(); await srv.close();
