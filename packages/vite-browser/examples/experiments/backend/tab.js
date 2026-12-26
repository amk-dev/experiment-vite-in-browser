// The Vite dev server of the workspace, and its files. Every change goes through
// here, so that the canvas hears of it and it survives a reload of the page.
import EventEmitter from 'events'
import frameAgent from 'virtual:frame-agent'
import starter from 'virtual:workspace'
import { ROOT } from './paths.js'
import { load, save } from './storage.js'
import config from './workspace.config.js?raw'

/** `add`, `change` and `unlink` with the full path of a file, `directory` for a new folder. */
export const files = new EventEmitter()
/** What Vite says, newest last. */
export const log = []
/** `change` with `{ phase, done, total }`, or null when there is nothing to wait for. */
export const progress = new EventEmitter()

export const CONFIG = 'vite.config.js'
let running
let server
let before = {}

export const getServer = () => server
/** The content of every file when the page was opened, by its path in the workspace. */
export const atStart = () => before

export function startServer() {
  return (running ??= start().catch((error) => {
    running = undefined
    throw error
  }))
}

async function start() {
  progress.emit('change', { phase: 'start' })
  // not part of this bundle: it finds its worker and its wasm next to it
  const { createBrowserServer } = await import(
    /* @vite-ignore */ `${location.origin}/vite-browser/index.js`
  )
  const saved = await load('files')
  before = saved ?? starter
  server = await createBrowserServer({
    files: { ...(saved ?? starter), [CONFIG]: config },
    assetsUrl: '/vite-browser/',
    env: { ANTIDRAW_FRAME_AGENT: frameAgent },
    onLog({ level, message }) {
      log.push({ level, message: message.replace(/\u001b\[\d+m/g, '') })
      if (log.length > 200) log.shift()
    },
    onInstallProgress: (state) => progress.emit('change', state),
  })
  window.__previewUrl = server.url
  progress.emit('change', null)
  if (!saved) saveSoon()
  return server
}

let timer
/** Everything but the installed packages, which the browser has in its cache. */
function saveSoon() {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    const all = {}
    const visit = async (dir) => {
      for (const { name, isDirectory } of await server.fs.readdir(dir || '.')) {
        const path = dir ? `${dir}/${name}` : name
        if (path === 'node_modules' || path === 'dist' || path === CONFIG)
          continue
        if (isDirectory) await visit(path)
        else all[path] = await server.fs.readFile(path)
      }
    }
    await visit('')
    await save('files', all)
  }, 400)
}

const changed = (event, path) => {
  if (!path.startsWith(`${ROOT}/node_modules/`)) {
    files.emit(event, path)
    saveSoon()
  }
}

async function filesIn(path) {
  const stat = await server.fs.stat(path).catch(() => undefined)
  if (!stat) return []
  if (!stat.isDirectory) return [path]
  const entries = await server.fs.readdir(path)
  return (
    await Promise.all(entries.map((e) => filesIn(`${path}/${e.name}`)))
  ).flat()
}

export async function writeFile(path, content) {
  const existed = await server.fs.exists(path)
  await server.fs.writeFile(path, content)
  changed(existed ? 'change' : 'add', path)
}

export async function remove(path) {
  const removed = path.includes('/node_modules') ? [] : await filesIn(path)
  await server.fs.rm(path)
  for (const file of removed) changed('unlink', file)
}

export async function rename(from, to) {
  const before = await filesIn(from)
  await server.fs.rename(from, to)
  for (const file of before) changed('unlink', file)
  for (const file of await filesIn(to)) changed('add', file)
}

export async function makeDirectory(path) {
  await server.fs.mkdir(path)
  files.emit('directory', path)
}

export async function install(packages, options) {
  try {
    const installed = await server.install(packages, options)
    // it writes these by itself
    for (const name of ['package.json', 'package-lock.json'])
      changed('change', `${ROOT}/${name}`)
    return installed
  } finally {
    progress.emit('change', null)
    saveSoon()
  }
}
