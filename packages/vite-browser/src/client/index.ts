import type { FileContent } from '../shared.ts'
import type { InstallProgress } from '../worker/installer.ts'

export type { FileContent, InstallProgress }
export type Files = Record<string, FileContent>

export interface LogMessage {
  level: 'info' | 'warn' | 'error'
  message: string
}

export interface BrowserServerOptions {
  /** The project. Paths are relative to its root, e.g. `src/main.ts`. */
  files: Files
  /**
   * URL of the directory with the files that `npx @antidrawhq/vite-browser copy` creates.
   * @default '/vite-browser/', or the directory of this module if it is not bundled
   */
  assetsUrl?: string | URL
  /**
   * Install the dependencies of `package.json` before starting.
   * @default true
   */
  install?: boolean
  /** @default 'https://registry.npmjs.org' */
  registry?: string
  /** Vite config that wins over `vite.config.*`. Must be structured-cloneable, so no plugins. */
  config?: Record<string, unknown>
  mode?: string
  /** Environment variables for the config and plugins. */
  env?: Record<string, string>
  onLog?: (log: LogMessage) => void
  onInstallProgress?: (progress: InstallProgress) => void
}

export interface BuildOptions {
  /** Public path of the output. Defaults to the one in the Vite config, or `/`. */
  base?: string
  mode?: string
}

export interface FileStat {
  isDirectory: boolean
  size: number
  mtimeMs: number
}

export interface BrowserServer {
  /** Address of the running app, to be used as the `src` of an iframe on this page. */
  readonly url: string
  readonly fs: {
    readFile(path: string): Promise<Uint8Array>
    readFile(path: string, encoding: 'utf8'): Promise<string>
    /** Creates missing directories and triggers HMR. */
    writeFile(path: string, content: FileContent): Promise<void>
    /** Removes a file or a directory with everything in it. */
    rm(path: string): Promise<void>
    rename(from: string, to: string): Promise<void>
    exists(path: string): Promise<boolean>
    /** Fails with the code `ENOENT` when there is nothing at the path. */
    stat(path: string): Promise<FileStat>
    /** Creates missing parents as well. */
    mkdir(path: string): Promise<void>
    readdir(path: string): Promise<{ name: string; isDirectory: boolean }[]>
  }
  /**
   * Adds packages (`react`, `vue@^3.5`) to `package.json` and installs. Without
   * arguments, installs what `package.json` lists.
   * @returns the number of packages that were downloaded or updated
   */
  install(packages?: string[], options?: { dev?: boolean }): Promise<number>
  /** Production build of the current files, returns the content of the output directory. */
  build(options?: BuildOptions): Promise<Record<string, Uint8Array>>
  restart(): Promise<void>
  close(): Promise<void>
}

type Listener = (event: string, data: any) => void

class WorkerConnection {
  private worker: Worker
  private nextId = 1
  private pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >()
  private failure: Error | undefined

  constructor(assetsUrl: URL, onEvent: Listener) {
    this.worker = new Worker(new URL('worker.js', assetsUrl), {
      type: 'module',
      name: 'vite-browser',
    })
    this.worker.addEventListener('error', (event) => {
      // errors after boot come from user code and do not stop the worker
      if (!this.booted)
        this.fail(
          new Error(
            `The vite-browser worker failed to start: ${event.message || 'could not load worker.js'}`,
          ),
        )
    })
    this.worker.addEventListener('message', ({ data }) => {
      if (data.event === 'boot') {
        this.booted = true
        for (const message of this.queue.splice(0))
          this.worker.postMessage(message)
      } else if (data.event) onEvent(data.event, data.data)
      else {
        const call = this.pending.get(data.id)
        this.pending.delete(data.id)
        if (data.error)
          call?.reject(Object.assign(new Error(data.error.message), data.error))
        else call?.resolve(data.result)
      }
    })
  }
  private booted = false
  /** Messages are lost while the worker still evaluates its top-level awaits. */
  private queue: unknown[] = []

  private fail(error: Error) {
    this.failure = error
    for (const { reject } of this.pending.values()) reject(error)
    this.pending.clear()
  }
  call<T>(method: string, ...args: unknown[]): Promise<T> {
    if (this.failure) return Promise.reject(this.failure)
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      const message = { id, method, args }
      if (this.booted) this.worker.postMessage(message)
      else this.queue.push(message)
    })
  }
  terminate() {
    this.fail(new Error('The server was closed'))
    this.worker.terminate()
  }
}

