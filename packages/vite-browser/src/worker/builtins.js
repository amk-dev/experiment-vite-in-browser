// Everything that code from the virtual file system can `import` or `require`
// without installing it.
import * as assert from 'node:assert'
import * as asyncHooks from 'node:async_hooks'
import * as buffer from 'node:buffer'
import * as childProcess from 'node:child_process'
import * as constants from 'node:constants'
import * as crypto from 'node:crypto'
import * as diagnostics from 'node:diagnostics_channel'
import * as dns from 'node:dns'
import * as events from 'node:events'
import * as fs from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import * as http from 'node:http'
import * as http2 from 'node:http2'
import * as https from 'node:https'
import * as module from 'node:module'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import * as perfHooks from 'node:perf_hooks'
import * as process from 'node:process'
import * as punycode from 'node:punycode'
import * as querystring from 'node:querystring'
import * as readline from 'node:readline'
import * as stream from 'node:stream'
import * as streamPromises from 'node:stream/promises'
import * as stringDecoder from 'node:string_decoder'
import * as timers from 'node:timers'
import * as timersPromises from 'node:timers/promises'
import * as tls from 'node:tls'
import * as tty from 'node:tty'
import * as url from 'node:url'
import * as util from 'node:util'
import * as v8 from 'node:v8'
import * as vm from 'node:vm'
import * as workerThreads from 'node:worker_threads'
import * as zlib from 'node:zlib'

/** `require()` returns the default export, completed with the named ones. */
function toCommonJS(ns) {
  const main = ns.default
  if (main === undefined) return { ...ns }
  for (const key of Object.keys(ns)) {
    if (key !== 'default' && main[key] === undefined && ns[key] !== undefined) {
      try {
        main[key] = ns[key]
      } catch {}
    }
  }
  return main
}

export const builtins = Object.fromEntries(
  Object.entries({
    assert,
    'assert/strict': assert,
    async_hooks: asyncHooks,
    buffer,
    child_process: childProcess,
    constants,
    crypto,
    diagnostics_channel: diagnostics,
    dns,
    events,
    fs,
    'fs/promises': fsPromises,
    http,
    http2,
    https,
    module,
    net,
    os,
    path,
    'path/posix': path,
    perf_hooks: perfHooks,
    process,
    punycode,
    querystring,
    readline,
    stream,
    'stream/promises': streamPromises,
    string_decoder: stringDecoder,
    timers,
    'timers/promises': timersPromises,
    tls,
    tty,
    url,
    util,
    v8,
    vm,
    worker_threads: workerThreads,
    zlib,
  }).map(([name, ns]) => [name, toCommonJS(ns)]),
)

/** Packages that Vite runs on, or that need a WASM build. Loaded on demand. */
export const runtimeModules = {
  vite: () => import('#vite/index'),
  'vite/internal': () => import('#vite/internalIndex'),
  'vite/module-runner': () => import('vite/module-runner'),
  rolldown: () => import('rolldown'),
  'rolldown/experimental': () => import('rolldown/experimental'),
  'rolldown/filter': () => import('rolldown/filter'),
  'rolldown/parseAst': () => import('rolldown/parseAst'),
  'rolldown/plugins': () => import('rolldown/plugins'),
  'rolldown/utils': () => import('rolldown/utils'),
  lightningcss: () => import('lightningcss'),
  '@tailwindcss/oxide': () => import('@tailwindcss/oxide'),
}

/** Never downloaded by the installer; the versions are filled in at build time. */
export const providedPackages = __PROVIDED_PACKAGES__
