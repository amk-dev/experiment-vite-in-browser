// The workspace's files as the Files panel shows them: what's there, the text of
// the open ones, and which are different from when the page was opened.
import { create } from 'zustand'
import { ROOT } from './paths.js'
import {
  atStart,
  CONFIG,
  files,
  getServer,
  makeDirectory,
  remove as removeFile,
  rename,
  writeFile,
} from './tab.js'

export const FRAMES_DIR = 'src/components/user-components/'
const WRITE_DELAY = 400
const hidden = new Set(['node_modules', 'dist', '.git', CONFIG])
const imageTypes = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
}

export const nameOf = (path) => path.replace(/\/$/, '').split('/').at(-1)
export const dirOf = (path) =>
  path.slice(0, path.replace(/\/$/, '').lastIndexOf('/') + 1)
/** The frame that a file is, by its component's name. */
export const frameOf = (path) =>
  path?.startsWith(FRAMES_DIR) &&
  /^[^/]+\.tsx$/.test(path.slice(FRAMES_DIR.length))
    ? nameOf(path).slice(0, -4)
    : null

const full = (path) => `${ROOT}/${path.replace(/\/$/, '')}`
const isIn = (path, parent) =>
  path === parent || (parent.endsWith('/') && path.startsWith(parent))
const bytesOf = (content) =>
  typeof content === 'string' ? new TextEncoder().encode(content) : content
const isSame = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

/** `{ text }`, `{ image }` with an address, or `{}` for what can't be shown. */
async function read(path) {
  const bytes = await getServer().fs.readFile(full(path))
  const type = imageTypes[path.split('.').at(-1).toLowerCase()]
  if (type) return { image: URL.createObjectURL(new Blob([bytes], { type })) }
  if (bytes.includes(0)) return {}
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  } catch {
    return {}
  }
}

/** Every file, and the folders with nothing in them, which end in "/". */
async function list(dir = '') {
  const entries = await getServer().fs.readdir(full(dir))
  const found = await Promise.all(
    entries
      .filter(({ name }) => dir || !hidden.has(name))
      .map(({ name, isDirectory }) =>
        isDirectory ? list(`${dir}${name}/`) : [`${dir}${name}`],
      ),
  )
  return dir && !entries.length ? [dir] : found.flat()
}

const starterFor = (path) => {
  const name = frameOf(path)
  return name && /^[A-Z]\w*$/.test(name)
    ? `export default function ${name}() {\n  return <div className="p-8">${name}</div>\n}\n`
    : ''
}

// What was typed and isn't written yet.
const waiting = new Map()
async function flush() {
  const writes = [...waiting]
  waiting.clear()
  for (const [path, { text, timer }] of writes) {
    clearTimeout(timer)
    await writeFile(full(path), text)
  }
}

