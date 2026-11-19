'use strict'
const http=require('node:http'),fs=require('node:fs'),path=require('node:path')
const ROOT='/home/zanilia/program/Typora/DevToysWeb/dist',PORT=8189
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'}
const server=http.createServer((req,res)=>{let p=decodeURIComponent(req.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';const f=path.join(ROOT,p);fs.readFile(f,(e,b)=>{if(e){res.writeHead(404);return res.end('404 '+p)}res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'});res.end(b)})})
;(async()=>{
 await new Promise(r=>server.listen(PORT,'127.0.0.1',r))
 const {chromium}=require('/home/zanilia/.npm/_npx/9b9809298fe40d2c/node_modules/playwright-core')
 const b=await chromium.launch({executablePath:'/home/zanilia/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'],
  env:{...process.env,LD_LIBRARY_PATH:'/home/zanilia/program/Typora/markdown-live/.runtime-libs/root/usr/lib/x86_64-linux-gnu'}})
 const page=await b.newPage()
 const logs=[]
 page.on('console',m=>logs.push('[console '+m.type()+'] '+m.text().slice(0,250)))
 page.on('pageerror',e=>logs.push('[PAGEERROR] '+(e.stack||e.message).slice(0,700)))
 page.on('requestfailed',r=>logs.push('[REQFAIL] '+r.url()+' :: '+(r.failure()||{}).errorText))
 page.on('response',r=>{if(r.status()>=400)logs.push('[HTTP'+r.status()+'] '+r.url())})
 await page.goto('http://127.0.0.1:'+PORT+'/zh-CN/text/markdown-preview/',{waitUntil:'load'})
 await page.waitForTimeout(4000)
 const fr=page.frames().find(f=>f.url().includes('markdown-editor'))
 console.log('frames:',page.frames().map(f=>f.url()).join('\n  '))
 if(fr){
  console.log('\n=== iframe state ===')
  console.log(await fr.evaluate(()=>JSON.stringify({
   ready:typeof window.__ed__, status:document.querySelector('#tl-status')&&document.querySelector('#tl-status').textContent,
   write:!!document.querySelector('#write'), blocks:document.querySelectorAll('#write [cid]').length,
   srcScripts:[...document.querySelectorAll('script[src]')].map(s=>s.getAttribute('src')),
   _options:typeof window._options+' / '+JSON.stringify(window._options),
   documentState:typeof window._documentState,
   typoraLiveEnv:typeof window.MarkdownLiveEnv, frameHost:typeof window.MarkdownFrameHost, mount:typeof window.MarkdownLive
  },null,2)))
 }
 console.log('\n=== logs ===\n'+logs.slice(0,30).join('\n'))
 await b.close();server.close()
})().catch(e=>{console.error(e);server.close()})
