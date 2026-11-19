'use strict'
/** Reproduce the dev-mode "stuck on Loading editor…" bug after a page refresh. */
const { chromium } = require(
  process.env.PLAYWRIGHT_CORE ||
    '/home/zanilia/.npm/_npx/9b9809298fe40d2c/node_modules/playwright-core',
)
const path = require('node:path')

const CHROME =
  process.env.CHROME_PATH ||
  '/home/zanilia/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const LIBS =
  process.env.CHROME_LIBS ||
  path.resolve(__dirname, '..', '..', 'markdown-live', '.runtime-libs', 'root', 'usr', 'lib', 'x86_64-linux-gnu')
const URL = process.env.TOOL_URL || 'http://localhost:3000/zh-CN/text/markdown-preview/'

async function inspect(page, label) {
  const overlay = page.locator('text=正在加载编辑器…')
  const count = await overlay.count().catch(() => 0)
  const visible = count > 0 ? await overlay.first().isVisible().catch(() => false) : false
  const fr = page.frames().find((f) => f.url().includes('markdown-editor'))
  const child = fr
    ? await fr
        .evaluate(() => ({
          ed: typeof window.__ed__,
          status: document.querySelector('#tl-status')?.textContent,
          blocks: document.querySelectorAll('#write [cid]').length,
        }))
        .catch((e) => ({ error: String(e) }))
    : null
  console.log(label, JSON.stringify({ loadingOverlayVisible: visible, child }))
  return !visible
}

;(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    env: { ...process.env, LD_LIBRARY_PATH: LIBS },
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(URL, { waitUntil: 'load' })
  await page.waitForTimeout(4000)
  const first = await inspect(page, 'first load:')
  await page.reload({ waitUntil: 'load' })
  await page.waitForTimeout(4000)
  const second = await inspect(page, 'after reload:')
  await browser.close()
  console.log('RESULT:', first && second ? 'OK' : 'STALL REPRODUCED')
  process.exit(first && second ? 0 : 1)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
