// Serves the page, and carries MCP requests to the browser tab they are for.
// It keeps nothing: the tab has the files and runs the tools.
import { DurableObject } from 'cloudflare:workers'

const BODY_LIMIT = 512 * 1024
const PENDING_LIMIT = 16
const TIMEOUT = 90_000

const refuse = (status, message, headers = {}) =>
  Response.json(
    { jsonrpc: '2.0', error: { code: -32000, message }, id: null },
    { status, headers },
  )

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    // the secret is all that is needed to use a tab, so it is long and random
    const route = /^\/(mcp|connect)\/([0-9a-f]{48})$/.exec(url.pathname)
    if (route) {
      const [, kind, secret] = route
      const origin = request.headers.get('origin')
      if (kind === 'connect') {
        if (request.headers.get('upgrade') !== 'websocket')
          return refuse(426, 'Expected a WebSocket')
        if (origin !== url.origin) return refuse(403, 'Not from this page')
      } else {
        // agents send no origin, web pages always do
        if (origin)
          return refuse(403, "Requests from web pages aren't accepted")
        if (request.method !== 'POST')
          return refuse(405, 'Method not allowed', { allow: 'POST' })
      }
      return env.TABS.get(env.TABS.idFromName(secret)).fetch(request)
    }
    if (/^\/(?:mcp|connect)(?:\/|$)/.test(url.pathname))
      return refuse(404, 'No such tab')

    const asset = await env.ASSETS.fetch(request)
    const response = new Response(asset.body, asset)
    // Vite needs threads, which need both of these
    response.headers.set('cross-origin-opener-policy', 'same-origin')
    response.headers.set('cross-origin-embedder-policy', 'require-corp')
    response.headers.set('cross-origin-resource-policy', 'same-origin')
    // the address of the tab is a secret, and nobody may frame the canvas
    response.headers.set('referrer-policy', 'same-origin')
    response.headers.set('content-security-policy', "frame-ancestors 'self'")
    return response
  },
}

/** One browser tab. */
export class Tab extends DurableObject {
  pending = new Map()

  async fetch(request) {
    if (request.headers.get('upgrade') === 'websocket') {
      // the newest page with this address has it
      for (const old of this.ctx.getWebSockets()) old.close(4000, 'Replaced')
      const { 0: client, 1: server } = new WebSocketPair()
      this.ctx.acceptWebSocket(server)
      return new Response(null, { status: 101, webSocket: client })
    }

    const socket = this.ctx
      .getWebSockets()
      .findLast((s) => s.readyState === WebSocket.OPEN)
    if (!socket)
      return refuse(
        503,
        "The browser tab isn't connected. Ask the user to open the Antidraw page again.",
      )
    if (this.pending.size >= PENDING_LIMIT)
      return refuse(429, 'Too many requests at once')
    const text = await request.text()
    if (text.length > BODY_LIMIT) return refuse(413, 'The request is too large')
    let body
    try {
      body = JSON.parse(text)
    } catch {
      return refuse(400, 'Not JSON')
    }

    const id = crypto.randomUUID()
    const reply = await new Promise((resolve) => {
      const timer = setTimeout(
        () => resolve({ error: 'The browser tab did not answer in time' }),
        TIMEOUT,
      )
      this.pending.set(id, { socket, resolve, timer })
      socket.send(JSON.stringify({ id, body }))
    })
    clearTimeout(this.pending.get(id)?.timer)
    this.pending.delete(id)
    if (reply.error) return refuse(502, reply.error)
    // notifications have no answer
    return reply.body === null
      ? new Response(null, { status: 202 })
      : Response.json(reply.body)
  }

  webSocketMessage(_socket, data) {
    const reply = JSON.parse(data)
    this.pending.get(reply.id)?.resolve(reply)
  }

  webSocketClose(socket) {
    for (const waiting of this.pending.values())
      if (waiting.socket === socket)
        waiting.resolve({ error: 'The browser tab was closed' })
  }
}
