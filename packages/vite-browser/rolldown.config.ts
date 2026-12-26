import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import MagicString from 'magic-string'
import type { Plugin, RolldownOptions } from 'rolldown'
import { defineConfig } from 'rolldown'
import { dts } from 'rolldown-plugin-dts'
import vitePkg from '../vite/package.json' with { type: 'json' }

const dirname = path.dirname(fileURLToPath(import.meta.url))
const viteDir = path.resolve(dirname, '../vite')
const require = createRequire(import.meta.url)
const src = (file: string) => path.join(dirname, 'src', file)
const pkgDir = (name: string) => {
  let dir = path.dirname(require.resolve(name))
  while (
    !fs.existsSync(path.join(dir, 'package.json')) ||
    !JSON.parse(read(path.join(dir, 'package.json'))).version
  ) {
    dir = path.dirname(dir)
  }
  return dir
}
const read = (file: string) => fs.readFileSync(file, 'utf8')
const version = (dir: string): string =>
  JSON.parse(read(path.join(dir, 'package.json'))).version

const rolldownDist = path.join(
  path.dirname(require.resolve('@rolldown/browser/package.json')),
  'dist',
)
const lightningcssDir = path.dirname(
  require.resolve('lightningcss-wasm/lightningcss_node.wasm'),
)
const oxideDir = fs.realpathSync(
  path.join(dirname, 'node_modules/@tailwindcss/oxide-wasm32-wasi'),
)
const wasmRuntimeDir = fs.realpathSync(
  path.join(rolldownDist, '../../../@napi-rs/wasm-runtime'),
)
const unenvDir = pkgDir('unenv')

// where the bundled Vite believes to be installed, see `vite-files.json`
const VIRTUAL_VITE_ENTRY = '/node_modules/vite/dist/node/index.js'

const providedPackages = {
  vite: vitePkg.version,
  rolldown: version(path.dirname(rolldownDist)),
  '@rolldown/browser': version(path.dirname(rolldownDist)),
  lightningcss: version(lightningcssDir),
  '@tailwindcss/oxide': version(oxideDir),
  fsevents: '',
}

// #region Node.js replacements

/** Implemented here. Everything else comes from unenv. */
const nodeModules: Record<string, string> = {
  assert: src('node/assert.cjs'),
  'assert/strict': src('node/assert.cjs'),
  buffer: src('node/buffer.js'),
  crypto: src('node/crypto.js'),
  events: require.resolve('events/'),
  fs: src('node/fs.js'),
  'fs/promises': src('node/fs-promises.js'),
  module: src('node/module.js'),
  path: src('node/path.js'),
  'path/posix': src('node/path.js'),
  process: src('node/process.js'),
  stream: src('node/stream.js'),
  string_decoder: require.resolve('string_decoder/'),
  util: src('node/util.js'),
}

const aliases: Record<string, string> = {
  '#vite/index': path.join(viteDir, 'src/node/index.ts'),
  '#vite/internalIndex': path.join(viteDir, 'src/node/internalIndex.ts'),
  '#vite/server/hmr': path.join(viteDir, 'src/node/server/hmr.ts'),
  '#module-sync-enabled': path.join(viteDir, 'misc/false.js'),
  'vite/module-runner': path.join(viteDir, 'src/module-runner/index.ts'),
  chokidar: src('node/chokidar.js'),
  rolldown: path.join(rolldownDist, 'index.browser.mjs'),
  'rolldown/experimental': path.join(
    rolldownDist,
    'experimental-index.browser.mjs',
  ),
  'rolldown/filter': path.join(rolldownDist, 'filter-index.mjs'),
  'rolldown/parseAst': src('node/parseAst.js'),
  'rolldown/plugins': path.join(rolldownDist, 'plugins-index.browser.mjs'),
  'rolldown/utils': path.join(rolldownDist, 'utils-index.browser.mjs'),
  lightningcss: src('node/lightningcss.js'),
  '#lightningcss-wasm': path.join(lightningcssDir, 'index.mjs'),
  '@tailwindcss/oxide': src('node/tailwindcss-oxide.js'),
  '#tailwindcss-oxide-wasm': path.join(
    oxideDir,
    'tailwindcss-oxide.wasi-browser.js',
  ),
}

/** Packages for things that do not exist in a browser: processes, editors, sockets. */
const unsupportedRE =
  /^(?:open|launch-editor-middleware|http-proxy-3|ws|@vitejs\/devtools(?:\/.*)?|@voidzero-dev\/vite-task-client|esbuild|jiti|tsx(?:\/.*)?|pnpapi|napi-windows-process-start-time|fsevents)$/

