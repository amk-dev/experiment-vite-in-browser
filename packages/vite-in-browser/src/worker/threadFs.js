// The `fs` of rolldown's threads. Every call is a message to the worker that
// owns the files, and the thread sleeps until the answer arrives. Reading one
// file takes about ten calls, so answer the repetitive ones from here.
import { FS_VERSION, isReadOnly } from './fsVersion.js'

/** @type {Int32Array | undefined} */
let version
globalThis.addEventListener('message', ({ data }) => {
  if (data?.[FS_VERSION]) version = data[FS_VERSION]
})

const FIRST_FD = 2 ** 30
const cacheableErrors = new Set(['ENOENT', 'ENOTDIR', 'EINVAL'])

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000

/** The parts of `fs.BigIntStats` that WASI reads. */
class Stats {
  dev = 0n
  nlink = 1n
  constructor([, mode, size, ino, mtimeMs]) {
    this.mode = BigInt(mode)
    this.type = mode & S_IFMT
    this.size = BigInt(size)
    this.ino = BigInt(ino)
    this.atimeNs =
      this.mtimeNs =
      this.ctimeNs =
      this.birthtimeNs =
        BigInt(Math.round(mtimeMs * 1e6))
    this.atimeMs =
      this.mtimeMs =
      this.ctimeMs =
      this.birthtimeMs =
        BigInt(Math.floor(mtimeMs))
  }
  isDirectory = () => this.type === S_IFDIR
  isFile = () => this.type === S_IFREG
  isSymbolicLink = () => this.type === S_IFLNK
  isFIFO = () => false
  isSocket = () => false
  isBlockDevice = () => false
  isCharacterDevice = () => false
}

export function createThreadFs(remote, constants) {
  const cache = new Map()
  let cachedVersion

  function cached(key, load) {
    // read before loading: a change in between makes the entry outdated at once
    const current = Atomics.load(version, 0)
    if (current !== cachedVersion) {
      cache.clear()
      cachedVersion = current
    }
    let entry = cache.get(key)
    if (!entry) {
      try {
        entry = { value: load() }
      } catch (error) {
        if (!cacheableErrors.has(error?.code)) throw error
        entry = { error }
      }
      cache.set(key, entry)
    }
    if (entry.error) throw entry.error
    return entry.value
  }

  const files = new Map()
  let nextFd = FIRST_FD

  const local = {
    lstatSync(path, options) {
      const slash = path.lastIndexOf('/')
      const name = path.slice(slash + 1)
      if (
        !options?.bigint ||
        path[0] !== '/' ||
        !name ||
        name === '.' ||
        name === '..'
      )
        return remote.lstatSync(path, options)
      // module resolution probes many names in the same directory
      const entries = cached(
        `entries ${path.slice(0, slash)}`,
        () =>
          new Map(
            JSON.parse(remote.statEntries(path.slice(0, slash) || '/')).map(
              (entry) => [entry[0], entry],
            ),
          ),
      )
      const entry = entries.get(name)
      if (!entry)
        throw Object.assign(
          new Error(`ENOENT: no such file or directory, lstat '${path}'`),
          { code: 'ENOENT' },
        )
      return Array.isArray(entry)
        ? entries.set(name, new Stats(entry)).get(name)
        : entry
    },
    statSync(path, options) {
      const stat = local.lstatSync(path, options)
      return stat.isSymbolicLink() ? remote.statSync(path, options) : stat
    },
    readlinkSync(path, ...args) {
      if (local.lstatSync(path, { bigint: true }).isSymbolicLink())
        return remote.readlinkSync(path, ...args)
      throw Object.assign(
        new Error(`EINVAL: invalid argument, readlink '${path}'`),
        { code: 'EINVAL' },
      )
    },
    readdirSync: (path, options) =>
      cached(`readdir ${JSON.stringify(options)} ${path}`, () =>
        remote.readdirSync(path, options),
      ),
    openSync(path, flags, mode) {
      if (!isReadOnly(flags, constants))
        return remote.openSync(path, flags, mode)
      const stat = local.statSync(path, { bigint: true })
      if (
        typeof flags === 'number' &&
        flags & constants.O_DIRECTORY &&
        !stat.isDirectory()
      ) {
        return remote.openSync(path, flags, mode)
      }
      const fd = nextFd++
      files.set(fd, {
        stat,
        content: stat.isFile() ? remote.readFileSync(path) : undefined,
        position: 0,
      })
      return fd
    },
    fstatSync(fd, options) {
      const file = files.get(fd)
      return file && options?.bigint ? file.stat : remote.fstatSync(fd, options)
    },
    readSync(fd, buffer, offset, length, position) {
      const file = files.get(fd)
      if (!file) return remote.readSync(fd, buffer, offset, length, position)
      if (!file.content)
        throw Object.assign(
          new Error('EISDIR: illegal operation on a directory, read'),
          { code: 'EISDIR' },
        )
      const start = position ?? file.position
      const chunk = file.content.subarray(start, start + length)
      buffer.set(chunk, offset)
      if (position == null) file.position += chunk.length
      return chunk.length
    },
    closeSync(fd) {
      if (!files.delete(fd)) remote.closeSync(fd)
    },
  }
  return new Proxy(remote, {
    get(_, key) {
      // a thread's `fs.constants` would otherwise be a function that calls the
      // worker, which drops `O_CREAT` and makes every write fail with ENOENT
      if (key === 'constants') return constants
      return version && Object.hasOwn(local, key) ? local[key] : remote[key]
    },
  })
}
