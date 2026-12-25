// End-to-end tests: installs real packages from npm and runs them in Chromium.
// Usage: node test/run.js [filter]
import assert from 'node:assert/strict'
import { cases } from './cases.js'
import { launch } from './harness.js'

const filter = process.argv[2]
const selected = Object.entries(cases).filter(
  ([name]) => !filter || name.includes(filter),
)
const { url, browser, close } = await launch()
const isolation = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
}

async function runCase(name, run) {
  // separate contexts have separate caches, so that every test installs from npm
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors = []
  const logs = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on(
    'console',
    (message) => message.type() === 'error' && errors.push(message.text()),
  )
  await page.exposeFunction('testLog', (level, message) =>
    logs.push({ level, message }),
  )
  await page.route('**/host.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      headers: isolation,
      body: '<!doctype html><link rel="icon" href="data:,"><iframe></iframe>',
    }),
  )
  await page.goto(`${url}host.html`)
  const started = performance.now()
  try {
    await run({
      page,
      logs,
      errors,
      frame: page.frameLocator('iframe').first(),
      templates: await (await fetch(`${url}demo/templates.json`)).json(),
      /** Starts a server and shows its preview. */
      start: (files, options) =>
        page.evaluate(
          async ([files, options]) => {
            const { createBrowserServer } = await import('/index.js')
            const decode = (content) =>
              typeof content === 'string'
                ? content
                : Uint8Array.from(atob(content.base64), (c) => c.charCodeAt(0))
            globalThis.server = await createBrowserServer({
              files: Object.fromEntries(
                Object.entries(files).map(([path, content]) => [
                  path,
                  decode(content),
                ]),
              ),
              onLog: ({ level, message }) => testLog(level, message),
              ...options,
            })
            document.querySelector('iframe').src = server.url
          },
          [files, options],
        ),
      edit: (path, from, to) =>
        page.evaluate(
          async ([path, from, to]) => {
            const content = await server.fs.readFile(path, 'utf8')
            if (!content.includes(from))
              throw new Error(`${path} does not contain ${from}`)
            await server.fs.writeFile(path, content.replaceAll(from, to))
          },
          [path, from, to],
        ),
      /** Builds, then opens the output as a static site in a second page. */
      async build(check) {
        const output = await page.evaluate(async () => {
          const result = await server.build()
          return Object.entries(result).map(([path, content]) => [
            path,
            Array.from(content),
          ])
        })
        const files = new Map(
          output.map(([path, content]) => [`/${path}`, Buffer.from(content)]),
        )
        const site = await context.newPage()
        site.on('pageerror', (error) => errors.push(`build: ${error.message}`))
        await site.route('http://build.test/**', (route) => {
          const path = new URL(route.request().url()).pathname
          const body = files.get(path === '/' ? '/index.html' : path)
          const type = {
            html: 'text/html',
            js: 'text/javascript',
            css: 'text/css',
            svg: 'image/svg+xml',
          }[path === '/' ? 'html' : path.split('.').pop()]
          return body
            ? route.fulfill({
                body,
                contentType: type ?? 'application/octet-stream',
              })
            : route.fulfill({ status: 404, body: '' })
        })
        await site.goto('http://build.test/')
        await check?.(site, files)
        await site.close()
        return files
      },
    })
    const problems = [
      ...errors,
      ...logs
        .filter(({ level }) => level === 'error')
        .map(({ message }) => message),
    ]
    assert.deepEqual(problems, [], 'errors were logged')
    console.log(
      `✓ ${name} (${((performance.now() - started) / 1000).toFixed(1)}s)`,
    )
    return true
  } catch (error) {
    console.error(`✗ ${name}\n${String(error.stack).slice(0, 1500)}`)
    for (const { level, message } of logs
      .filter((log) => log.level !== 'info')
      .slice(0, 5))
      console.error(`  [${level}] ${message.slice(0, 600)}`)
    for (const message of errors.slice(0, 5))
      console.error(`  [page] ${message.slice(0, 400)}`)
    return false
  } finally {
    await context.close()
  }
}

// a few at a time: each one runs a bundler with several threads
const queue = [...selected]
let failed = 0
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift())
      if (!(await runCase(...next))) failed++
  }),
)
await close()
console.log(`${selected.length - failed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
