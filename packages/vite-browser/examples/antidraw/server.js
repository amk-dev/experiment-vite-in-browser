// Antidraw's workspaces in a browser tab: the list and the canvas are Antidraw's
// own components, and every workspace runs in its own vite-browser.
//
// This server only hands out files. It never writes to Antidraw's data.
//
//   node examples/antidraw/server.js [--port 5190] [--repo ~/personal/antidraw]
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '5190' },
    repo: {
      type: 'string',
      default: path.join(os.homedir(), 'personal/antidraw'),
    },
    data: {
      type: 'string',
      default:
        process.env.ANTIDRAW_ROOT ?? path.join(os.homedir(), '.antidraw'),
    },
  },
})
const port = Number(values.port)
const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(here, '../../dist')
const shell = path.join(values.repo, 'packages/shell')

const db = new DatabaseSync(path.join(values.data, 'antidraw.db'), {
  readOnly: true,
  timeout: 5000,
})

// #region Antidraw's data

const workspaceDir = (id) => path.join(values.data, 'workspaces', id)
const sourceDir = (id) => path.join(workspaceDir(id), 'source')
const thumbnailFile = (id) => path.join(workspaceDir(id), 'thumbnail.jpg')
const exists = (id) =>
  !!db.prepare('select 1 from workspaces where id = ?').get(id)

/** Like `listWorkspaces()` in the shell's workspace.service.ts. */
function listWorkspaces() {
  const active = new Map(
    db
      .prepare(
        `select c.workspace_id id, max(m.created_at) at from conversations c
         join messages m on m.seq =
           (select max(n.seq) from messages n where n.conversation_id = c.id)
         group by c.workspace_id`,
      )
      .all()
      .map(({ id, at }) => [id, at]),
  )
  return db
    .prepare(
      `select id, name, site_url siteUrl, created_at createdAt
       from workspaces order by created_at desc`,
    )
    .all()
    .map((workspace) => {
      const stat = fs.statSync(thumbnailFile(workspace.id), {
        throwIfNoEntry: false,
      })
      return {
        ...workspace,
        createdAt: new Date(workspace.createdAt).toISOString(),
        lastActiveAt: active.get(workspace.id) ?? workspace.createdAt,
        thumbnailVersion: stat ? Math.round(stat.mtimeMs) : null,
      }
    })
}

const COMPONENTS = 'src/components/user-components'
const textRE =
  /\.(?:[cm]?[jt]sx?|css|scss|sass|less|html?|json|svg|mdx?|txt|csv|srt|vtt|glsl|vert|frag|wgsl|ya?ml|toml)$/i
const skippedDirs = new Set(['node_modules', '.git', '.vite', '.claude'])
const outputDirs = new Set(['dist', 'out', 'exports', 'build'])
const isSecret = (name) => name.startsWith('.env') || name === '.npmrc'

// Traced pictures can be tens of megabytes. Vite puts small ones into the code
// instead of loading them, so what stands in for a large one is not small.
const largeSvg = 100_000
const svgOnDisk = '<!-- on disk -->'.padEnd(5000)

/** Code goes into the tab, everything else is empty there and loaded on demand. */
function readWorkspace(id) {
  const root = sourceDir(id)
  const files = {}
  const visit = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), {
      withFileTypes: true,
    })) {
      const name = path.posix.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (
          !skippedDirs.has(entry.name) &&
          !(dir === '' && outputDirs.has(entry.name))
        )
          visit(name)
      } else if (
        entry.isFile() &&
        !isSecret(entry.name) &&
        entry.name !== '.DS_Store'
      ) {
        const file = path.join(root, name)
        if (!textRE.test(name)) files[name] = ''
        else if (name.endsWith('.svg') && fs.statSync(file).size > largeSvg)
          files[name] = svgOnDisk
        else files[name] = fs.readFileSync(file, 'utf8')
      }
    }
  }
  visit('')

  const { manifest, lock } = prepareDependencies(
    JSON.parse(files['package.json']),
    files['package-lock.json'] && JSON.parse(files['package-lock.json']),
  )
  files['package.json'] = JSON.stringify(manifest)
  if (lock) files['package-lock.json'] = JSON.stringify(lock)
  else delete files['package-lock.json']
  // found before vite.config.ts, which it imports
  files['vite.config.js'] = fs.readFileSync(
    path.join(here, 'workspace.config.js'),
    'utf8',
  )

  return {
    files,
    components: Object.keys(files)
      .filter(
        (file) =>
          path.posix.dirname(file) === COMPONENTS && file.endsWith('.tsx'),
      )
      .map((file) => ({ name: path.posix.basename(file, '.tsx') })),
    layouts: db
      .prepare('select * from frame_layouts where workspace_id = ?')
      .all(id)
      .map(({ component_name: componentName, ...layout }) => ({
        componentName,
        x: layout.x,
        y: layout.y,
        width: layout.width,
        height: layout.height,
        sized: !!layout.sized,
        autoHeight: !!layout.auto_height,
      })),
  }
}
// #endregion

