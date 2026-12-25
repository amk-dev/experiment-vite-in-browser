/* oxlint-disable regexp/no-super-linear-backtracking */
// Native addons built with NAPI-RS come with a WASM variant, published as
// `<name>-wasm32-wasi`. Its browser entry is started here and stands in for the
// Node entry that the package's loader asks for.
import fs from 'node:fs'
import path from 'node:path'

/** Exports by the path of the package's Node entry. @type {Map<string, any>} */
export const wasiBindings = new Map()

export const isWasiEntry = (dir) =>
  dir.endsWith('-wasm32-wasi') && fs.existsSync(`${dir}/package.json`)

const toURL = (content, type) =>
  URL.createObjectURL(new Blob([content], { type }))

export async function loadWasiBinding(dir, bundle) {
  const { main, browser } = JSON.parse(
    fs.readFileSync(`${dir}/package.json`, 'utf8'),
  )
  const nodeEntry = path.join(dir, main)
  if (typeof browser !== 'string' || wasiBindings.has(nodeEntry)) return
  // `process` would make the WASM runtime believe that it runs in Node
  const options = { browser: true, define: { process: 'undefined' } }
  const urls = []
  const plugin = {
    name: 'vite-in-browser:wasi-urls',
    transform: {
      order: 'pre',
      async handler(code, id) {
        if (path.dirname(id) !== dir) return
        const matches = [
          ...code.matchAll(
            /new URL\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url\s*,?\s*\)/g,
          ),
        ]
        for (const [source, , target] of matches) {
          const file = path.join(
            dir,
            target.replace(/^@?[^./][^/]*\/(?:[^/]*wasm32-wasi\/)?/, ''),
          )
          const url = target.endsWith('.wasm')
            ? toURL(fs.readFileSync(file), 'application/wasm')
            : toURL((await bundle(file, options)).code, 'text/javascript')
          urls.push(url)
          code = code.replace(source, `new URL(${JSON.stringify(url)})`)
        }
        return code
      },
    },
  }
  const { code } = await bundle(path.join(dir, browser), {
    ...options,
    plugins: [plugin],
  })
  const url = toURL(code, 'text/javascript')
  wasiBindings.set(nodeEntry, { ...(await import(/* @vite-ignore */ url)) })
  // the URLs of threads stay valid, more can be started at any time
  URL.revokeObjectURL(url)
}
