import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-chromium'

/** Starts the demo server and a browser, `page` has `createBrowserServer` as a global. */
export async function launch() {
  const bin = fileURLToPath(
    new URL('../bin/vite-in-browser.js', import.meta.url),
  )
  const child = spawn(process.execPath, [bin, 'demo', '--port', '0'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = await new Promise((resolve) =>
    child.stdout.on('data', (data) =>
      resolve(/http:\S+/.exec(String(data))[0]),
    ),
  )
  const browser = await chromium.launch({
    // for environments with a preinstalled browser or without direct network access
    executablePath: process.env.CHROMIUM_PATH || undefined,
    proxy: process.env.HTTPS_PROXY
      ? { server: process.env.HTTPS_PROXY, bypass: 'localhost' }
      : undefined,
  })
  return {
    url,
    browser,
    async close() {
      await browser.close()
      child.kill()
    },
  }
}
