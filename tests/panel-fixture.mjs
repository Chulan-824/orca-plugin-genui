// Node 24+ with Playwright and its Chromium browser installed for testing only.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')

export async function openPanel(t, overrides = {}) {
  const browser = await chromium.launch()
  const errors = []
  t.after(async () => {
    await browser.close()
    assert.deepEqual(errors, [])
  })
  const page = await browser.newPage({ viewport: { width: 349, height: 900 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  // Serve the real panel modules without a web server or external network access.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://panel.invalid' || !url.pathname.startsWith('/src/')) return route.abort()
    const file = new URL('..' + url.pathname, import.meta.url)
    if (url.pathname.endsWith('.ts')) {
      const body = stripTypeScriptTypes(await readFile(file, 'utf8'))
      return route.fulfill({ body, contentType: 'text/javascript' })
    }
    return route.fulfill({ path: fileURLToPath(file) })
  })

  const handlers = {
    'gallery.list': () => ({ examples: [] }),
    'live.list': () => ({ entries: [] }),
    'mcp.status': () => ({ running: true, port: 41927 }),
    ...overrides,
  }
  await page.exposeFunction('request', (name, args) => handlers[name](args))
  await page.addInitScript(() => {
    window.orca = {
      plugin: { request: window.request, on() {} },
      storage: {
        get: async (key) => localStorage.getItem(key),
        set: async (key, value) => localStorage.setItem(key, value),
      },
    }
  })
  await page.goto('https://panel.invalid/src/panel.html')
  await page.locator('.nav-tab.is-active').waitFor()
  return page
}
