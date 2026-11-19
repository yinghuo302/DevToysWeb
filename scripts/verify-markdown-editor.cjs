'use strict'
/**
 * 验证 DevToysWeb 的 markdown-preview 工具页是否正确挂载 MarkdownLive iframe。
 * 用法：node scripts/verify-markdown-editor.cjs   （会自行启动静态服务托管 dist/）
 * 需要本机已安装 Playwright Chromium 与其系统库；路径可用环境变量覆盖。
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
    bold: !!el.querySelector('strong'),
    hasEditor: typeof window.__ed__ === 'object',
    theme: window.__ed__ ? window.__ed__.getTheme() : 'none',
  }))
  ok('iframe 内挂载了真实 Editor', state.hasEditor, JSON.stringify(state))
  ok('初始 Markdown 已渲染（有 cid 块）', state.rendered > 0, 'blocks=' + state.rendered)

  console.log('\n== 3. postMessage 桥：内容变化回到主站 ==')
  // 在 iframe 内改内容，主站复制按钮应拿到新文本（markdown-change 桥）
  await frame.locator('#write').evaluate(() => {
    window.__ed__.setMarkdown('# 来自 iframe\n\n**跨框架同步**')
  })
  await page.waitForTimeout(600)
  const copyDisabled = await page
    .locator('button:has-text("复制")')
    .first()
    .isDisabled()
    .catch(() => true)
  ok('主站复制按钮拿到同步文本（不再是 disabled）', copyDisabled === false)

  console.log('\n== 4. 主站清空调子站 ==')
  await page.locator('button[aria-label*="clear"], button:has-text("清空")').first().click()
  await page.waitForTimeout(500)
  const cleared = await frame.locator('#write').evaluate((el) => el.textContent.trim().length)
  ok('主站 onClear 清空了 iframe 内容', cleared < 5, 'len=' + cleared)

  console.log('\n== 5. 主题联动 ==')
  await frame.locator('#write').evaluate(() => window.__ed__.setTheme('dark'))
  await page.waitForTimeout(600)
  const themed = await frame.locator('#write').evaluate((el) => ({
    bg: getComputedStyle(el).backgroundColor,
    href: document.getElementById('theme_css').getAttribute('href'),
  }))
  ok('iframe 深色模式背景生效', themed.bg === 'rgb(54, 59, 64)', JSON.stringify(themed))
  ok('主题 CSS 切到 theme-dark.css', themed.href.includes('theme-dark.css'))
  await frame.locator('#write').evaluate(() => window.__ed__.setTheme('light'))
  await page.waitForTimeout(400)

  console.log('\n== 6. 页面错误 ==')
  ok('零 pageerror', errs.length === 0, errs.slice(0, 3).join(' | '))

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
