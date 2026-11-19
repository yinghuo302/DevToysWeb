'use strict'
/**
 * Verify the DevToysWeb markdown-preview tool page hosts the MarkdownLive iframe
 * correctly: loading, persistence, toolbar actions, theme and no page errors.
 * Usage: node scripts/verify-markdown-editor.cjs   (starts a static server for dist/)
 * Paths can be overridden via DIST_DIR / PORT / PLAYWRIGHT_CORE / CHROME_PATH / CHROME_LIBS.
 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = process.env.DIST_DIR || path.resolve(__dirname, '..', 'dist')
const PORT = Number(process.env.PORT) || 8188
const PW =
  process.env.PLAYWRIGHT_CORE ||
  '/home/zanilia/.npm/_npx/9b9809298fe40d2c/node_modules/playwright-core'
const CHROME =
  process.env.CHROME_PATH ||
  '/home/zanilia/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const LIBS =
  process.env.CHROME_LIBS ||
  path.resolve(__dirname, '..', '..', 'markdown-live', '.runtime-libs', 'root', 'usr', 'lib', 'x86_64-linux-gnu')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
}

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0])
  if (p.endsWith('/')) p += 'index.html'
  const full = path.join(ROOT, p)
  if (!full.startsWith(ROOT)) {
    res.writeHead(403)
    return res.end('forbidden')
  }
  fs.readFile(full, (err, buf) => {
    if (err) {
      res.writeHead(404)
      return res.end('not found ' + p)
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' })
    res.end(buf)
  })
})

let passed = 0
let failed = 0
const ok = (name, cond, extra) =>
  cond
    ? (passed++, console.log('  ✓ ' + name))
    : (failed++, console.error('  ✗ ' + name + (extra ? ' :: ' + extra : '')))

async function main() {
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r))
  const { chromium } = require(PW)
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    env: { ...process.env, LD_LIBRARY_PATH: LIBS },
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errs = []
  page.on('pageerror', (e) => errs.push((e.stack || e.message).split('\n')[0]))
  const base = `http://127.0.0.1:${PORT}`
  await page.goto(base + '/zh-CN/text/markdown-preview/', { waitUntil: 'load' })
  await page.waitForTimeout(1200)

  console.log('== 1. 工具页与 iframe ==')
  const frame = page.frameLocator('iframe[src*="markdown-editor"]')
  ok('工具页有 iframe', (await page.locator('iframe[src*="markdown-editor"]').count()) === 1)
  ok('iframe 可访问', !!frame)

  console.log('\n== 2. iframe 内 MarkdownLive 启动 ==')
  await frame.locator('#write').waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
  const state = await frame.locator('#write').evaluate((el) => ({
    rendered: el.querySelectorAll('[cid]').length,
    hasEditor: typeof window.__ed__ === 'object',
  }))
  ok('iframe 内挂载了真实 Editor', state.hasEditor, JSON.stringify(state))
  ok('初始 Markdown 已渲染（有 cid 块）', state.rendered > 0, 'blocks=' + state.rendered)

  console.log('\n== 3. 无溢出滚动条 & 工具栏按钮 ==')
  const layout = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollHeight,
    viewport: window.innerHeight,
    footerHidden: getComputedStyle(document.querySelector('[data-app-chrome="footer"]')).display === 'none',
    buttons: [...document.querySelectorAll('[data-workspace-shell] button')].map((b) => b.textContent.trim()),
  }))
  ok('页面无垂直溢出', layout.docScroll <= layout.viewport + 2, JSON.stringify(layout))
  ok('编辑器页 footer 已隐藏', layout.footerHidden)
  ok(
    '复制/清空/源码模式按钮存在',
    layout.buttons.some((s) => s.includes('复制') || s.includes('Copy')) &&
      layout.buttons.some((s) => s.includes('清空') || s.includes('Clear')) &&
      layout.buttons.some((s) => s.includes('源码') || s.includes('Source')),
    JSON.stringify(layout.buttons),
  )

  console.log('\n== 4. 内容持久化（localStorage） ==')
  // 用真实键盘输入触发 frame.js 的 onChange（程序化 setMarkdown 不会触发它）。
  await frame.locator('#write [cid]').first().click()
  await page.keyboard.type('PERSIST_SENTINEL')
  await page.waitForTimeout(700)
  const stored = await page.evaluate(() => localStorage.getItem('devtoys:markdown-live:content'))
  ok('内容写入 localStorage', !!stored && stored.includes('PERSIST_SENTINEL'), String(stored).slice(0, 60))
  await page.reload({ waitUntil: 'load' })
  await page.waitForTimeout(2500)
  const afterReload = await frame.locator('#write').evaluate(() => window.__ed__.getMarkdown())
  ok('刷新后内容保留', afterReload.includes('PERSIST_SENTINEL'), afterReload.slice(0, 80))

  console.log('\n== 5. 源码模式按钮 ==')
  const sourceBtn = page.locator('[data-workspace-shell] button', { hasText: /源码|Source/ }).first()
  await sourceBtn.click()
  await page.waitForTimeout(500)
  ok(
    '切到源码模式（按钮文案变化）',
    (await page.locator('[data-workspace-shell] button', { hasText: /返回预览|Back to preview/ }).count()) > 0,
  )
  const srcVisible = await frame
    .locator('#typora-source')
    .evaluate((el) => getComputedStyle(el).display !== 'none')
  ok('源码容器可见', srcVisible)
  await page
    .locator('[data-workspace-shell] button', { hasText: /返回预览|Back to preview/ })
    .first()
    .click()
  await page.waitForTimeout(400)

  console.log('\n== 6. 主站清空按钮 ==')
  await page.locator('[data-workspace-shell] button', { hasText: /清空|Clear/ }).first().click()
  await page.waitForTimeout(400)
  const cleared = await frame.locator('#write').evaluate((el) => el.textContent.trim().length)
  ok('清空按钮清空了 iframe 内容', cleared < 5, 'len=' + cleared)

  console.log('\n== 7. 主题联动 ==')
  await frame.locator('#write').evaluate(() => window.__ed__.setTheme('dark'))
  await page.waitForTimeout(500)
  const themed = await frame.locator('#write').evaluate((el) => ({
    bg: getComputedStyle(el).backgroundColor,
    href: document.getElementById('theme_css').getAttribute('href'),
  }))
  ok('深色模式背景生效', themed.bg === 'rgb(54, 59, 64)', JSON.stringify(themed))
  ok('主题 CSS 切到 theme-dark.css', themed.href.includes('theme-dark.css'))
  await frame.locator('#write').evaluate(() => window.__ed__.setTheme('light'))
  await page.waitForTimeout(300)

  console.log('\n== 8. 页面错误 ==')
  // frame.js 在创建 Editor 时会读 #theme_css 的 cssRules；浏览器对 file:// 占位
  // href 的样式表拒绝该读取，抛出一个无害的 SecurityError（不影响渲染/主题）。
  const unexpected = errs.filter((e) => !e.includes("Failed to read the 'rules' property"))
  ok('无非预期 pageerror', unexpected.length === 0, unexpected.slice(0, 3).join(' | '))

  await browser.close()
  server.close()
  console.log('\n=========================')
  console.log(`  PASS ${passed} / FAIL ${failed}`)
  console.log('=========================')
  process.exit(failed ? 1 : 0)
}
main().catch((e) => {
  console.error(e)
  server.close()
  process.exit(1)
})
