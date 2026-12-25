/* oxlint-disable no-empty-function, unicorn/prefer-node-protocol */
// `node:fs` on top of the in-memory volume that lives inside the rolldown WASM
// binding, so JS and Rust see the same files.
//
// The backend is plugged in at boot instead of being imported here: the binding
// uses top-level await, and CJS dependencies `require('fs')`, which is not
// allowed to reach a module with top-level await.
import { Buffer } from './buffer.js'

let backend
const listeners = new Set()

export function setBackend(fs) {
  backend = fs
}

/** Subscribe to file changes made through this module. */
export function onFsEvent(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const emit = (event, path) => {
  for (const listener of listeners) listener(event, path)
}
const toPath = (p) =>
  p instanceof URL || (typeof p === 'object' && p?.href)
    ? decodeURIComponent(p.pathname)
    : typeof p === 'string' && p.startsWith('file://')
      ? decodeURIComponent(new URL(p).pathname)
      : p
// memfs has its own copy of Buffer; hand out ours so that all features exist
const own = (value) =>
  value instanceof Uint8Array
    ? Object.setPrototypeOf(value, Buffer.prototype)
    : value

const isIgnored = (p) => typeof p !== 'string' || p.includes('/node_modules')

function listFiles(path, out = []) {
  let stat
  try {
    stat = backend.lstatSync(path)
  } catch {
    return out
  }
  if (stat.isDirectory()) {
    for (const name of backend.readdirSync(path))
      listFiles(`${path}/${name}`, out)
  } else out.push(path)
  return out
}
const listWatched = (path) =>
  listeners.size && !isIgnored(path) ? listFiles(path) : []

const simple =
  (name) =>
  (path, ...args) =>
    own(backend[name](toPath(path), ...args))

function writeWith(name) {
  return (path, data, options) => {
    path = toPath(path)
    const watched = listeners.size && !isIgnored(path)
    const existed = watched && backend.existsSync(path)
    if (ArrayBuffer.isView(data) && !(data instanceof Uint8Array)) {
      data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    }
    backend[name](path, data, options)
    if (watched) emit(existed ? 'change' : 'add', path)
  }
}
function removeWith(name) {
  return (path, options) => {
    path = toPath(path)
    const files = listWatched(path)
    backend[name](path, options)
    for (const file of files) emit('unlink', file)
  }
}

const sync = {
  writeFile: writeWith('writeFileSync'),
  appendFile: writeWith('appendFileSync'),
  rm: removeWith('rmSync'),
  rmdir: removeWith('rmdirSync'),
  unlink: removeWith('unlinkSync'),
  rename(from, to) {
    from = toPath(from)
    to = toPath(to)
    const before = listWatched(from)
    backend.renameSync(from, to)
    for (const file of before) emit('unlink', file)
    for (const file of listWatched(to)) emit('add', file)
  },
  copyFile(from, to, mode) {
    to = toPath(to)
    const existed = backend.existsSync(to)
    backend.copyFileSync(toPath(from), to, mode)
    if (!isIgnored(to)) emit(existed ? 'change' : 'add', to)
  },
  cp(from, to, options) {
    from = toPath(from)
    to = toPath(to)
    if (backend.statSync(from).isDirectory()) {
      if (!options?.recursive) {
        throw Object.assign(new Error(`EISDIR: ${from} is a directory`), {
          code: 'ERR_FS_EISDIR',
        })
      }
      backend.mkdirSync(to, { recursive: true })
      for (const name of backend.readdirSync(from))
        sync.cp(`${from}/${name}`, `${to}/${name}`, options)
    } else sync.copyFile(from, to)
  },
}
for (const name of [
  'readFile',
  'readdir',
  'stat',
  'lstat',
  'realpath',
  'mkdir',
  'mkdtemp',
  'access',
  'readlink',
  'symlink',
  'link',
  'chmod',
  'utimes',
  'truncate',
  'opendir',
  'open',
  'close',
  'fstat',
  'ftruncate',
  'fsync',
]) {
  sync[name] = simple(`${name}Sync`)
}

const promises = {}
const callbacks = {}
const syncNamed = {}
for (const [name, run] of Object.entries(sync)) {
  syncNamed[`${name}Sync`] = run
  promises[name] = async (...args) => run(...args)
  callbacks[name] = (...args) => {
    const callback = args.pop()
    let result
    try {
      result = run(...args)
    } catch (error) {
      queueMicrotask(() => callback(error))
      return
    }
    queueMicrotask(() => callback(null, result))
  }
}

/** On top of the synchronous functions, because only their changes are noticed. */
class FileHandle {
  constructor(fd, path) {
    this.fd = fd
    this.path = path
  }
  async read(
    buffer,
    offset = 0,
    length = buffer.length - offset,
    position = null,
  ) {
    if (typeof offset === 'object')
      ({
        offset = 0,
        length = buffer.length - offset,
        position = null,
      } = offset)
    return {
      bytesRead: backend.readSync(this.fd, buffer, offset, length, position),
      buffer,
    }
  }
  async write(data, ...args) {
    return {
      bytesWritten: backend.writeSync(this.fd, data, ...args),
      buffer: data,
    }
  }
  readFile = async (options) => own(backend.readFileSync(this.fd, options))
  writeFile = async (data, options) =>
    backend.writeFileSync(this.fd, data, options)
  appendFile = this.writeFile
  stat = async (options) => backend.fstatSync(this.fd, options)
  truncate = async (length) => backend.ftruncateSync(this.fd, length)
  sync = async () => {}
  datasync = this.sync
  close = async () => backend.closeSync(this.fd);
  [Symbol.asyncDispose]() {
    return this.close()
  }
}
promises.open = async (path, ...args) =>
  new FileHandle(backend.openSync(toPath(path), ...args), toPath(path))
promises.constants = undefined

export const constants = {
  F_OK: 0,
  R_OK: 4,
  W_OK: 2,
  X_OK: 1,
  COPYFILE_EXCL: 1,
  COPYFILE_FICLONE: 2,
  COPYFILE_FICLONE_FORCE: 4,
  O_RDONLY: 0,
  O_WRONLY: 1,
  O_RDWR: 2,
  O_CREAT: 64,
  O_EXCL: 128,
  O_TRUNC: 512,
  O_APPEND: 1024,
  O_DIRECTORY: 65536,
  O_NOFOLLOW: 131072,
  O_SYNC: 1052672,
  O_NONBLOCK: 2048,
  S_IFMT: 61440,
  S_IFREG: 32768,
  S_IFDIR: 16384,
  S_IFLNK: 40960,
}
promises.constants = constants

export class Stats {}
export class Dirent {}
export class ReadStream {}
export class WriteStream {}

const fs = {
  ...syncNamed,
  ...callbacks,
  promises,
  constants,
  ...constants,
  Stats,
  Dirent,
  ReadStream,
  WriteStream,
  existsSync: (path) => {
    try {
      return backend.existsSync(toPath(path))
    } catch {
      return false
    }
  },
  exists: (path, callback) =>
    queueMicrotask(() => callback(fs.existsSync(path))),
  read: (...args) => backend.read(...args),
  write: (...args) => backend.write(...args),
  readSync: (...args) => backend.readSync(...args),
  writeSync: (...args) => backend.writeSync(...args),
  createReadStream: (path, ...args) =>
    backend.createReadStream(toPath(path), ...args),
  createWriteStream(path, ...args) {
    path = toPath(path)
    const existed = backend.existsSync(path)
    const stream = backend.createWriteStream(path, ...args)
    stream.on(
      'finish',
      () => !isIgnored(path) && emit(existed ? 'change' : 'add', path),
    )
    return stream
  },
  watch: () => ({
    on() {
      return this
    },
    once() {
      return this
    },
    close() {},
    ref() {},
    unref() {},
  }),
  watchFile() {},
  unwatchFile() {},
}
fs.realpath.native = fs.realpath
fs.realpathSync.native = fs.realpathSync

export default fs
export { promises }
export const {
  existsSync,
  exists,
  readFileSync,
  writeFileSync,
  appendFileSync,
  readdirSync,
  statSync,
  lstatSync,
  realpathSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  rmdirSync,
  renameSync,
  unlinkSync,
  copyFileSync,
  cpSync,
  accessSync,
  readlinkSync,
  symlinkSync,
  linkSync,
  chmodSync,
  utimesSync,
  truncateSync,
  opendirSync,
  openSync,
  closeSync,
  fstatSync,
  ftruncateSync,
  fsyncSync,
  readSync,
  writeSync,
  readFile,
  writeFile,
  appendFile,
  readdir,
  stat,
  lstat,
  realpath,
  mkdir,
  mkdtemp,
  rm,
  rmdir,
  rename,
  unlink,
  copyFile,
  cp,
  access,
  readlink,
  symlink,
  link,
  chmod,
  utimes,
  truncate,
  opendir,
  open,
  close,
  fstat,
  ftruncate,
  fsync,
  read,
  write,
  createReadStream,
  createWriteStream,
  watch,
  watchFile,
  unwatchFile,
} = fs