function browserPlugin(): Plugin {
  const unenvModules = new Map(
    fs
      .readdirSync(path.join(unenvDir, 'dist/runtime/node'), {
        recursive: true,
        encoding: 'utf8',
      })
      .filter((file) => file.endsWith('.mjs'))
      .filter((file) => !file.startsWith('internal'))
      .map((file) => [
        file.slice(0, -4).replaceAll('\\', '/'),
        path.join(unenvDir, 'dist/runtime/node', file),
      ]),
  )
  return {
    name: 'vite-browser:node',
    resolveId: {
      order: 'pre',
      handler(id, importer) {
        if (Object.hasOwn(aliases, id)) return aliases[id]
        if (
          /^\.\.?(?:\/server)?\/ws$/.test(id) &&
          importer?.startsWith(path.join(viteDir, 'src/node'))
        ) {
          return src('worker/ws.js')
        }
        const name = id.replace(/^node:/, '')
        const file = nodeModules[name] ?? unenvModules.get(name)
        if (file) return file
        if (id.startsWith('node:'))
          this.error(
            `No browser replacement for "${id}", imported by ${importer}`,
          )
        if (unsupportedRE.test(id))
          return { id: `\0unsupported:${id}`, moduleSideEffects: false }
      },
    },
    load: {
      filter: { id: /^\0unsupported:/ },
      handler(id) {
        const name = id.slice('\0unsupported:'.length)
        const names: Record<string, string[]> = {
          esbuild: [
            'transform',
            'transformSync',
            'version',
            'formatMessages',
            'build',
          ],
        }
        // Vite uses this one unconditionally, as a no-op outside of Vite Task
        if (name === '@voidzero-dev/vite-task-client') {
          const exports = [
            ...read(
              require.resolve('@voidzero-dev/vite-task-client', {
                paths: [viteDir],
              }),
            ).matchAll(/export function (\w+)/g),
          ]
          return exports
            .map(([, fn]) => `export const ${fn} = () => {}`)
            .join('\n')
        }
        return [
          `const fail = () => { throw new Error(${JSON.stringify(`"${name}" is not available in vite-browser`)}) }`,
          // connect middlewares are created even if they are never called
          name === 'launch-editor-middleware'
            ? 'export default () => fail'
            : 'export default fail',
          ...(names[name] ?? []).map((key) => `export { fail as ${key} }`),
        ].join('\n')
      },
    },
  }
}
// #endregion

// #region Patches

interface Patch {
  find: string | RegExp
  replace: string
}

