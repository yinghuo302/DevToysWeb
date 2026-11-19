'use strict'
const http=require('node:http'),fs=require('node:fs'),path=require('node:path')
const ROOT='/home/zanilia/program/Typora/DevToysWeb/dist',PORT=8190
const M={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.woff2':'font/woff2','.svg':'image/svg+xml'}
const s=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';fs.readFile(path.join(ROOT,p),(e,b)=>{if(e){r.writeHead(404);return r.end()}r.writeHead(200,{'Content-Type':M[path.extname(p)]||'application/octet-stream'});r.end(b)})})
;(async()=>{
 await new Promise(r=>s.listen(PORT,'127.0.0.1',r))
 const {chromium}=require('/home/zanilia/.npm/_npx/9b9809298fe40d2c/node_modules/playwright-core')
 const b=await chromium.launch({executablePath:'/home/zanilia/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'],
  env:{...process.env,LD_LIBRARY_PATH:'/home/zanilia/program/Typora/markdown-live/.runtime-libs/root/usr/lib/x86_64-linux-gnu'}})
 const page=await b.newPage()
 await page.goto('http://127.0.0.1:'+PORT+'/zh-CN/text/markdown-preview/',{waitUntil:'load'})
 const fr=page.frameLocator('iframe[src*="markdown-editor"]')
 await fr.locator('#write').waitFor({state:'visible',timeout:20000})
 await page.waitForTimeout(1500)
 console.log('before:',await fr.locator('#write').evaluate(el=>({bg:getComputedStyle(el).backgroundColor,themeHref:document.getElementById('theme_css').getAttribute('href'),theme:window.__ed__.getTheme()})))
 await fr.locator('#write').evaluate(()=>window.__ed__.setTheme('dark'))
 await page.waitForTimeout(1200)
 console.log('after dark:',await fr.locator('#write').evaluate(el=>({bg:getComputedStyle(el).backgroundColor,themeHref:document.getElementById('theme_css').getAttribute('href'),theme:window.__ed__.getTheme(),htmlAttr:document.documentElement.getAttribute('data-markdown-live-theme'),
    bgVar:getComputedStyle(document.documentElement).getPropertyValue('--bg-color').trim(),
    demoVar:getComputedStyle(document.documentElement).getPropertyValue('--demo-bg').trim(),
    sheets:[...document.styleSheets].filter(x=>x.href).map(x=>x.href.split('/').pop())})))
 await b.close();s.close()
})().catch(e=>{console.error(e);s.close()})
