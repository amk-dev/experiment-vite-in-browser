// Tailwind's scanner reads files from WASM threads, which wait for this worker,
// which waits for the scanner. So find and read the files here, and leave only
// the extraction of class names to WASM.
import picomatch from 'picomatch'
import { Scanner as WasmScanner } from '#tailwindcss-oxide-wasm'
import fs from './fs.js'
import path from './path.js'

// The rules of Tailwind's automatic source detection:
// https://tailwindcss.com/docs/detecting-classes-in-source-files
const ignoredDirs = new Set([
  '.git',
  '.hg',
  '.jj',
  '.next',
  '.parcel-cache',
  '.pnpm-store',
  '.svelte-kit',
  '.svn',
  '.turbo',
  '.venv',
  '.vercel',
  '.yarn',
  '__pycache__',
  'node_modules',
  'venv',
])
const ignoredFiles =
  /^(?:package-lock\.json|pnpm-lock\.yaml|bun\.lockb?|yarn\.lock|\.gitignore|\.env(?:\..*)?)$/
const ignoredExtensions =
  /\.(?:css|less|lock|sass|scss|styl|log|png|jpe?g|gif|webp|avif|ico|bmp|tiff?|svgz|woff2?|ttf|otf|eot|mp[34]|webm|og[gv]|wav|flac|aac|m4a|mov|avi|pdf|zip|gz|tgz|bz2|7z|rar|tar|wasm|bin|exe|dll|so|dylib|node|map)$/i

function readGitignore(dir) {
  const file = `${dir}/.gitignore`
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith('#'))
    .map((line) => {
      const negated = line.startsWith('!')
      const rule = line.slice(+negated).trim()
      const onlyDirs = rule.endsWith('/')
      const pattern = rule.replace(/^\/|\/$/g, '')
      const anchored = /\/./.test(rule.slice(0, -1)) || rule.startsWith('/')
      return {
        negated,
        onlyDirs,
        match: picomatch(
          anchored ? `${dir}/${pattern}` : `${dir}/**/${pattern}`,
          { dot: true },
        ),
      }
    })
}

function* walk(dir, isIgnored) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, String(entry.name))
    const isDir = entry.isDirectory()
    if (isIgnored(file, String(entry.name), isDir)) continue
    if (isDir) yield* walk(file, isIgnored)
    else yield file
  }
}

function* detect(dir) {
  const rules = []
  const loaded = new Set()
  yield* walk(dir, (file, name, isDir) => {
    const parent = path.dirname(file)
    if (!loaded.has(parent)) {
      loaded.add(parent)
      rules.push(...readGitignore(parent))
    }
    if (
      isDir
        ? ignoredDirs.has(name)
        : ignoredFiles.test(name) || ignoredExtensions.test(name)
    )
      return true
    let ignored = false
    for (const rule of rules)
      if ((isDir || !rule.onlyDirs) && rule.match(file)) ignored = !rule.negated
    return ignored
  })
}

function* findFiles({ base, pattern }) {
  const { base: prefix, glob } = picomatch.scan(pattern)
  const dir = path.resolve(base, prefix)
  if (!fs.existsSync(dir)) return
  if (!glob || glob === '**/*') {
    if (fs.statSync(dir).isDirectory()) yield* detect(dir)
    else yield dir
    return
  }
  // explicit patterns win over .gitignore
  const match = picomatch(glob, { dot: true })
  for (const file of walk(
    dir,
    (_, name, isDir) =>
      isDir && ignoredDirs.has(name) && !pattern.includes(name),
  )) {
    if (match(path.relative(dir, file))) yield file
  }
}

export class Scanner {
  constructor({ sources = [] } = {}) {
    this.sources = sources
    this.wasm = new WasmScanner({ sources: [] })
    this.modified = new Map()
    this.found = []
  }
  collect() {
    const files = new Set()
    for (const source of this.sources) {
      if (source.negated) {
        const target = path.resolve(source.base, source.pattern)
        const match = picomatch([target, `${target}/**`], { dot: true })
        for (const file of files) if (match(file)) files.delete(file)
      } else for (const file of findFiles(source)) files.add(file)
    }
    return (this.found = [...files])
  }
  scan() {
    const changed = this.collect().filter((file) => {
      const { mtimeMs } = fs.statSync(file)
      if (this.modified.get(file) === mtimeMs) return false
      this.modified.set(file, mtimeMs)
      return true
    })
    return this.scanFiles(
      changed.map((file) => ({ file, extension: path.extname(file).slice(1) })),
    )
  }
  scanFiles(entries) {
    if (!entries.length) return []
    return this.wasm.scanFiles(
      entries.map(({ file, content, extension }) => ({
        content: content ?? fs.readFileSync(file, 'utf8'),
        extension,
      })),
    )
  }
  getCandidatesWithPositions({ file, content, extension }) {
    return this.wasm.getCandidatesWithPositions({
      content: content ?? fs.readFileSync(file, 'utf8'),
      extension,
    })
  }
  get files() {
    return this.found
  }
  get globs() {
    return this.sources
      .filter(({ negated }) => !negated)
      .map(({ base, pattern }) => ({ base, pattern }))
  }
  get normalizedSources() {
    return this.globs
  }
}
