import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import semver from 'semver'

const pkg = (dependencies = {}, devDependencies = {}) =>
  JSON.stringify({
    name: 'test',
    type: 'module',
    dependencies,
    devDependencies,
  })
const page = (
  body = '<div id="app"></div><script type="module" src="/src/main.js"></script>',
) => `<!doctype html><title>test</title>${body}`

/** Waits until a function returns something truthy. */
async function until(check, what, timeout = 10000) {
  const end = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** Install, render, click, hot update, build. */
const template =
  (
    name,
    { source, keepsState = true, from = 'Get started', to = 'Hot update' },
  ) =>
  async ({ start, edit, build, frame, templates }) => {
    await start(templates[name])
    await frame.getByText(from).first().waitFor()
    // tells full reloads from hot updates
    await frame
      .locator('body')
      .evaluate(() => void (globalThis.notReloaded = true))
    const button = frame.getByRole('button', { name: /count is/i })
    await button.click()
    await frame.getByText(/count is 1/i).waitFor()

    await edit(source, from, to)
    await frame.getByText(to).first().waitFor()
    if (keepsState) {
      assert.ok(
        await frame.locator('body').evaluate(() => globalThis.notReloaded),
        'the page was reloaded',
      )
      assert.match(await button.innerText(), /count is 1/i)
    }
    await build(async (site, files) => {
      await site.getByText(to).first().waitFor()
      await site.getByRole('button', { name: /count is/i }).click()
      await site.getByText(/count is 1/i).waitFor()
      const js = [...files]
        .filter(([path]) => path.endsWith('.js'))
        .map(([, content]) => content.toString())
      assert.ok(
        !js.some(
          (code) =>
            code.includes('react.development') ||
            code.includes('import.meta.hot'),
        ),
        'contains development code',
      )
    })
  }

export const cases = {
  'template react-ts': template('react-ts', { source: 'src/App.tsx' }),
  'template vue-ts': template('vue-ts', {
    source: 'src/components/HelloWorld.vue',
  }),
  // Svelte's hot updates recreate the component
  'template svelte-ts': template('svelte-ts', {
    source: 'src/App.svelte',
    keepsState: false,
  }),
  'template solid-ts': template('solid-ts', {
    source: 'src/App.tsx',
    keepsState: false,
  }),
  'template preact-ts': template('preact-ts', { source: 'src/app.tsx' }),
  // no HMR in these templates, Vite reloads the page
  'template lit-ts': template('lit-ts', {
    source: 'src/my-element.ts',
    from: 'Count is',
    to: 'Hot count is',
    keepsState: false,
  }),
  'template vanilla-ts': template('vanilla-ts', {
    source: 'src/main.ts',
    keepsState: false,
  }),

  async tailwind({ start, edit, build, frame, templates }) {
    await start(templates['react-tailwind'])
    const title = frame.getByRole('heading')
    const style = (name) =>
      title.evaluate((element, name) => getComputedStyle(element)[name], name)
    assert.equal(await style('fontSize'), '30px')
    await edit(
      'src/App.tsx',
      'text-3xl font-bold',
      'text-[41px] font-bold text-red-500',
    )
    await until(
      async () => (await style('fontSize')) === '41px',
      'the new utility class',
    )
    await build(async (site, files) => {
      const css = [...files]
        .find(([path]) => path.endsWith('.css'))[1]
        .toString()
      assert.match(css, /text-red-500/)
      assert.doesNotMatch(css, /text-3xl/)
      await site.getByText('React + Tailwind').waitFor()
    })
  },

  async 'sass, less, postcss and css modules'({ start, build, edit, frame }) {
    await start({
      'package.json': pkg(
        {},
        { sass: '^1.90.0', less: '^4.4.0', autoprefixer: '^10.4.0' },
      ),
      'postcss.config.js': `import autoprefixer from 'autoprefixer'
        export default { plugins: [autoprefixer({ overrideBrowserslist: ['safari 14'] })] }`,
      'index.html': page(
        '<p class="sass">a</p><p class="less">b</p><p id="module">c</p><script type="module" src="/src/main.js"></script>',
      ),
      'src/_vars.scss': '$color: rgb(1, 2, 3);',
      'src/a.scss': `@use './vars'; .sass { color: vars.$color; &:hover { opacity: .5 } }`,
      'src/mixin.less': '.m() { color: rgb(4, 5, 6) }',
      'src/b.less': `@import './mixin.less'; .less { .m(); backdrop-filter: blur(1px); }`,
      'src/c.module.css': '.title { color: rgb(7, 8, 9) }',
      'src/main.js': `import './a.scss'; import './b.less'; import c from './c.module.css'
        document.querySelector('#module').className = c.title`,
    })
    const color = (selector) =>
      frame
        .locator(selector)
        .evaluate((element) => getComputedStyle(element).color)
    await until(async () => (await color('.sass')) === 'rgb(1, 2, 3)', 'sass')
    assert.equal(await color('.less'), 'rgb(4, 5, 6)')
    assert.equal(await color('#module'), 'rgb(7, 8, 9)')
    // a change in an imported file
    await edit('src/_vars.scss', '(1, 2, 3)', '(11, 12, 13)')
    await until(
      async () => (await color('.sass')) === 'rgb(11, 12, 13)',
      'the sass update',
    )
    const files = await build()
    assert.match(
      [...files].find(([path]) => path.endsWith('.css'))[1].toString(),
      /-webkit-backdrop-filter/,
    )
  },

  async 'svelte.config.js and .env files'({ start, frame }) {
    await start({
      'package.json': pkg(
        { svelte: '^5.0.0' },
        { '@sveltejs/vite-plugin-svelte': '^7.0.0' },
      ),
      'vite.config.js': `import { svelte } from '@sveltejs/vite-plugin-svelte'
        export default { plugins: [svelte()] }`,
      'svelte.config.js': `export default { preprocess: { markup: ({ content }) => ({ code: content.replace('REPLACE', 'preprocessed') }) } }`,
      '.env': 'VITE_NAME="from env"\nSECRET=hidden',
      'index.html': page(),
      'src/App.svelte': `<p>REPLACE {import.meta.env.VITE_NAME} {String(import.meta.env.SECRET)}</p>`,
      'src/main.js': `import { mount } from 'svelte'; import App from './App.svelte'; mount(App, { target: document.querySelector('#app') })`,
    })
    await frame.getByText('preprocessed from env undefined').waitFor()
  },

  async 'config features, plugins and restarts'({
    start,
    edit,
    frame,
    errors,
  }) {
    await start({
      'package.json': pkg(),
      'vite.config.ts': `import { defineConfig, type Plugin } from 'vite'
        import { readFileSync } from 'node:fs'
        import { name } from './shared'
        const virtual: Plugin = {
          name: 'virtual',
          resolveId: (id) => id === 'virtual:data' ? '\\0' + id : null,
          load: (id) => id === '\\0virtual:data' ? 'export default ' + JSON.stringify(readFileSync(__dirname + '/data.txt', 'utf8')) : null,
          configureServer(server) {
            server.middlewares.use('/api', (req, res) => {
              let body = ''
              req.on('data', (chunk) => (body += chunk)).on('end', () => {
                res.setHeader('content-type', 'application/json')
                res.end(JSON.stringify({ method: req.method, body }))
              })
            })
          },
        }
        export default defineConfig({ plugins: [virtual], resolve: { alias: { '@': '/src' } }, define: { __NAME__: JSON.stringify(name) } })`,
      'shared.ts': `export const name: string = 'first'`,
      'data.txt': 'virtual data',
      'public/hello.txt': 'public file',
      'index.html': page(),
      'src/pages/one.js': `export default 'one'`,
      'src/pages/two.js': `export default 'two'`,
      'src/main.js': `import data from 'virtual:data'; import one from '@/pages/one.js'; import raw from './pages/two.js?raw'
        const pages = import.meta.glob('./pages/*.js', { eager: true, import: 'default' })
        const text = await (await fetch('/hello.txt')).text()
        const api = await (await fetch('/api', { method: 'POST', body: 'posted' })).json()
        const socket = new WebSocket('ws://localhost:1')
        document.querySelector('#app').textContent = [__NAME__, data, one, raw.length, Object.values(pages).join('+'), text, api.method, api.body, socket.url].join(' | ')`,
    })
    await frame
      .getByText(
        'first | virtual data | one | 20 | one+two | public file | POST | posted | ws://localhost:1/',
      )
      .waitFor()
    await edit('shared.ts', 'first', 'second')
    await frame.getByText('second | virtual data').waitFor()
    // the app's own socket is a real one, and nothing listens on that port
    assert.ok(
      errors.length &&
        errors.every((message) =>
          message.includes(
            "WebSocket connection to 'ws://localhost:1/' failed",
          ),
        ),
      errors.join(),
    )
    errors.length = 0
  },

  async 'file information and directories'({ page, start }) {
    await start({
      'package.json': pkg(),
      'index.html': '<!doctype html>',
      'a.txt': 'four',
    })
    const result = await page.evaluate(async () => {
      const { fs } = server
      await fs.mkdir('one/two')
      const file = await fs.stat('a.txt')
      return {
        size: file.size,
        isRecent: Date.now() - file.mtimeMs < 60000,
        directories: [file, await fs.stat('one/two')].map((s) => s.isDirectory),
        missing: await fs.stat('nope').catch((error) => error.code),
      }
    })
    assert.deepEqual(result, {
      size: 4,
      isRecent: true,
      directories: [false, true],
      missing: 'ENOENT',
    })
  },

  async 'redirects out of the preview'({ start, frame }) {
    await start({
      'package.json': pkg(),
      'vite.config.js': `export default { plugins: [{ name: 'redirect', configureServer: ({ middlewares }) => {
        middlewares.use('/outside', (req, res) => res.writeHead(302, { location: 'http://' + req.headers.host + '/demo/templates.json' }).end())
        middlewares.use('/inside', (req, res) => res.writeHead(302, { location: '/hello.txt' }).end())
      } }] }`,
      'public/hello.txt': 'public file',
      'index.html': page(),
      'src/main.js': `const outside = Object.keys(await (await fetch('/outside')).json()).length
        const inside = await (await fetch('/inside')).text()
        document.querySelector('#app').textContent = [outside > 1, inside].join(' | ')`,
    })
    await frame.getByText('true | public file').waitFor()
  },

  async 'web workers, json and assets'({ start, build, frame }) {
    const check = (locator) =>
      locator.getByText('worker: 42 | json: 1 | asset: 200').waitFor()
    await start({
      'package.json': pkg(),
      'index.html': page(),
      'src/data.json': '{"value":1}',
      'src/big.svg': `<svg xmlns="http://www.w3.org/2000/svg"><!--${'x'.repeat(5000)}--></svg>`,
      'src/double.js': 'export const double = (x) => x * 2',
      'src/worker.js': `import { double } from './double.js'; onmessage = ({ data }) => postMessage(double(data))`,
      'src/main.js': `import Worker from './worker.js?worker'; import { value } from './data.json'; import svg from './big.svg'
        const worker = new Worker(); worker.postMessage(21)
        const answer = await new Promise((resolve) => (worker.onmessage = (event) => resolve(event.data)))
        document.querySelector('#app').textContent = ['worker: ' + answer, 'json: ' + value, 'asset: ' + (await fetch(svg)).status].join(' | ')`,
    })
    await check(frame)
    await build(check)
  },

  async 'installing, optimizing and removing packages'({
    start,
    page: host,
    frame,
    edit,
    errors,
  }) {
    await start({
      'package.json': pkg(),
      'index.html': page(),
      'src/main.js': `document.querySelector('#app').textContent = 'empty'`,
    })
    await frame.getByText('empty').waitFor()
    // CommonJS and ES modules, scoped, and with a dependency in two versions
    await host.evaluate(() =>
      server.install(['lodash@4', 'nanoid', '@floating-ui/dom', 'chalk@4']),
    )
    await edit(
      'src/main.js',
      `document`,
      `import { chunk } from 'lodash'; import { nanoid } from 'nanoid'; import { computePosition } from '@floating-ui/dom'
document`,
    )
    await edit(
      'src/main.js',
      `'empty'`,
      `JSON.stringify(chunk([1, 2, 3], 2)) + nanoid().length + typeof computePosition`,
    )
    await frame.getByText('[[1,2],[3]]21function').waitFor()
    const manifest = JSON.parse(
      await host.evaluate(() => server.fs.readFile('package.json', 'utf8')),
    )
    assert.equal(manifest.dependencies.lodash, '4')
    const lock = JSON.parse(
      await host.evaluate(() =>
        server.fs.readFile('package-lock.json', 'utf8'),
      ),
    )
    assert.match(lock.packages['node_modules/lodash'].version, /^4\./)
    // nothing to do the second time
    assert.equal(await host.evaluate(() => server.install()), 0)
    // removing a dependency removes its files
    await host.evaluate(async () => {
      const manifest = JSON.parse(
        await server.fs.readFile('package.json', 'utf8'),
      )
      delete manifest.dependencies.chalk
      await server.fs.writeFile('package.json', JSON.stringify(manifest))
      await server.install()
    })
    assert.equal(
      await host.evaluate(() => server.fs.exists('node_modules/chalk')),
      false,
    )
    assert.equal(
      await host.evaluate(() =>
        server.fs.exists('node_modules/lodash/lodash.js'),
      ),
      true,
    )
    // Vite answers with 504 and reloads the page when it discovers a new dependency
    assert.deepEqual(
      errors.filter((message) => !message.includes('504')),
      [],
    )
    errors.length = 0
  },

  async 'installs the same versions as npm'({ start, page: host }) {
    // hundreds of packages, with peer dependencies, conflicts and native binaries
    const manifest = pkg({
      '@headlessui/react': '^2.0.0',
      '@reduxjs/toolkit': '^2.0.0',
      antd: '^6.0.0',
      chalk: '^4.0.0',
      express: '^4.0.0',
      react: '^19.0.0',
      'react-dom': '^19.0.0',
      tailwindcss: '^3.0.0',
      eslint: '^9.0.0',
    })
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vite-browser-'))
    await fs.writeFile(path.join(dir, 'package.json'), manifest)
    const npm = promisify(execFile)(
      'npm',
      [
        'install',
        '--package-lock-only',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
      ],
      { cwd: dir },
    )
    await start({
      'package.json': manifest,
      'index.html': page(),
      'src/main.js': '',
    })
    await npm
    const ours = JSON.parse(
      await host.evaluate(() =>
        server.fs.readFile('package-lock.json', 'utf8'),
      ),
    ).packages
    const theirs = JSON.parse(
      await fs.readFile(path.join(dir, 'package-lock.json'), 'utf8'),
    ).packages
    await fs.rm(dir, { recursive: true })
    const name = (location) =>
      location.slice(
        location.lastIndexOf('node_modules/') + 'node_modules/'.length,
      )
    const isNative = (location, { os, cpu }) =>
      os || cpu || name(location) === 'fsevents'
    const versions = (packages) =>
      [
        ...new Set(
          Object.entries(packages)
            .filter(([location, pkg]) => location && !isNative(location, pkg))
            .map(([location, { version }]) => `${name(location)}@${version}`),
        ),
      ].sort()
    assert.ok(versions(theirs).length > 200)
    assert.deepEqual(versions(ours), versions(theirs))

    // which version is on top may differ, but everyone has to find the right one
    for (const [location, { dependencies = {} }] of Object.entries(ours)) {
      for (const [dependency, range] of Object.entries(dependencies)) {
        let dir = location
        while (!ours[path.posix.join(dir, 'node_modules', dependency)] && dir)
          dir = dir.replace(/(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+$/, '')
        const { version } =
          ours[path.posix.join(dir, 'node_modules', dependency)] ?? {}
        assert.ok(
          version && semver.satisfies(version, range),
          `${location} needs ${dependency}@${range}, found ${version}`,
        )
      }
    }
  },

  async 'errors are reported and recoverable'({
    start,
    edit,
    page: host,
    frame,
    errors,
    logs,
  }) {
    await start({
      'package.json': pkg(),
      'index.html': page(),
      'src/main.js': `import { text } from './text.js'; document.querySelector('#app').textContent = text; import.meta.hot.accept()`,
      'src/text.js': `export const text = 'works'`,
    })
    await frame.getByText('works').waitFor()
    await edit('src/text.js', `'works'`, `'broken`)
    await frame.locator('vite-error-overlay').waitFor()
    assert.ok(
      logs.some(
        ({ level, message }) =>
          level === 'error' && message.includes('text.js'),
      ),
    )
    await edit('src/text.js', `'broken`, `'works again'`)
    await frame.getByText('works again').waitFor()

    const failure = (specs) =>
      host.evaluate(
        (specs) =>
          server.install(specs).then(
            () => '',
            (error) => error.message,
          ),
        specs,
      )
    assert.match(await failure(['this-package-does-not-exist-9f3a']), /404/)
    logs.length = errors.length = 0
  },

  async 'two servers on one page, and closing'({ start, page: host, frame }) {
    const files = (text) => ({
      'package.json': pkg(),
      'index.html': page(),
      'src/main.js': `document.querySelector('#app').textContent = '${text}'; import.meta.hot.accept()`,
    })
    await start(files('first'))
    await frame.getByText('first').waitFor()
    await host.evaluate(async (files) => {
      const { createBrowserServer } = await import('/index.js')
      globalThis.second = await createBrowserServer({ files })
      const iframe = document.createElement('iframe')
      iframe.id = 'second'
      iframe.src = second.url
      document.body.append(iframe)
    }, files('second'))
    await host.frameLocator('#second').getByText('second').waitFor()
    await host.evaluate(() =>
      server.fs.writeFile(
        'src/main.js',
        `document.querySelector('#app').textContent = 'changed'; import.meta.hot.accept()`,
      ),
    )
    await frame.getByText('changed').waitFor()
    assert.equal(
      await host.frameLocator('#second').locator('#app').innerText(),
      'second',
    )
    await host.evaluate(() => server.close())
    assert.match(
      await host.evaluate(() =>
        server.restart().catch((error) => error.message),
      ),
      /closed/,
    )
    await host.frameLocator('#second').getByText('second').waitFor()
  },

  async 'demo page'({ page: host }) {
    await host.goto(new URL('/demo/?template=vanilla-ts', host.url()).href)
    const status = (text) =>
      host.locator('#status').filter({ hasText: text }).waitFor()
    // the locators see through the shadow roots, `innerText` does not
    const line = (text) =>
      host.locator('#code [data-line]').filter({ hasText: text }).first()
    const file = (name) =>
      host.locator(`#files [data-item-path="${name}"]`).first()
    await status('Ready')

    await line('Get started').getByText('Get started').first().click()
    // the editor only knows the caret after `selectionchange`, ~10ms later
    await host.waitForTimeout(100)
    await host.keyboard.press('Home')
    await host.keyboard.type('<b>Typed</b>')
    await host.frameLocator('#preview').getByText('Typed').waitFor()

    await host.click('#view-changes')
    await host
      .locator('#code [data-line-type="change-addition"]')
      .filter({ hasText: 'Typed' })
      .first()
      .waitFor()

    await file('package.json').click()
    await host.getByText('No changes in package.json').waitFor()
    await host.click('#view-code')
    await line('"typescript"').waitFor()
    await host.fill('#package', 'nanoid')
    await host.click('#add button')
    await status('Installed')
    await line('"nanoid"').waitFor()

    // edits survive opening another file
    await file('src/main.ts').click()
    await line('Typed').waitFor()
    await host.click('#build')
    await status('Built')

    const background = () =>
      host.evaluate(() => getComputedStyle(document.body).backgroundColor)
    await host.click('#theme-button')
    await host.selectOption('#theme', 'dracula')
    await until(
      async () => (await background()) === 'rgb(40, 42, 54)',
      'the theme',
    )
    // the arrow keys are enough, and Escape goes back
    await host.focus('#theme')
    await host.keyboard.press('ArrowDown')
    assert.equal(await host.inputValue('#theme'), 'dracula-soft')
    await host.keyboard.press('ArrowUp')
    await host.keyboard.press('Enter')
    await host.locator('#theme').waitFor({ state: 'hidden' })
    await host.click('#theme-button')
    await host.keyboard.press('ArrowUp')
    await until(
      async () => (await background()) !== 'rgb(40, 42, 54)',
      'the previous theme',
    )
    await host.keyboard.press('Escape')
    await until(
      async () => (await background()) === 'rgb(40, 42, 54)',
      'the original theme',
    )
    await host.locator('#theme').waitFor({ state: 'hidden' })
    // the open editor is still the same one
    await line('Typed').getByText('Typed').first().click()
    await host.waitForTimeout(100)
    await host.keyboard.type('Again')
    await line('Again').waitFor()
    await host.click('#theme-button')
    await host.selectOption('#theme', 'github-light')
    await host.press('#theme', 'Enter')
    await until(
      async () => (await background()) === 'rgb(255, 255, 255)',
      'the theme',
    )
    await line('Again').waitFor()
    await host.reload()
    await status('Ready')
    assert.equal(await host.inputValue('#theme'), 'github-light')
    assert.equal(await background(), 'rgb(255, 255, 255)')
  },
}
