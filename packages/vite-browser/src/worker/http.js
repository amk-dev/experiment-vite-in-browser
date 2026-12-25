/* oxlint-disable no-empty-function, unicorn/prefer-node-protocol */
// Runs a request through Vite's connect middlewares without a network.
import EventEmitter from 'events'

const encoder = new TextEncoder()
const STATUS_WITHOUT_BODY = [101, 204, 205, 304]

class Request extends EventEmitter {
  httpVersion = '1.1'
  complete = true
  constructor({ url, method, headers, body }) {
    super()
    this.url = url
    this.method = method
    this.headers = headers
    this.rawHeaders = Object.entries(headers).flat()
    this.socket = this.connection = Object.assign(new EventEmitter(), {
      remoteAddress: '127.0.0.1',
      encrypted: false,
      destroy() {},
    })
    this.body_ = body && new Uint8Array(body)
  }
  on(event, listener) {
    super.on(event, listener)
    if (
      (event === 'data' || event === 'end' || event === 'readable') &&
      !this.started
    ) {
      this.started = true
      setTimeout(() => {
        if (this.body_?.length) this.emit('data', Buffer.from(this.body_))
        this.emit('end')
      })
    }
    return this
  }
  async *[Symbol.asyncIterator]() {
    if (this.body_?.length) yield Buffer.from(this.body_)
  }
  setEncoding() {}
  resume() {
    return this
  }
  pause() {
    return this
  }
  unpipe() {
    return this
  }
  destroy() {}
}

class Response extends EventEmitter {
  statusCode = 200
  statusMessage = ''
  headersSent = false
  writable = true
  writableEnded = false
  finished = false
  headers = {}
  chunks = []
  constructor(req, done) {
    super()
    this.req = req
    this.socket = this.connection = req.socket
    this.done = done
  }
  setHeader(name, value) {
    this.headers[name.toLowerCase()] = Array.isArray(value)
      ? value.join(', ')
      : String(value)
    return this
  }
  appendHeader(name, value) {
    const previous = this.getHeader(name)
    return this.setHeader(name, previous ? `${previous}, ${value}` : value)
  }
  getHeader(name) {
    return this.headers[name.toLowerCase()]
  }
  hasHeader(name) {
    return name.toLowerCase() in this.headers
  }
  removeHeader(name) {
    delete this.headers[name.toLowerCase()]
  }
  getHeaders() {
    return { ...this.headers }
  }
  getHeaderNames() {
    return Object.keys(this.headers)
  }
  flushHeaders() {}
  writeHead(status, message, headers) {
    this.statusCode = status
    if (typeof message === 'object') headers = message
    for (const [name, value] of Object.entries(headers ?? {}))
      this.setHeader(name, value)
    return this
  }
  write(chunk, encoding, callback) {
    if (this.writableEnded) return false
    this.headersSent = true
    this.chunks.push(typeof chunk === 'string' ? encoder.encode(chunk) : chunk)
    if (typeof encoding === 'function') callback = encoding
    if (callback) queueMicrotask(callback)
    return true
  }
  end(chunk) {
    if (this.writableEnded) return this
    if (chunk && typeof chunk !== 'function') this.write(chunk)
    this.headersSent = this.writableEnded = this.finished = true
    const size = this.chunks.reduce((sum, c) => sum + c.length, 0)
    const body = new Uint8Array(
      STATUS_WITHOUT_BODY.includes(this.statusCode) ||
        this.req.method === 'HEAD'
        ? 0
        : size,
    )
    if (body.length) {
      let offset = 0
      for (const c of this.chunks) {
        body.set(c, offset)
        offset += c.length
      }
    }
    this.done({ status: this.statusCode, headers: this.headers, body })
    this.emit('finish')
    this.emit('close')
    return this
  }
  destroy() {
    this.end()
  }
}

/**
 * The base is removed up front, so that the middlewares of plugins see `/api` and
 * not `/preview/<id>/api`. Vite does the same, but only for its own middlewares.
 */
export function handleRequest(middlewares, request, base) {
  return new Promise((resolve) => {
    const req = new Request(request)
    req.originalUrl = req.url
    if (req.url.startsWith(base)) req.url = req.url.slice(base.length - 1)
    const res = new Response(req, resolve)
    req.res = res
    middlewares(req, res, (error) => {
      res.statusCode = error ? 500 : 404
      res.setHeader('content-type', 'text/plain')
      res.end(
        error ? String(error.stack ?? error) : `Not found: ${request.url}`,
      )
    })
  })
}
