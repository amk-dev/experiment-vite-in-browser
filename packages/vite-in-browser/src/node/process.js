/* oxlint-disable no-empty-function, unicorn/prefer-node-protocol */
import EventEmitter from 'events'

const stream = {
  isTTY: false,
  columns: 80,
  fd: 1,
  write: () => true,
  on() {
    return this
  },
  once() {
    return this
  },
  off() {
    return this
  },
  removeListener() {
    return this
  },
  end() {},
}
const start = performance.now()
let cwd = '/'

const hrtime = (previous) => {
  const now = performance.now() - start
  let s = Math.floor(now / 1000)
  let ns = Math.floor((now % 1000) * 1e6)
  if (previous) {
    s -= previous[0]
    ns -= previous[1]
    if (ns < 0) {
      s--
      ns += 1e9
    }
  }
  return [s, ns]
}
hrtime.bigint = () => BigInt(Math.floor((performance.now() - start) * 1e6))

export const process = Object.assign(new EventEmitter(), {
  title: 'vite-in-browser',
  env: {},
  argv: ['node', 'vite'],
  execArgv: [],
  execPath: '/usr/bin/node',
  pid: 1,
  ppid: 0,
  arch: 'wasm32',
  platform: 'linux',
  version: 'v22.12.0',
  versions: { node: '22.12.0' },
  release: { name: 'node' },
  config: { variables: {} },
  features: {},
  exitCode: undefined,
  stdin: stream,
  stdout: stream,
  stderr: { ...stream, fd: 2 },
  cwd: () => cwd,
  chdir(dir) {
    cwd = dir
  },
  exit() {},
  umask: () => 18,
  uptime: () => (performance.now() - start) / 1000,
  hrtime,
  nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)),
  memoryUsage: () => ({
    rss: 0,
    heapTotal: 0,
    heapUsed: 0,
    external: 0,
    arrayBuffers: 0,
  }),
  emitWarning: (warning) => console.warn(warning),
  getuid: () => 0,
  binding() {
    throw new Error('process.binding is not supported')
  },
})
process.setMaxListeners(0)

export default process
export const {
  env,
  argv,
  platform,
  versions,
  version,
  nextTick,
  stdout,
  stderr,
  stdin,
  emitWarning,
} = process
export { hrtime }
const getCwd = () => cwd
export { getCwd as cwd }
