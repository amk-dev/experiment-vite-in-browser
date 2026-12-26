/* oxlint-disable no-empty-function */
import './globals.js'
import fs, { setBackend } from 'node:fs'
import { clearRequireCache, setupModules } from 'node:module'
import nodePath from 'node:path'
import process from 'node:process'
import { ResolverFactory, memfs } from 'rolldown/experimental'
import { httpChannel } from '../shared.ts'
import { builtins, providedPackages } from './builtins.js'
import { handleRequest } from './http.js'
import { MARKER, install } from './installer.ts'
import { clearPackageCache, loadWasiBindings } from './loader.js'

setBackend(memfs.fs)
const resolver = new ResolverFactory({
  conditionNames: ['node', 'require', 'default'],
  mainFields: ['main'],
  extensions: ['.js', '.json', '.node', '.cjs'],
})
setupModules({ builtins, resolver })

let root
let options
/** @type {import('vite').ViteDevServer | undefined} */
let server
let vitePromise

const notify = (event, data) => self.postMessage({ event, data })
const log = (level, message) => notify('log', { level, message })
const absolute = (path) => nodePath.resolve(root, path)

function serializeError(error) {
  const { name, message, stack, code, id, plugin, loc, frame } = Object(error)
  return JSON.parse(
    JSON.stringify({
      name,
      message: message ?? String(error),
      stack,
      code,
      id,
      plugin,
      loc,
      frame,
    }),
  )
}

const logged = new Set()
const loggedErrors = new WeakSet()
/** @type {import('vite').Logger} */
const logger = {
  hasWarned: false,
  info: (message) => log('info', message),
  warn(message) {
    logger.hasWarned = true
    log('warn', message)
  },
  warnOnce(message) {
    if (logged.has(message)) return
    logged.add(message)
    logger.warn(message)
  },
  error(message, details) {
    logger.hasWarned = true
    if (details?.error) loggedErrors.add(details.error)
    log('error', message)
  },
  clearScreen() {},
  hasErrorLogged: (error) => loggedErrors.has(error),
}

async function loadVite() {
  if (!vitePromise) {
    // Vite reads some of its own files, client code included
    vitePromise = fetch(new URL('./vite-files.json', import.meta.url))
      .then((response) => response.json())
      .then((files) => {
        for (const [path, content] of Object.entries(files))
          writeFile(`/node_modules/vite/${path}`, content)
        return import('#vite/index')
      })
  }
  return vitePromise
}

function writeFile(path, content) {
  fs.mkdirSync(nodePath.dirname(path), { recursive: true })
  fs.writeFileSync(path, content)
}

function getInlineConfig(extra) {
  return {
    root,
    base: options.base,
    mode: options.mode,
    customLogger: logger,
    clearScreen: false,
    ...options.config,
    css: { ...options.config?.css, preprocessorMaxWorkers: 0 },
    ...extra,
  }
}

function clearCaches() {
  clearRequireCache()
  clearPackageCache()
  resolver.clearCache()
}

const packageJsonHasDependencies = () => {
  const file = absolute('package.json')
  if (!fs.existsSync(file)) return false
  const { dependencies, devDependencies } = JSON.parse(
    fs.readFileSync(file, 'utf8'),
  )
  return Object.keys({ ...dependencies, ...devDependencies }).some(
    (name) => !(name in providedPackages),
  )
}

async function runInstall() {
  const { lockfile, installed } = await install({
    registry: options.registry,
    isProvided: (name) => name in providedPackages,
    readFile: (path) =>
      fs.existsSync(absolute(path))
        ? fs.readFileSync(absolute(path), 'utf8')
        : undefined,
    writePackage(location, files) {
      const dir = absolute(location)
      if (fs.existsSync(dir)) {
        for (const name of fs.readdirSync(dir)) {
          if (name !== 'node_modules')
            fs.rmSync(`${dir}/${name}`, { recursive: true, force: true })
        }
      }
      for (const [path, content] of files) writeFile(`${dir}/${path}`, content)
    },
    prune(wanted) {
      const visit = (location) => {
        const dir = absolute(location)
        if (!fs.existsSync(dir)) return
        for (const name of fs.readdirSync(dir)) {
          if (name.startsWith('.')) continue
          const child = `${location}/${name}`
          if (name.startsWith('@') && location.endsWith('node_modules'))
            visit(child)
          else if (
            !wanted.has(child) &&
            fs.existsSync(`${dir}/${name}/${MARKER}`)
          ) {
            fs.rmSync(`${dir}/${name}`, { recursive: true, force: true })
          } else visit(`${child}/node_modules`)
        }
      }
      visit('node_modules')
    },
    warn: (message) => log('warn', message),
    onProgress: (progress) => notify('install', progress),
  })
  writeProvidedPackages()
  writeFile(absolute('package-lock.json'), lockfile)
  clearCaches()
  return installed
}