/** Development servers like to answer with `index.html` instead of 404. */
async function checkAssets(assetsUrl: URL): Promise<void> {
  const response = await fetch(new URL('sw.js', assetsUrl), {
    method: 'HEAD',
  }).catch(() => undefined)
  if (
    response?.ok &&
    (response.headers.get('content-type') ?? '').includes('javascript')
  )
    return
  throw new Error(
    `The vite-browser files were not found at ${assetsUrl}. Copy them with "npx @antidrawhq/vite-browser copy public/vite-browser", ` +
      'or set `assetsUrl` to where they are',
  )
}

async function registerServiceWorker(assetsUrl: URL): Promise<void> {
  const registration = await navigator.serviceWorker.register(
    new URL('sw.js', assetsUrl),
  )
  const worker =
    registration.installing ?? registration.waiting ?? registration.active
  if (!worker || worker.state === 'activated') return
  await new Promise<void>((resolve, reject) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve()
      else if (worker.state === 'redundant' && !registration.active)
        reject(new Error('The service worker could not be installed'))
      else if (worker.state === 'redundant') resolve()
    })
  })
}

/** Starts a Vite dev server inside this page. */
export async function createBrowserServer(
  options: BrowserServerOptions,
): Promise<BrowserServer> {
  if (!globalThis.isSecureContext || !navigator.serviceWorker) {
    throw new Error(
      'vite-browser needs service workers: use HTTPS or localhost, and no private window in Firefox',
    )
  }
  if (!globalThis.crossOriginIsolated) {
    throw new Error(
      'vite-browser needs a cross-origin isolated page. Serve it with the headers ' +
        '"Cross-Origin-Opener-Policy: same-origin" and "Cross-Origin-Embedder-Policy: require-corp"',
    )
  }
  const { files, onLog, onInstallProgress } = options
  // bundlers rename this file, and do not copy the ones next to it
  const ownDir = /^(.*\/)index\.js$/.exec(import.meta.url)?.[1]
  let assets = String(options.assetsUrl ?? ownDir ?? '/vite-browser/')
  if (!assets.endsWith('/')) assets += '/'
  const assetsUrl = new URL(assets, location.href)
  if (assetsUrl.origin !== location.origin)
    throw new Error('`assetsUrl` must have the same origin as the page')

  await checkAssets(assetsUrl)

  const onEvent: Listener = (event, data) => {
    if (event === 'log') onLog?.(data)
    else if (event === 'install') onInstallProgress?.(data)
  }
  const url = new URL(`preview/${crypto.randomUUID().slice(0, 8)}/`, assetsUrl)
  const shared = {
    root: '/app',
    registry: options.registry,
    config: options.config,
    env: options.env,
  }

  const server = new WorkerConnection(assetsUrl, onEvent)
  try {
    await Promise.all([
      registerServiceWorker(assetsUrl),
      server.call('init', {
        ...shared,
        files,
        base: url.pathname,
        mode: options.mode,
        install: options.install !== false,
      }),
    ])
    await server.call('start')
  } catch (error) {
    server.terminate()
    throw error
  }

  return {
    url: url.href,
    fs: {
      readFile: (path: string, encoding?: string) =>
        server.call<any>('readFile', path, encoding),
      writeFile: (path, content) => server.call('writeFile', path, content),
      rm: (path) => server.call('rm', path),
      rename: (from, to) => server.call('rename', from, to),
      exists: (path) => server.call('exists', path),
      stat: (path) => server.call('stat', path),
      mkdir: (path) => server.call('mkdir', path),
      readdir: (path) => server.call('readdir', path),
    },
    install: (packages, { dev = false } = {}) =>
      server.call('install', packages, dev),
    async build({ base, mode } = {}) {
      // In its own worker: the dev server sets NODE_ENV for its whole process,
      // which would put development code into the build.
      const files = await server.call<Files>('snapshot')
      const builder = new WorkerConnection(assetsUrl, onEvent)
      try {
        await builder.call('init', {
          ...shared,
          files,
          base,
          mode,
          install: false,
        })
        return await builder.call('build')
      } finally {
        builder.terminate()
      }
    },
    restart: () => server.call('restart'),
    async close() {
      await server.call('close')
      server.terminate()
    },
  }
}
