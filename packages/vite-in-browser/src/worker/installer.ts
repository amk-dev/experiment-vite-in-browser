import {
  type Packument,
  type RootManifest,
  type TreeNode,
  getLocation,
  isNative,
  resolveTree,
} from './resolveTree.ts'
import { readTar } from './tar.ts'

export interface InstallProgress {
  phase: 'resolve' | 'download'
  done: number
  total: number
  name?: string
}
export interface InstallerOptions {
  registry?: string
  isProvided: (name: string) => boolean
  readFile: (path: string) => string | undefined
  /** Replaces the package, but keeps packages nested in its `node_modules`. */
  writePackage: (location: string, files: Map<string, Uint8Array>) => void
  /** Removes installed packages that are not in the list. */
  prune: (locations: Set<string>) => void
  warn: (message: string) => void
  onProgress?: (progress: InstallProgress) => void
  /** Return false to keep a file of a package out of memory. */
  filterFile?: (path: string) => boolean
}

interface LockPackage {
  name?: string
  version: string
  resolved: string
  integrity?: string
}
interface Lockfile {
  name?: string
  lockfileVersion: 3
  requires: true
  packages: Record<string, any>
}

const CACHE = 'vite-in-browser:npm:v1'
/** Tells which tarball a directory was created from. */
export const MARKER = '.vite-in-browser-installed'

/** Types, docs and source maps of dependencies are never needed to run or build an app. */
export const defaultFilterFile = (path: string): boolean =>
  !/\.(?:d\.[cm]?ts|d\.[cm]?ts\.map|[cm]?js\.map|css\.map|flow|md|markdown|tsbuildinfo|node)$/i.test(
    path,
  )

function createLimit(max: number) {
  let active = 0
  const queue: (() => void)[] = []
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((resolve) => queue.push(resolve))
    active++
    try {
      return await run()
    } finally {
      active--
      queue.shift()?.()
    }
  }
}

async function fetchRetry(url: string, init?: RequestInit): Promise<Response> {
  let failure: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt)
      await new Promise((resolve) => setTimeout(resolve, 300 * 3 ** attempt))
    try {
      const response = await fetch(url, init)
      if (response.ok) return response
      failure = new Error(
        `${response.status} ${response.statusText} for ${url}`,
      )
      if (response.status < 500 && response.status !== 429) break
    } catch (error) {
      failure = new Error(
        `Could not download ${url}: ${(error as Error).message}`,
      )
    }
  }
  throw failure
}

async function verify(
  bytes: Uint8Array<ArrayBuffer>,
  integrity: string,
  url: string,
): Promise<void> {
  const supported = integrity
    .split(/\s+/)
    .filter((entry) => /^sha(?:1|256|384|512)-/.test(entry))
  if (!supported.length) return
  for (const entry of supported) {
    const [algorithm, expected] = [
      entry.slice(0, entry.indexOf('-')),
      entry.slice(entry.indexOf('-') + 1).split('?')[0],
    ]
    const digest = new Uint8Array(
      await crypto.subtle.digest(algorithm.replace('sha', 'SHA-'), bytes),
    )
    let binary = ''
    for (const byte of digest) binary += String.fromCharCode(byte)
    if (btoa(binary) === expected) return
  }
  throw new Error(`Integrity check failed for ${url}`)
}

const walk = (node: TreeNode): TreeNode[] =>
  [...node.children.values()].flatMap((child) => [child, ...walk(child)])

const byKey = ([a]: [string, unknown], [b]: [string, unknown]) =>
  a < b ? -1 : 1
const sameDependencies = (
  a: Record<string, string> = {},
  b: Record<string, string> = {},
) =>
  JSON.stringify(Object.entries(a).sort(byKey)) ===
  JSON.stringify(Object.entries(b).sort(byKey))