/** Lets packages that look up `vite/package.json` and the like find something. */
function writeProvidedPackages() {
  for (const [name, version] of Object.entries(providedPackages)) {
    const file = absolute(`node_modules/${name}/package.json`)
    if (version && !fs.existsSync(file))
      writeFile(file, JSON.stringify({ name, version }))
  }
}

function listenForRequests() {
  const channel = new BroadcastChannel(httpChannel(options.base))
  channel.onmessage = async ({ data: request }) => {
    if (request.type !== 'request') return
    channel.postMessage({ type: 'ack', id: request.id })
    const response = await handleRequest(
      server.middlewares,
      request,
      options.base,
    )
    channel.postMessage({ type: 'response', id: request.id, ...response })
  }
}

const methods = {
  async init(init) {
    options = init
    root = init.root
    process.chdir(root)
    Object.assign(process.env, init.env)
    fs.mkdirSync(root, { recursive: true })
    for (const [path, content] of Object.entries(init.files))
      writeFile(absolute(path), content)
  },

  async start() {
    if (options.install && packageJsonHasDependencies()) await runInstall()
    else writeProvidedPackages()
    await loadWasiBindings(absolute('node_modules'))
    const vite = await loadVite()
    server = await vite.createServer(
      getInlineConfig({
        server: {
          ...options.config?.server,
          middlewareMode: true,
          allowedHosts: true,
        },
      }),
    )
    listenForRequests()
  },

  async install(packages, dev) {
    if (packages?.length) {
      const file = absolute('package.json')
      const manifest = fs.existsSync(file)
        ? JSON.parse(fs.readFileSync(file, 'utf8'))
        : {}
      const target = dev ? 'devDependencies' : 'dependencies'
      for (const spec of packages) {
        const at = spec.indexOf('@', 1)
        const name = at < 0 ? spec : spec.slice(0, at)
        for (const key of ['dependencies', 'devDependencies'])
          delete manifest[key]?.[name]
        manifest[target] = {
          ...manifest[target],
          [name]: at < 0 ? 'latest' : spec.slice(at + 1),
        }
      }
      // the lock file knows which versions `latest` stood for
      writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`)
    }
    const installed = await runInstall()
    await loadWasiBindings(absolute('node_modules'))
    if (server) await server.restart(true)
    return installed
  },

  async build() {
    const vite = await loadVite()
    writeProvidedPackages()
    await loadWasiBindings(absolute('node_modules'))
    const builder = await vite.createBuilder(getInlineConfig({}), null)
    await builder.buildApp()
    const outDir = nodePath.resolve(root, builder.config.build.outDir)
    return readFiles(outDir, outDir)
  },

  restart: () => server.restart(),

  async close() {
    await server?.close()
  },

  snapshot: () =>
    readFiles(root, root, (path) => !path.startsWith('node_modules/.vite')),
  readFile: (path, encoding) => {
    const content = fs.readFileSync(absolute(path))
    return encoding ? content.toString(encoding) : new Uint8Array(content)
  },
  writeFile: (path, content) => writeFile(absolute(path), content),
  rm: (path) => fs.rmSync(absolute(path), { recursive: true, force: true }),
  rename(from, to) {
    fs.mkdirSync(nodePath.dirname(absolute(to)), { recursive: true })
    fs.renameSync(absolute(from), absolute(to))
  },
  exists: (path) => fs.existsSync(absolute(path)),
  stat(path) {
    const stat = fs.statSync(absolute(path))
    return {
      isDirectory: stat.isDirectory(),
      size: Number(stat.size),
      mtimeMs: Number(stat.mtimeMs),
    }
  },
  mkdir: (path) => void fs.mkdirSync(absolute(path), { recursive: true }),
  readdir: (path) =>
    fs.readdirSync(absolute(path), { withFileTypes: true }).map((entry) => ({
      name: String(entry.name),
      isDirectory: entry.isDirectory(),
    })),
}

function readFiles(dir, base, filter = () => true, out = {}) {
  if (!fs.existsSync(dir)) return out
  for (const name of fs.readdirSync(dir)) {
    const file = `${dir}/${name}`
    const path = nodePath.relative(base, file)
    if (!filter(path)) continue
    if (fs.statSync(file).isDirectory()) readFiles(file, base, filter, out)
    else out[path] = new Uint8Array(fs.readFileSync(file))
  }
  return out
}

self.addEventListener('unhandledrejection', (event) => {
  event.preventDefault()
  log('error', String(event.reason?.stack ?? event.reason))
})
self.addEventListener('message', async ({ data }) => {
  const { id, method, args } = data
  if (!id) return
  try {
    self.postMessage({ id, result: await methods[method](...args) })
  } catch (error) {
    self.postMessage({ id, error: serializeError(error) })
  }
})
notify('boot')