export const useFiles = create((set, get) => ({
  /** null until it was read. */
  paths: null,
  /** `{ path, status }` for the tree. */
  marks: [],
  /** The open files' content by path. `rev` goes up when somebody else changed it. */
  content: {},
  tabs: [],
  current: null,
  /** `{ name, files }` of the last deletion, to undo it. */
  deleted: null,

  async show(path) {
    if (!get().content[path]) {
      const content = await read(path).catch(() => null)
      if (!content) return
      set((s) => ({
        content: { ...s.content, [path]: { rev: 0, ...content } },
      }))
    }
    set((s) => ({
      current: path,
      tabs: s.tabs.includes(path) ? s.tabs : [...s.tabs, path],
    }))
  },
  close(path) {
    void flush()
    set((s) => without(s, (p) => p === path))
  },
  write(path, text) {
    clearTimeout(waiting.get(path)?.timer)
    waiting.set(path, { text, timer: setTimeout(flush, WRITE_DELAY) })
    set((s) => ({
      content: { ...s.content, [path]: { ...s.content[path], text } },
    }))
  },
  flush,
  async createFile(path) {
    await writeFile(full(path), starterFor(path))
    await get().show(path)
  },
  createFolder: (path) => makeDirectory(full(path)),
  async duplicate(path) {
    const { paths } = get()
    const [, base, extension] = path.match(/^(.*?)(\.[^./]+)?$/)
    let copy
    for (let n = 1; !copy || paths.includes(copy); n++)
      copy = `${base}Copy${n > 1 ? n : ''}${extension ?? ''}`
    await flush()
    await writeFile(full(copy), await getServer().fs.readFile(full(path)))
    await get().show(copy)
  },
  /** A folder's path ends in "/", as does where it goes. */
  async move(from, to) {
    await flush()
    const moved = (p) => (isIn(p, from) ? to + p.slice(from.length) : p)
    set((s) => ({
      tabs: s.tabs.map(moved),
      current: s.current && moved(s.current),
      content: Object.fromEntries(
        Object.entries(s.content).map(([p, value]) => [moved(p), value]),
      ),
    }))
    await rename(full(from), full(to))
  },
  async remove(path) {
    await flush()
    const inside = get().paths.filter((p) => isIn(p, path))
    const kept = {}
    for (const p of inside)
      kept[p] = p.endsWith('/') ? null : await getServer().fs.readFile(full(p))
    set((s) => ({
      ...without(s, (p) => isIn(p, path)),
      deleted: { name: nameOf(path), files: kept },
    }))
    await removeFile(full(path))
    refresh()
  },
  async undoDelete() {
    const { deleted } = get()
    set({ deleted: null })
    for (const [path, content] of Object.entries(deleted.files))
      if (content === null) await makeDirectory(full(path))
      else await writeFile(full(path), content)
  },
  dismissDeleted: () => set({ deleted: null }),
}))

/** The state with some of the open files closed, and one next to them shown. */
function without(state, isGone) {
  const tabs = state.tabs.filter((p) => !isGone(p))
  const at = state.tabs.indexOf(state.current)
  for (const [path, { image }] of Object.entries(state.content))
    if (image && isGone(path)) URL.revokeObjectURL(image)
  return {
    tabs,
    current:
      state.current && isGone(state.current)
        ? (tabs[Math.max(0, at - 1)] ?? null)
        : state.current,
    content: Object.fromEntries(
      Object.entries(state.content).filter(([p]) => !isGone(p)),
    ),
  }
}

const marks = new Map()
async function mark(path) {
  const before = atStart()[path]
  const now = await getServer()
    .fs.readFile(full(path))
    .catch(() => null)
  if (!now || (before !== undefined && isSame(bytesOf(before), bytesOf(now))))
    marks.delete(path)
  else marks.set(path, before === undefined ? 'added' : 'modified')
}

// An agent can change many files at once.
const changed = new Set()
let timer
function refresh(path) {
  if (path) changed.add(path)
  clearTimeout(timer)
  timer = setTimeout(update, 60)
}

async function update() {
  const names = [...changed]
  changed.clear()
  await Promise.all(names.map(mark))
  const paths = (await list()).sort()
  useFiles.setState((s) => ({
    ...without(s, (p) => !paths.includes(p) && !waiting.has(p)),
    paths,
    marks: [...marks].map(([path, status]) => ({ path, status })),
  }))
  for (const path of names) {
    if (!useFiles.getState().content[path] || waiting.has(path)) continue
    const next = await read(path).catch(() => null)
    const open = useFiles.getState().content[path]
    // it's the text that was typed here, or there is newer text by now
    if (!next || !open || waiting.has(path)) continue
    if (!next.image && next.text === open.text) continue
    if (open.image) URL.revokeObjectURL(open.image)
    useFiles.setState((s) => ({
      content: { ...s.content, [path]: { ...next, rev: open.rev + 1 } },
    }))
  }
}

for (const event of ['add', 'change', 'unlink'])
  files.on(event, (path) => {
    const name = path.slice(ROOT.length + 1)
    if (!hidden.has(name.split('/')[0])) refresh(name)
  })
files.on('directory', () => refresh())
addEventListener('pagehide', flush)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) void flush()
})

/** Once the server runs. */
export const loadFiles = () => refresh()
