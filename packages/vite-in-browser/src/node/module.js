/* oxlint-disable no-empty-function, unicorn/prefer-node-protocol */
// `node:module`, including a synchronous `require` that runs CommonJS files
// from the virtual file system.
import {
  TraceMap,
  originalPositionFor,
  traceSegment,
} from '@jridgewell/trace-mapping'
import { wasiBindings } from '../worker/wasi.js'
import fs from './fs.js'
import path from './path.js'

let builtins = {}
let resolver
/** Called once at boot, see `src/worker/builtins.js`. */
export function setupModules(options) {
  builtins = options.builtins
  resolver = options.resolver
  builtinModules.push(...Object.keys(builtins))
}

export const builtinModules = []
export const isBuiltin = (id) => id.replace(/^node:/, '') in builtins

const cache = Object.create(null)
export function clearRequireCache() {
  for (const key in cache) delete cache[key]
}

const notFound = (id, from, detail = '') =>
  Object.assign(
    new Error(
      `Cannot find module '${id}' from '${from}'${detail && `\n${detail}`}`,
    ),
    {
      code: 'MODULE_NOT_FOUND',
    },
  )

function resolveFrom(file, id) {
  if (isBuiltin(id)) return id
  const result = resolver.sync(
    path.dirname(file),
    id.startsWith('file://') ? new URL(id).pathname : id,
  )
  if (!result.path) throw notFound(id, file, result.error)
  return result.path
}

function isESM(file, code) {
  if (file.endsWith('.mjs')) return true
  if (file.endsWith('.cjs')) return false
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const pkg = `${dir}/package.json`
    if (fs.existsSync(pkg))
      return JSON.parse(fs.readFileSync(pkg, 'utf8')).type === 'module'
    if (dir === '/') return /^\s*(?:import|export)\s/m.test(code)
  }
}

function load(file) {
  const cached = cache[file]
  if (cached) return cached.exports
  if (wasiBindings.has(file)) return wasiBindings.get(file)
  const code = fs.readFileSync(file, 'utf8')
  const module = (cache[file] = {
    id: file,
    filename: file,
    exports: {},
    loaded: false,
    children: [],
    paths: [],
  })
  try {
    if (file.endsWith('.json')) module.exports = JSON.parse(code)
    else if (file.endsWith('.node'))
      throw new Error(`Native addon "${file}" cannot run in a browser`)
    else if (isESM(file, code)) {
      throw Object.assign(
        new Error(
          `require() of ES Module ${file} is not supported in vite-in-browser`,
        ),
        {
          code: 'ERR_REQUIRE_ESM',
        },
      )
    } else {
      const run = new Function(
        'exports',
        'require',
        'module',
        '__filename',
        '__dirname',
        `${code.replace(/^#!.*/, '')}\n//# sourceURL=${file}`,
      )
      run.call(
        module.exports,
        module.exports,
        createRequire(file),
        module,
        file,
        path.dirname(file),
      )
    }
    module.loaded = true
  } catch (error) {
    delete cache[file]
    throw error
  }
  return module.exports
}

export function createRequire(from) {
  const file = String(from).startsWith('file://')
    ? decodeURIComponent(new URL(from).pathname)
    : String(from)
  const require = (id) => {
    const builtin = builtins[id.replace(/^node:/, '')]
    return builtin ?? load(resolveFrom(file, id))
  }
  require.resolve = (id) => resolveFrom(file, id)
  require.resolve.paths = () => []
  require.cache = cache
  require.extensions = { '.js': undefined, '.json': undefined }
  return require
}

/** https://nodejs.org/api/module.html#class-modulesourcemap */
export class SourceMap {
  constructor(payload) {
    this.payload = payload
    this.map = new TraceMap(payload)
  }
  findEntry(line, column) {
    const segment = traceSegment(this.map, line, column)
    if (!segment) return {}
    const [generatedColumn, source, originalLine, originalColumn, name] =
      segment
    if (source === undefined) return { generatedLine: line, generatedColumn }
    return {
      generatedLine: line,
      generatedColumn,
      originalSource: this.map.resolvedSources[source],
      originalLine,
      originalColumn,
      name: this.map.names[name],
    }
  }
  findOrigin(line, column) {
    const {
      source,
      line: lineNumber,
      column: columnNumber,
      name,
    } = originalPositionFor(this.map, { line, column: column - 1 })
    return source == null
      ? {}
      : { fileName: source, lineNumber, columnNumber: columnNumber + 1, name }
  }
}
export const findSourceMap = () => undefined

export class Module {}
Object.assign(Module, {
  Module,
  createRequire,
  builtinModules,
  isBuiltin,
  _extensions: {},
  _cache: cache,
  _resolveFilename: (id, parent) =>
    resolveFrom(parent?.filename ?? '/index.js', id),
})
export const register = () => {}
export const registerHooks = () => ({ deregister() {} })
export const findPackageJSON = () => undefined
export const enableCompileCache = () => {}
Object.assign(Module, {
  SourceMap,
  findSourceMap,
  register,
  registerHooks,
  findPackageJSON,
  enableCompileCache,
})
export default Module
