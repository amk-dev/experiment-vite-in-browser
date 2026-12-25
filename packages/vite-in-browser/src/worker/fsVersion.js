// Counts changes of the file system in shared memory, so that the threads know
// when to forget what they read. See `threadFs.js`.
export const FS_VERSION = '__viteBrowserFsVersion__'
export const fsVersion = new Int32Array(new SharedArrayBuffer(4))

const mutators = [
  'appendFile',
  'chmod',
  'copyFile',
  'cp',
  'fchmod',
  'ftruncate',
  'futimes',
  'lchmod',
  'link',
  'lutimes',
  'mkdir',
  'mkdtemp',
  'open',
  'rename',
  'rm',
  'rmdir',
  'symlink',
  'truncate',
  'unlink',
  'utimes',
  'write',
  'writeFile',
  'writev',
]

/** Wraps the synchronous functions, which `src/node/fs.js` and the threads use exclusively. */
export function trackChanges(fs) {
  fs.statEntries = (dir) => statEntries(fs, dir)
  for (const name of mutators) {
    const original = fs[`${name}Sync`]
    if (!original) continue
    fs[`${name}Sync`] = (...args) => {
      try {
        return original(...args)
      } finally {
        if (name !== 'open' || !isReadOnly(args[1], fs.constants))
          Atomics.add(fsVersion, 0, 1)
      }
    }
  }
}

export const isReadOnly = (
  flags = 'r',
  { O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND },
) =>
  typeof flags === 'number'
    ? !(flags & (O_WRONLY | O_RDWR | O_CREAT | O_TRUNC | O_APPEND))
    : flags === 'r'

/** `lstat()` of everything in a directory, as compact as possible. */
function statEntries(fs, dir) {
  let names
  try {
    names = fs.readdirSync(dir)
  } catch {
    return '[]'
  }
  const prefix = dir === '/' ? '/' : `${dir}/`
  return JSON.stringify(
    names.map((name) => {
      const { mode, size, ino, mtimeMs } = fs.lstatSync(prefix + name)
      return [name, mode, size, ino, mtimeMs]
    }),
  )
}