/** Source files that need more than another import. Fails if upstream moved the code. */
const patches: Record<string, { prepend?: string; replace: Patch[] }> = {
  // load the config with our loader, not with Node's
  [path.join(viteDir, 'src/node/config.ts')]: {
    prepend: `import { loadConfigFile as __loadConfigFile } from ${JSON.stringify(src('worker/loader.js'))};`,
    replace: [
      {
        find: /await \(configLoader === 'bundle'\s*\? bundleAndLoadConfigFile\(/,
        replace: `await (configLoader !== undefined ? __loadConfigFile(`,
      },
    ],
  },
  // load preprocessors from the virtual node_modules, with the global from `loader.js`
  // because Less and Stylus run in a function that is recreated from its source
  [path.join(viteDir, 'src/node/plugins/css.ts')]: {
    replace: [
      ['import(pathToFileURL(sssPath).href)', 'sssPath'],
      ['() => import(sassPath)', 'sassPath'],
      ['import(sassPackage.path)', 'sassPackage.path'],
      ['import(lessPath)', 'lessPath'],
      ['import(stylusPath)', 'stylusPath'],
    ].map(([find, file]) => ({
      find,
      replace: find.replace(
        /import\(.*\)/,
        `globalThis.__viteBrowserImport__(${file}, '/')`,
      ),
    })),
  },
  [path.join(wasmRuntimeDir, 'fs-proxy.js')]: { replace: fsProxyPatches() },
  [path.join(rolldownDist, 'wasi-worker-browser.mjs')]: {
    prepend: `import { createThreadFs } from ${JSON.stringify(src('worker/threadFs.js'))};`,
    replace: [
      {
        find: 'const fs = createFsProxy(__memfsExported)',
        replace:
          'const fs = createThreadFs(createFsProxy(__memfsExported), __memfsExported.constants ?? __memfsExported.fs.constants)',
      },
    ],
  },
  // the WASM runtime must not mistake our `process` for Node's
  [path.join(rolldownDist, 'rolldown-binding.wasi-browser.js')]: {
    prepend: `import { FS_VERSION, fsVersion, trackChanges } from ${JSON.stringify(src('worker/fsVersion.js'))}; const process = undefined;`,
    replace: [
      {
        find: 'const { fs: __fs, vol: __volume } = memfs();',
        replace:
          'const { fs: __fs, vol: __volume } = memfs(); trackChanges(__fs);',
      },
      {
        find: '__wasiWorkers.add(worker)',
        replace:
          '__wasiWorkers.add(worker); worker.postMessage({ [FS_VERSION]: fsVersion })',
      },
      {
        find: './rolldown-binding.wasm32-wasi.wasm',
        replace: '../rolldown.wasm',
      },
      { find: './wasi-worker-browser.mjs', replace: '../rolldown-thread.js' },
    ],
  },
  [path.join(oxideDir, 'tailwindcss-oxide.wasi-browser.js')]: {
    replace: [
      // `scanFiles()` blocks the worker until its threads are done, and a blocked
      // worker cannot start threads: start them now
      {
        find: 'instantiateNapiModuleSync as',
        replace: 'instantiateNapiModule as',
      },
      {
        find: '= __emnapiInstantiateNapiModuleSync(__wasmFile, {',
        replace:
          '= await __emnapiInstantiateNapiModuleSync(__wasmFile, {\n  reuseWorker: { size: 4 },',
      },
      {
        find: './tailwindcss-oxide.wasm32-wasi.wasm',
        replace: '../tailwindcss-oxide.wasm',
      },
      {
        find: './wasi-worker-browser.mjs',
        replace: '../tailwindcss-oxide-thread.js',
      },
    ],
  },
  [path.join(lightningcssDir, 'index.mjs')]: {
    replace: [
      { find: 'lightningcss_node.wasm', replace: '../lightningcss.wasm' },
    ],
  },
}

/** Every file access of a thread goes through these two functions. */
function fsProxyPatches(): Patch[] {
  return [
    // one buffer per thread, large enough for most source files
    {
      find: 'const sab = new SharedArrayBuffer(RESPONSE_BUFFER_SIZE)',
      replace:
        'const sab = (sharedBuffer ??= new SharedArrayBuffer(256 * 1024))',
    },
    { find: /const RESPONSE_BUFFER_SIZE = .*/, replace: 'let sharedBuffer' },
    {
      find: /const \[entry\] =\s*Object\.entries\(memfs\)\.filter\([\s\S]*?\)\[0\] \?\? \[\]/,
      replace: 'const entry = getConstructorNames(memfs).get(obj.constructor)',
    },
    {
      find: 'export const createOnMessage = (fs) => {',
      replace: `const constructorNames = new WeakMap()
const getConstructorNames = (memfs) => {
  let names = constructorNames.get(memfs)
  if (!names) constructorNames.set(memfs, (names = new Map(Object.entries(memfs).filter(([, v]) => typeof v === 'function').map(([k, v]) => [v, k]))))
  return names
}
// most lookups fail, and nobody reads the stack traces
export const createOnMessage = (fs) => {
  const onMessage = createSlowOnMessage(fs)
  return (event) => {
    const limit = Error.stackTraceLimit
    Error.stackTraceLimit = 0
    try {
      onMessage(event)
    } finally {
      Error.stackTraceLimit = limit
    }
  }
}
const createSlowOnMessage = (fs) => {`,
    },
  ]
}

function patchPlugin(): Plugin {
  return {
    name: 'vite-browser:patch',
    transform: {
      order: 'pre',
      handler(code, id) {
        const file = path.normalize(id)
        const patch = patches[file]
        const inVite = file.startsWith(path.join(viteDir, 'src/node'))
        const inOxide =
          file.startsWith(oxideDir) && file.includes('node_modules/@')
        if (
          !patch &&
          !inVite &&
          !inOxide &&
          !file.endsWith(path.normalize('postcss-load-config/src/index.js'))
        )
          return
        const s = new MagicString(code)
        if (patch) {
          if (patch.prepend) s.prepend(`${patch.prepend}\n`)
          for (const { find, replace } of patch.replace) {
            const matches =
              typeof find === 'string'
                ? code.split(find).length - 1
                : +find.test(code)
            if (matches !== 1)
              this.error(
                `Expected exactly one match for ${find} in ${file}, found ${matches}`,
              )
            s.replace(find, replace)
          }
        }
        // Tailwind's binding brings its own copy of the WASM runtime
        if (
          inOxide &&
          code.includes('process.versions') &&
          !/^(?:var|let|const) process\b/m.test(code)
        )
          s.prepend('const process = undefined;\n')
        if (inVite) {
          s.replaceAll(
            /fileURLToPath\(\s*(?:\/\*\*[^*]*\*\/ )?import\.meta\.url,?\s*\)/g,
            JSON.stringify(VIRTUAL_VITE_ENTRY),
          )
          s.replaceAll(
            /(?<!fileURLToPath\(\s*)\/\*\* #__KEEP__ \*\/ import\.meta\.url/g,
            JSON.stringify(`file://${VIRTUAL_VITE_ENTRY}`),
          )
        }
        return { code: s.toString(), map: s.generateMap({ hires: 'boundary' }) }
      },
    },
    resolveId: {
      order: 'pre',
      handler(id, importer) {
        if (id === './req.js' && importer?.includes('postcss-load-config'))
          return src('worker/postcssRequire.cjs')
      },
    },
  }
}
// #endregion

/** Files that are used as they are. */
function assetsPlugin(): Plugin {
  return {
    name: 'vite-browser:assets',
    generateBundle() {
      const emit = (fileName: string, file: string) =>
        this.emitFile({
          type: 'asset',
          fileName,
          source: fs.readFileSync(file),
        })
      emit(
        'rolldown.wasm',
        path.join(rolldownDist, 'rolldown-binding.wasm32-wasi.wasm'),
      )
      emit(
        'lightningcss.wasm',
        path.join(lightningcssDir, 'lightningcss_node.wasm'),
      )
      emit(
        'tailwindcss-oxide.wasm',
        path.join(oxideDir, 'tailwindcss-oxide.wasm32-wasi.wasm'),
      )

      const clientDir = path.join(viteDir, 'dist/client')
      if (!fs.existsSync(clientDir))
        this.error('Build packages/vite first: pnpm --filter vite build-bundle')
      const files: Record<string, string> = {
        'package.json': JSON.stringify({
          name: 'vite',
          version: vitePkg.version,
          type: 'module',
        }),
      }
      for (const name of fs.readdirSync(clientDir)) {
        if (name.endsWith('.mjs'))
          files[`dist/client/${name}`] = read(path.join(clientDir, name))
      }
      // imports have to stay in front, but they are hoisted anyway
      files['dist/client/client.mjs'] =
        `${read(src('client/hmrSocket.js'))}\n${files['dist/client/client.mjs']}`
      this.emitFile({
        type: 'asset',
        fileName: 'vite-files.json',
        source: JSON.stringify(files),
      })
    },
  }
}

/** The demo page with the templates of create-vite. */
function demoPlugin(): Plugin {
  const templatesDir = path.resolve(dirname, '../create-vite')
  const names = [
    'react-ts',
    'vue-ts',
    'svelte-ts',
    'solid-ts',
    'preact-ts',
    'lit-ts',
    'vanilla-ts',
  ]
  const isText = /\.(?:html|css|json|svg|md|[jt]sx?|vue|svelte)$|^\./

  const readTemplate = (dir: string) => {
    const files: Record<string, string | { base64: string }> = {}
    for (const entry of fs.readdirSync(dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (
        !entry.isFile() ||
        entry.name === 'README.md' ||
        entry.name.startsWith('_')
      )
        continue
      const file = path.join(entry.parentPath, entry.name)
      const name = path.relative(dir, file).replaceAll('\\', '/')
      files[name] = isText.test(entry.name)
        ? read(file)
        : { base64: fs.readFileSync(file, 'base64') }
    }
    return files
  }
  return {
    name: 'vite-browser:demo',
    generateBundle() {
      const templates = Object.fromEntries(
        names.map((name) => [
          name,
          readTemplate(path.join(templatesDir, `template-${name}`)),
        ]),
      )
      templates['react-tailwind'] = {
        ...templates['react-ts'],
        ...readTemplate(path.join(dirname, 'demo/template-tailwind')),
      }
      this.emitFile({
        type: 'asset',
        fileName: 'templates.json',
        source: JSON.stringify(templates),
      })
      this.emitFile({
        type: 'asset',
        fileName: 'index.html',
        source: read(path.join(dirname, 'demo/index.html')),
      })
    },
  }
}

/**
 * `@pierre/diffs` loads Shiki and its hundreds of languages on demand, but the
 * demo uses `@pierre/highlights` instead.
 */
function withoutShikiPlugin(): Plugin {
  return {
    name: 'vite-browser:without-shiki',
    resolveId: {
      order: 'pre',
      handler(id) {
        if (
          /^shiki(?:\/|$)/.test(id) ||
          id === '@pierre/theming/themes' ||
          id === './backends/shiki.js'
        )
          return '\0without-shiki'
      },
    },
    load: {
      filter: { id: /^\0without-shiki$/ },
      handler: () =>
        `throw new Error('The demo is bundled without Shiki'); export {}`,
    },
  }
}

/** The licenses of everything that ends up in the output directory. */
function licensePlugin(assetDirs: string[] = []): Plugin {
  const bundledPackages = new Map<string, string>()
  const collect = (file: string) => {
    for (
      let dir = path.dirname(file);
      dir.includes('node_modules');
      dir = path.dirname(dir)
    ) {
      const manifest = path.join(dir, 'package.json')
      if (!fs.existsSync(manifest)) continue
      const { name, version, license, author } = JSON.parse(read(manifest))
      if (!name || !version) continue
      if (bundledPackages.has(name)) return
      const texts = fs
        .readdirSync(dir)
        .filter((file) =>
          /^(?:licen[cs]e|copying|notice|third-party)/i.test(file),
        )
      const by = typeof author === 'string' ? author : author?.name
      bundledPackages.set(
        name,
        [
          `## ${name}@${version}`,
          `License: ${license ?? 'see below'}`,
          by && `By: ${by}`,
          ...texts.map((file) => `\n${read(path.join(dir, file)).trim()}`),
        ]
          .filter(Boolean)
          .join('\n'),
      )
      return
    }
  }
  return {
    name: 'vite-browser:license',
    generateBundle(_, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk')
          for (const id of output.moduleIds)
            if (path.isAbsolute(id)) collect(id)
      }
      for (const dir of assetDirs) collect(path.join(dir, 'index.js'))
      const texts = [...bundledPackages]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([, text]) => text)
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD-PARTY-LICENSES.md',
        source: `# Licenses of bundled packages\n\nVite itself is covered by the LICENSE file of this package.\n\n${texts.join('\n\n---\n\n')}\n`,
      })
    },
  }
}

