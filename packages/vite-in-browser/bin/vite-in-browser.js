#!/usr/bin/env node
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string', default: '5180' } },
})
const [command = 'demo', target] = positionals

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
}

if (command === 'copy') {
  if (!target) {
    console.error('Usage: vite-in-browser copy <directory>')
    process.exit(1)
  }
  // oxlint-disable-next-line n/no-unsupported-features/node-builtins -- works in all supported versions
  fs.cpSync(dist, target, {
    recursive: true,
    filter: (file) => file !== path.join(dist, 'demo'),
  })
  console.log(`Copied the vite-in-browser files to ${target}`)
} else if (command === 'demo') {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    if (pathname === '/') {
      res.writeHead(302, { location: '/demo/' })
      return res.end()
    }
    const file = path.join(
      dist,
      decodeURIComponent(pathname),
      pathname.endsWith('/') ? 'index.html' : '',
    )
    // both headers are required for SharedArrayBuffer
    const headers = {
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cache-control': 'no-cache',
    }
    if (
      !file.startsWith(dist + path.sep) ||
      !fs.statSync(file, { throwIfNoEntry: false })?.isFile()
    ) {
      res.writeHead(404, headers)
      return res.end('Not found')
    }
    res.writeHead(200, {
      ...headers,
      'content-type': types[path.extname(file)] ?? 'application/octet-stream',
    })
    fs.createReadStream(file).pipe(res)
  })
  server.on('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${values.port} is in use, choose another one with --port`
        : error,
    )
    process.exit(1)
  })
  server.listen(Number(values.port), 'localhost', () => {
    console.log(
      `vite-in-browser demo: http://localhost:${server.address().port}/`,
    )
  })
} else {
  console.error(
    `Unknown command "${command}". Available: demo, copy <directory>`,
  )
  process.exit(1)
}
