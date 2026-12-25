// Globals that plugins expect. Must be the first import of the worker.
import { Buffer } from 'node:buffer'
import process from 'node:process'

globalThis.global = globalThis
globalThis.process = process
globalThis.Buffer = Buffer
globalThis.setImmediate = (fn, ...args) => setTimeout(fn, 0, ...args)
globalThis.clearImmediate = (id) => clearTimeout(id)

// Node timers are objects with `unref()`. A Number object still works with `clearTimeout`.
for (const name of ['setTimeout', 'setInterval']) {
  const original = globalThis[name]
  globalThis[name] = (...args) =>
    Object.assign(new Number(original(...args)), {
      ref() {
        return this
      },
      unref() {
        return this
      },
      hasRef: () => false,
    })
}
