import fs from 'node:fs'
import path from 'node:path'
// Runs code from the virtual file system inside this worker: `vite.config.ts`,
// Vite plugins, PostCSS plugins, Sass, Less, ...
//
// The entry is bundled together with its dependencies and evaluated from a blob
// URL. Node builtins and the packages that Vite itself runs on are not bundled
// but linked to the copies in this worker.
import MagicString from 'magic-string'
import { rolldown } from 'rolldown'
import { ResolverFactory } from 'rolldown/experimental'
import { builtins, runtimeModules } from './builtins.js'
import { isWasiEntry, loadWasiBinding, wasiBindings } from './wasi.js'

const HOST = '__viteBrowserModules__'
const host = (globalThis[HOST] = Object.create(null))
const varPrefix = '__vite_browser_import_meta_'
const DYNAMIC_IMPORT = '__viteBrowserImport__'

/** `import(expression)`, where the target is only known when it runs. */
globalThis[DYNAMIC_IMPORT] = async (id, importer) => {
  id = String(id)
  if (/^(?:https?|blob|data):/.test(id)) return import(/* @vite-ignore */ id)
  if (await linkToHost(id)) return host[id]
  const file = await resolveImport(id, importer)
  return file.includes('/node_modules/')
    ? importPackage(file)
    : (await loadModule(file)).module
}

async function linkToHost(id) {
  const name = id.replace(/^node:/, '')
  if (name in builtins) host[id] = builtins[name]
  else if (id in runtimeModules)
    host[id] ??= { ...(await runtimeModules[id]()) }
  else return false
  return true
}

const hostPlugin = (entry) => ({
  name: 'vite-in-browser:host',
  resolveId: {
    order: 'pre',
    async handler(id, importer, { kind }) {
      if (id.startsWith('\0')) return
      // Rolldown's helpers must not depend on a CommonJS module, whose wrapper is
      // one of those helpers
      if (importer?.startsWith('\0rolldown/')) return '\0runtime-require'
      if (await linkToHost(id)) return `\0host:${id}`
      if (id.includes('wasi')) {
        const resolved = await this.resolve(id, importer, {
          skipSelf: true,
          kind,
        }).catch(() => null)
        if (resolved && wasiBindings.has(resolved.id)) {
          host[resolved.id] = wasiBindings.get(resolved.id)
          return `\0host:${resolved.id}`
        }
      }
      // `require()` and `import()` of missing packages is how optional dependencies
      // are probed: fail when it runs, not when bundling
      if (importer && kind !== 'import-statement') {
        const resolved = await this.resolve(id, importer, {
          skipSelf: true,
          kind,
        }).catch(() => null)
        return resolved ?? `\0missing:${id}`
      }
    },
  },
  load: {
    filter: { id: /^\0(?:(?:host|missing):|runtime-require$)/ },
    handler(id) {
      if (id === '\0runtime-require') {
        // `require(variable)` is resolved from the entry, the blob URL has no location
        return `export const createRequire = () => globalThis.${HOST}['node:module'].createRequire(${JSON.stringify(entry)})`
      }
      if (id.startsWith('\0host:')) {
        return {
          code: `module.exports = globalThis.${HOST}[${JSON.stringify(id.slice(6))}]`,
          moduleType: 'js',
        }
      }
      const name = id.slice(9)
      return {
        code: `throw Object.assign(new Error(${JSON.stringify(`Cannot find module '${name}'`)}), { code: 'MODULE_NOT_FOUND' }); module.exports = {}`,
        moduleType: 'js',
      }
    },
  },
})

let esmResolver
async function resolveImport(id, importer) {
  // config loaders append `?t=…` to get past the module cache of Node
  if (id.startsWith('file://')) return decodeURIComponent(new URL(id).pathname)
  if (id.startsWith('/')) return id.replace(/\?.*$/, '')
  esmResolver ??= new ResolverFactory({
    conditionNames: ['node', 'import', 'module-sync', 'default'],
    mainFields: ['module', 'main'],
  })
  const { path: file, error } = await esmResolver.async(
    path.dirname(importer),
    id,
  )
  if (!file)
    throw Object.assign(
      new Error(
        `Cannot find package '${id}' imported from ${importer}\n${error}`,
      ),
      { code: 'ERR_MODULE_NOT_FOUND' },
    )
  return file
}