const shared = {
  platform: 'browser',
  resolve: {
    modules: [
      path.join(viteDir, 'node_modules'),
      path.join(dirname, 'node_modules'),
      'node_modules',
    ],
  },
  // the size of the WASM files makes this irrelevant, but it still helps to parse less
  treeshake: true,
} satisfies RolldownOptions

const worker = defineConfig({
  ...shared,
  input: { worker: src('worker/index.js') },
  transform: {
    // `platform: 'browser'` would set it to "development", for builds as well
    define: {
      'process.env.NODE_ENV': 'process.env.NODE_ENV',
      __PROVIDED_PACKAGES__: JSON.stringify(providedPackages),
    },
    inject: {
      process: [src('node/process.js'), 'process'],
      Buffer: [src('node/buffer.js'), 'Buffer'],
    },
  },
  output: {
    dir: 'dist',
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
    minify: 'dce-only',
  },
  plugins: [
    browserPlugin(),
    patchPlugin(),
    assetsPlugin(),
    licensePlugin([rolldownDist, lightningcssDir, oxideDir]),
  ],
})

const thread = (name: string, input: string) =>
  defineConfig({
    ...shared,
    resolve: undefined,
    input: { [name]: input },
    output: { dir: 'dist', entryFileNames: '[name].js', codeSplitting: false },
    plugins: [patchPlugin()],
  })

const client = defineConfig({
  ...shared,
  input: { index: src('client/index.ts') },
  output: { dir: 'dist', entryFileNames: '[name].js' },
})

const serviceWorker = defineConfig({
  ...shared,
  input: { sw: src('client/sw.js') },
  output: { dir: 'dist', entryFileNames: '[name].js' },
})

const demo = defineConfig({
  ...shared,
  input: { main: path.join(dirname, 'demo/main.ts') },
  external: ['@antidrawhq/vite-browser'],
  output: {
    dir: 'dist/demo',
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
    minify: true,
    paths: { '@antidrawhq/vite-browser': '../index.js' },
  },
  plugins: [withoutShikiPlugin(), demoPlugin(), licensePlugin()],
})

const types = defineConfig({
  input: { index: src('client/index.ts') },
  output: { dir: 'dist' },
  plugins: [dts({ dtsOnly: true })],
})

export default defineConfig([
  worker,
  thread('rolldown-thread', path.join(rolldownDist, 'wasi-worker-browser.mjs')),
  thread(
    'tailwindcss-oxide-thread',
    path.join(oxideDir, 'wasi-worker-browser.mjs'),
  ),
  client,
  serviceWorker,
  demo,
  types,
])
