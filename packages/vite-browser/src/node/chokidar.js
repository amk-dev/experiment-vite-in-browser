/* oxlint-disable unicorn/prefer-node-protocol */
// The slice of chokidar 3 that Vite and plugins use, driven by our own `fs`.
import EventEmitter from 'events'
import picomatch from 'picomatch'
import { onFsEvent } from './fs.js'

function createMatcher(ignored) {
  const tests = [ignored ?? []].flat().map((rule) => {
    if (typeof rule === 'function') return rule
    if (rule instanceof RegExp) return (path) => rule.test(path)
    if (typeof rule === 'object') return (path) => isInside(path, rule.path)
    const match = picomatch(rule, { dot: true })
    return (path) => match(path)
  })
  return (path) => tests.some((test) => test(path))
}
const isInside = (path, dir) =>
  path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`)

export class FSWatcher extends EventEmitter {
  constructor(options = {}) {
    super()
    this.options = options
    this.roots = new Set()
    this.isIgnored = createMatcher(options.ignored)
    this.stop = onFsEvent((event, path) => {
      if (
        this.isIgnored(path) ||
        ![...this.roots].some((root) => isInside(path, root))
      )
        return
      queueMicrotask(() => {
        if (this.closed) return
        this.emit(event, path)
        this.emit('all', event, path)
      })
    })
    queueMicrotask(() => this.emit('ready'))
  }
  add(paths) {
    for (const path of [paths].flat()) this.roots.add(path)
    return this
  }
  unwatch(paths) {
    for (const path of [paths].flat()) this.roots.delete(path)
    return this
  }
  getWatched() {
    return {}
  }
  ref() {
    return this
  }
  unref() {
    return this
  }
  async close() {
    this.closed = true
    this.stop()
    this.removeAllListeners()
  }
}
export const watch = (paths, options) => new FSWatcher(options).add(paths)
export default { watch, FSWatcher }
