// The tab's end of the relay: a WebSocket that brings in MCP requests.
import EventEmitter from 'events'
import { answer } from './mcp.js'

const KEY = 'antidraw-experiments:tab'
const createSecret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

let secret = localStorage.getItem(KEY) ?? createSecret()
localStorage.setItem(KEY, secret)

class Relay extends EventEmitter {
  /** `off`, `connecting` or `on` */
  status = 'off'
  connect = connect
  disconnect = disconnect
  get url() {
    return `${location.origin}/mcp/${secret}`
  }
  /** Whoever has the old address can no longer reach this tab. */
  renew() {
    disconnect()
    secret = createSecret()
    localStorage.setItem(KEY, secret)
    connect()
  }
}
export const relay = new Relay()

let socket
let retry
let attempts = 0

function setStatus(status) {
  relay.status = status
  relay.emit('status', status)
}

function connect() {
  clearTimeout(retry)
  setStatus('connecting')
  const url = new URL(`/connect/${secret}`, location.href)
  url.protocol = url.protocol.replace('http', 'ws')
  const own = (socket = new WebSocket(url))
  own.onopen = () => {
    attempts = 0
    setStatus('on')
  }
  own.onmessage = async ({ data }) => {
    const { id, body } = JSON.parse(data)
    let reply
    try {
      reply = { id, body: await answer(body) }
    } catch (error) {
      reply = { id, error: error.message }
    }
    if (own.readyState === WebSocket.OPEN) own.send(JSON.stringify(reply))
  }
  own.onclose = () => {
    if (own !== socket) return
    setStatus('connecting')
    retry = setTimeout(connect, Math.min(30_000, 500 * 2 ** attempts++))
  }
}

function disconnect() {
  clearTimeout(retry)
  const old = socket
  socket = undefined
  old?.close()
  setStatus('off')
}