/** Installs the dependencies of `package.json`, returns the content of the new `package-lock.json`. */
export async function install(
  options: InstallerOptions,
): Promise<{ installed: number; lockfile: string }> {
  const { readFile, onProgress, filterFile = defaultFilterFile } = options
  const registry = (options.registry ?? 'https://registry.npmjs.org').replace(
    /\/$/,
    '',
  )
  const root: RootManifest & { name?: string; version?: string } = JSON.parse(
    readFile('package.json') ?? '{}',
  )

  let lock: Lockfile | undefined
  const lockSource = readFile('package-lock.json')
  if (lockSource) {
    const parsed = JSON.parse(lockSource)
    const lockRoot = parsed.packages?.['']
    if (
      lockRoot &&
      sameDependencies(lockRoot.dependencies, root.dependencies) &&
      sameDependencies(lockRoot.devDependencies, root.devDependencies)
    ) {
      lock = parsed
    }
  }
  lock ??= await createLock()

  const wanted = Object.entries(lock.packages).filter(([location, pkg]) => {
    if (!location || pkg.link || isNative({ ...pkg, name: location }))
      return false
    // also skip what is nested inside of a provided package
    return location
      .split('node_modules/')
      .slice(1)
      .every((name) => !options.isProvided(name.replace(/\/$/, '')))
  }) as [string, LockPackage][]

  options.prune(new Set(wanted.map(([location]) => location)))
  const missing = wanted.filter(
    ([location, { resolved }]) =>
      readFile(`${location}/${MARKER}`) !== resolved,
  )

  let cache: Cache | undefined
  try {
    cache = await caches.open(CACHE)
  } catch {
    // not available in private windows of some browsers
  }
  const limit = createLimit(12)
  let done = 0
  await Promise.all(
    missing.map(([location, pkg]) =>
      limit(async () => {
        const files = await download(pkg)
        files.set(MARKER, new TextEncoder().encode(pkg.resolved))
        options.writePackage(location, files)
        onProgress?.({
          phase: 'download',
          done: ++done,
          total: missing.length,
          name: location,
        })
      }),
    ),
  )
  return {
    installed: missing.length,
    lockfile: `${JSON.stringify(lock, null, 2)}\n`,
  }

  async function createLock(): Promise<Lockfile> {
    const packuments = new Map<string, Promise<Packument>>()
    const limitMetadata = createLimit(24)
    let resolved = 0
    const tree = await resolveTree(root, {
      isProvided: options.isProvided,
      warn: options.warn,
      getPackument(name) {
        let promise = packuments.get(name)
        if (!promise) {
          promise = limitMetadata(async () => {
            const response = await fetchRetry(
              `${registry}/${name.replace('/', '%2f')}`,
              {
                headers: { accept: 'application/vnd.npm.install-v1+json' },
              },
            )
            const packument = await response.json()
            onProgress?.({
              phase: 'resolve',
              done: ++resolved,
              total: packuments.size,
              name,
            })
            return packument
          })
          packuments.set(name, promise)
        }
        return promise
      },
    })
    const packages: Lockfile['packages'] = {
      '': {
        name: root.name,
        version: root.version,
        dependencies: root.dependencies,
        devDependencies: root.devDependencies,
      },
    }
    for (const node of walk(tree)) {
      const { manifest } = node
      packages[getLocation(node)] = {
        name: manifest.name === node.name ? undefined : manifest.name,
        version: manifest.version,
        resolved: manifest.dist.tarball,
        integrity: manifest.dist.integrity,
        dependencies: manifest.dependencies,
        optionalDependencies: manifest.optionalDependencies,
        peerDependencies: manifest.peerDependencies,
        peerDependenciesMeta: manifest.peerDependenciesMeta,
      }
    }
    return { name: root.name, lockfileVersion: 3, requires: true, packages }
  }

  async function download({
    resolved,
    integrity,
  }: LockPackage): Promise<Map<string, Uint8Array>> {
    // tarballs never change, so cached copies need no revalidation
    let response = await cache?.match(resolved)
    const fromCache = !!response
    response ??= await fetchRetry(resolved)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (integrity) await verify(bytes, integrity, resolved)
    if (!fromCache)
      await cache?.put(resolved, new Response(bytes)).catch(() => {})
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'))
    const tar = new Uint8Array(await new Response(stream).arrayBuffer())
    const files = new Map<string, Uint8Array>()
    for (const { path, content } of readTar(tar)) {
      if (filterFile(path)) files.set(path, content.slice())
    }
    return files
  }
}