/** Replaces `import(expression)`; Preact's plugin hides one in a `new Function`. */
function replaceDynamicImports(code, id, s, parse) {
  const importer = JSON.stringify(id)
  for (const match of code.matchAll(
    /new Function\(\s*(['"])(\w+)\1\s*,\s*(['"])return import\(\2\);?\3\s*\)/g,
  )) {
    s.overwrite(
      match.index,
      match.index + match[0].length,
      `((id) => globalThis.${DYNAMIC_IMPORT}(id, ${importer}))`,
    )
  }
  if (!/\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*[^\s'"/]/.test(code)) return
  const isImport = (node) =>
    node.type === 'ImportExpression' &&
    !(
      node.source.type === 'Literal' ||
      (node.source.type === 'TemplateLiteral' &&
        !node.source.expressions.length)
    )
  const visit = (node) => {
    if (isImport(node)) {
      s.overwrite(
        node.start,
        node.start + 'import'.length,
        `globalThis.${DYNAMIC_IMPORT}`,
      )
      s.appendLeft(node.source.end, `, ${importer}`)
      if (node.options) s.remove(node.source.end, node.options.end)
    }
    for (const key in node) {
      const value = node[key]
      if (value && typeof value === 'object') {
        for (const child of Array.isArray(value) ? value : [value])
          if (typeof child?.type === 'string') visit(child)
      }
    }
  }
  const lang = /\.[cm]?([jt]sx?)$/.exec(id)[1]
  visit(
    parse(code, { lang: lang === 'ts' ? 'ts' : lang === 'js' ? 'js' : lang }),
  )
}

/** Gives every module the `import.meta.url`, `__dirname`, ... of its original file. */
const locationPlugin = {
  name: 'vite-in-browser:location',
  transform: {
    filter: {
      id: /\.[cm]?[jt]sx?$/,
      code: /import\.meta|__dirname|__filename|\bimport\s*\(|return import\(/,
    },
    handler(code, id) {
      const url = JSON.stringify(`file://${id}`)
      const file = JSON.stringify(id)
      const dir = JSON.stringify(path.dirname(id))
      const s = new MagicString(code)
      replaceDynamicImports(code, id, s, (...args) => this.parse(...args))
      const hashbang = /^#!.*/.exec(code)?.[0].length ?? 0
      s.appendRight(
        hashbang,
        `${hashbang ? '\n' : ''}const ${varPrefix}url = ${url}, ${varPrefix}dirname = ${dir}, ${varPrefix}filename = ${file}, ${varPrefix}resolve = (id) => 'file://' + globalThis.${HOST}['node:module'].createRequire(${file}).resolve(id);`,
      )
      return { code: s.toString(), map: s.generateMap({ hires: 'boundary' }) }
    },
  },
}

async function bundle(entry, { define, plugins = [], browser = false } = {}) {
  if (!browser) await linkToHost('node:module')
  const build = await rolldown({
    input: entry,
    cwd: path.dirname(entry),
    platform: browser ? 'browser' : 'node',
    treeshake: false,
    resolve: browser
      ? undefined
      : {
          mainFields: ['module', 'main'],
          conditionNames: ['node', 'import', 'module-sync', 'default'],
        },
    transform: {
      define: {
        'process.env.NODE_ENV': 'process.env.NODE_ENV',
        'import.meta.url': `${varPrefix}url`,
        'import.meta.dirname': `${varPrefix}dirname`,
        'import.meta.filename': `${varPrefix}filename`,
        'import.meta.resolve': `${varPrefix}resolve`,
        __dirname: `${varPrefix}dirname`,
        __filename: `${varPrefix}filename`,
        ...define,
      },
    },
    plugins: [...plugins, !browser && hostPlugin(entry), locationPlugin],
    onLog(level, log, handler) {
      if (log.code === 'UNRESOLVED_IMPORT') throw new Error(log.message)
      if (level === 'error') handler(level, log)
    },
  })
  try {
    const { output } = await build.generate({
      format: 'esm',
      codeSplitting: false,
      exports: 'named',
    })
    return { code: output[0].code, files: await build.watchFiles }
  } finally {
    await build.close()
  }
}

/** @returns {Promise<{ module: any, dependencies: string[] }>} */
export async function loadModule(entry) {
  if (entry.startsWith('file://'))
    entry = decodeURIComponent(new URL(entry).pathname)
  const { code, files } = await bundle(entry)
  const url = URL.createObjectURL(
    new Blob([code, `\n//# sourceURL=${entry}`], { type: 'text/javascript' }),
  )
  try {
    return {
      module: await import(/* @vite-ignore */ url),
      dependencies: files.filter(
        (file) => file.startsWith('/') && !file.includes('/node_modules/'),
      ),
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

const packages = new Map()
/** For installed packages, which do not change until the next install. */
export function importPackage(file) {
  if (!packages.has(file)) {
    packages.set(
      file,
      loadModule(file).then(
        ({ module }) => module,
        (error) => {
          packages.delete(file)
          throw error
        },
      ),
    )
  }
  return packages.get(file)
}
export function clearPackageCache() {
  packages.clear()
  esmResolver?.clearCache()
}

/**
 * Makes the WASM builds of native addons available to `require()`. They start
 * asynchronously, so this has to happen before anyone asks for them.
 */
export async function loadWasiBindings(nodeModules) {
  if (!fs.existsSync(nodeModules)) return
  const dirs = fs
    .readdirSync(nodeModules)
    .flatMap((name) =>
      name.startsWith('@')
        ? fs
            .readdirSync(`${nodeModules}/${name}`)
            .map((child) => `${nodeModules}/${name}/${child}`)
        : [`${nodeModules}/${name}`],
    )
  await Promise.all(
    dirs.filter(isWasiEntry).map((dir) => loadWasiBinding(dir, bundle)),
  )
}

export async function loadConfigFile(file) {
  const { module, dependencies } = await loadModule(file)
  return { configExport: module.default, dependencies }
}