// #region Dependencies

/** Tools that a preview does not need, or that cannot run in a browser. */
const isTool = (name) =>
  /^(?:@types\/|@eslint\/|@typescript-eslint\/|eslint|typescript|@remotion\/(?:cli|renderer|bundler|studio)|playwright|puppeteer|sharp|tsx$|vite$)/.test(
    name,
  )
const RUNTIME = '@antidrawapp/runtime'

/** The published runtime, for workspaces that use a local build of it. */
let publishedRuntime
function getPublishedRuntime() {
  publishedRuntime ??= db
    .prepare('select id from workspaces order by created_at desc')
    .all()
    .map(({ id }) => {
      try {
        const lock = JSON.parse(
          fs.readFileSync(
            path.join(sourceDir(id), 'package-lock.json'),
            'utf8',
          ),
        )
        return lock.packages[`node_modules/${RUNTIME}`]
      } catch {}
    })
    .find((pkg) => pkg?.resolved?.startsWith('https:'))
  return publishedRuntime
}

function prepareDependencies(manifest, lock) {
  const pick = (dependencies = {}) =>
    Object.fromEntries(
      Object.entries(dependencies)
        .filter(([name]) => !isTool(name))
        .map(([name, range]) => [
          name,
          name === RUNTIME && range.startsWith('file:')
            ? `^${getPublishedRuntime().version}`
            : range,
        ]),
    )
  manifest = {
    name: manifest.name,
    type: manifest.type,
    dependencies: pick(manifest.dependencies),
    devDependencies: pick(manifest.devDependencies),
  }
  if (!lock?.packages) return { manifest }

  const all = lock.packages
  if (all[`node_modules/${RUNTIME}`]?.resolved?.startsWith('file:'))
    all[`node_modules/${RUNTIME}`] = getPublishedRuntime()
  // only what can be reached without the tools
  const packages = { '': { ...manifest } }
  const visit = (name, from) => {
    if (isTool(name)) return
    for (let dir = from; ;) {
      const location = `${dir && `${dir}/`}node_modules/${name}`
      if (all[location]) {
        if (packages[location]) return
        const pkg = (packages[location] = all[location])
        for (const dependency of Object.keys({
          ...pkg.dependencies,
          ...pkg.optionalDependencies,
          ...pkg.peerDependencies,
        }))
          visit(dependency, location)
        return
      }
      if (!dir) return
      dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/node_modules/')))
    }
  }
  for (const name of Object.keys({
    ...manifest.dependencies,
    ...manifest.devDependencies,
  }))
    visit(name, '')
  return { manifest, lock: { lockfileVersion: 3, packages } }
}
// #endregion

// #region The app: Antidraw's own components with a small entry around them

function readApp() {
  const src = path.join(shell, 'src')
  const files = {}
  const visit = (file) => {
    const name = `src/${path.relative(src, file)}`
    if (name in files) return
    const code = (files[name] = fs.readFileSync(file, 'utf8'))
    if (!/\.tsx?$/.test(file)) return
    for (const [, id] of code.matchAll(
      /^(?:import|export)\s+(?!type\b)(?:[^"';]*?from\s+)?["']([^"']+)["']/gm,
    )) {
      const target = id.startsWith('@/')
        ? path.join(src, id.slice(2))
        : id.startsWith('.') && path.resolve(path.dirname(file), id)
      const found =
        target &&
        ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
          .map((end) => target + end)
          .find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile())
      if (found) visit(found)
    }
  }
  visit(path.join(src, 'renderer/dashboard/LocalList.tsx'))
  visit(path.join(src, 'renderer/canvas/Canvas.tsx'))
  visit(path.join(src, 'renderer/index.css'))
  for (const font of ['Geist-Variable.woff2', 'GeistMono-Variable.woff2'])
    files[`src/renderer/assets/${font}`] = {
      base64: fs.readFileSync(
        path.join(src, 'renderer/assets', font),
        'base64',
      ),
    }

  for (const name of ['index.html', 'vite.config.js'])
    files[name] = fs.readFileSync(path.join(here, 'ui', name), 'utf8')
  files['src/main.tsx'] = fs.readFileSync(
    path.join(here, 'ui/main.tsx'),
    'utf8',
  )

  const shellManifest = JSON.parse(
    fs.readFileSync(path.join(shell, 'package.json'), 'utf8'),
  )
  const versions = {
    ...shellManifest.dependencies,
    ...shellManifest.devDependencies,
  }
  const used = new Set(['react', 'react-dom', 'tailwindcss', 'tw-animate-css'])
  for (const name of [
    '@vitejs/plugin-react',
    '@tailwindcss/vite',
    '@tailwindcss/typography',
  ])
    used.add(name)
  for (const code of Object.values(files))
    if (typeof code === 'string')
      for (const [, name] of code.matchAll(
        /from\s+["']((?:@[^/"']+\/)?[^/"'.@][^/"']*)/g,
      ))
        if (versions[name]) used.add(name)
  files['package.json'] = JSON.stringify({
    type: 'module',
    dependencies: Object.fromEntries(
      [...used].map((name) => [name, versions[name]]),
    ),
  })
  return files
}
// #endregion

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
}

/** With ranges, which videos need for seeking. */
function sendFile(req, res, file, headers = {}) {
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile()) return send(res, 404, 'Not found')
  const type =
    types[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  let start = 0
  let end = stat.size - 1
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1])
      if (range[2]) end = Math.min(end, Number(range[2]))
    } else start = Math.max(0, stat.size - Number(range[2]))
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` })
      return res.end()
    }
    res.statusCode = 206
    res.setHeader('content-range', `bytes ${start}-${end}/${stat.size}`)
  }
  for (const [name, value] of Object.entries(headers))
    res.setHeader(name, value)
  res.setHeader('content-type', type)
  res.setHeader('accept-ranges', 'bytes')
  res.setHeader('content-length', end - start + 1)
  if (req.method === 'HEAD' || stat.size === 0) return res.end()
  const stream = fs.createReadStream(file, { start, end })
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

function send(res, status, body) {
  const isText = typeof body === 'string'
  res.writeHead(status, {
    'content-type': isText ? 'text/plain' : types['.json'],
  })
  res.end(isText ? body : JSON.stringify(body))
}

function handle(req, res) {
  // the files are private: no other site, not even with a DNS name for 127.0.0.1
  const isOwnHost = [`localhost:${port}`, `127.0.0.1:${port}`].includes(
    req.headers.host,
  )
  const site = req.headers['sec-fetch-site'] ?? 'none'
  if (!isOwnHost || !['same-origin', 'none'].includes(site))
    return send(res, 403, 'Forbidden')
  if (req.method !== 'GET' && req.method !== 'HEAD')
    return send(res, 405, 'Read only')

  // both are required for SharedArrayBuffer
  res.setHeader('cross-origin-opener-policy', 'same-origin')
  res.setHeader('cross-origin-embedder-policy', 'require-corp')
  res.setHeader('cross-origin-resource-policy', 'same-origin')
  res.setHeader('cache-control', 'no-cache')

  // a page in a preview shows another page of the workspace, `/page.html`. The
  // service worker only gets that request with the address of the preview.
  const preview = /^http:\/\/[^/]+(\/vite-browser\/preview\/[\w-]+)\//.exec(
    req.headers.referer ?? '',
  )
  if (
    preview &&
    req.headers['sec-fetch-dest'] === 'iframe' &&
    !req.url.startsWith('/vite-browser/')
  ) {
    res.writeHead(302, { location: preview[1] + req.url })
    return res.end()
  }

  const pathname = decodeURIComponent(
    new URL(req.url, 'http://localhost').pathname,
  )
  if (pathname === '/') return sendFile(req, res, path.join(here, 'index.html'))
  if (pathname === '/host.js')
    return sendFile(req, res, path.join(here, 'host.js'))
  if (pathname === '/api/app') return send(res, 200, readApp())
  if (pathname === '/api/workspaces') return send(res, 200, listWorkspaces())

  const api =
    /^\/api\/workspaces\/([\w-]+)\/(source|thumbnail|files\/(.+))$/.exec(
      pathname,
    )
  if (api) {
    const [, id, what, name] = api
    if (!exists(id)) return send(res, 404, 'No such workspace')
    if (what === 'source') return send(res, 200, readWorkspace(id))
    if (what === 'thumbnail')
      return sendFile(req, res, thumbnailFile(id), {
        'cache-control': 'max-age=31536000, immutable',
      })
    const root = fs.realpathSync(sourceDir(id))
    const file = path.resolve(root, name)
    const real = fs.existsSync(file) ? fs.realpathSync(file) : ''
    if (
      !real.startsWith(root + path.sep) ||
      real
        .slice(root.length + 1)
        .split(path.sep)
        .some((part) => skippedDirs.has(part) || isSecret(part))
    )
      return send(res, 404, 'Not found')
    return sendFile(req, res, real)
  }

  if (pathname.startsWith('/vite-browser/')) {
    const file = path.join(dist, pathname.slice('/vite-browser/'.length))
    if (file.startsWith(dist + path.sep)) return sendFile(req, res, file)
  }
  send(res, 404, 'Not found')
}

http
  .createServer((req, res) => {
    try {
      handle(req, res)
    } catch (error) {
      console.error(req.url, error)
      if (res.headersSent) res.destroy()
      else send(res, 500, String(error.message))
    }
  })
  .on('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${port} is in use, choose another one with --port`
        : error,
    )
    process.exit(1)
  })
  .listen(port, 'localhost', () =>
    console.log(`Antidraw workspaces: http://localhost:${port}/`),
  )
