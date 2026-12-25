/* oxlint-disable unicorn/prefer-node-protocol */
// Replaces `packages/vite/src/node/server/ws.ts`: same interface, but clients
// connect through a BroadcastChannel instead of a web socket.
import EventEmitter from 'events'
import { normalizeHotChannel } from '#vite/server/hmr'
import { hmrChannel } from '../shared.ts'

export const HMR_HEADER = 'vite-hmr'
export const isWebSocketServer = Symbol('isWebSocketServer')

const socketEvents = ['connection', 'error', 'headers', 'listening', 'message']

export function createWebSocketServer(_server, config) {
  const enabled = config.server.ws !== false
  const events = new EventEmitter()
  const listeners = new Map()
  /** @type {Map<string, { socket: any, send: Function }>} */
  const clients = new Map()
  let channel
  let buffered = null

  const post = (client, type, data) =>
    channel?.postMessage({ from: 'server', client, type, data })
  const emitCustom = (event, data, client) => {
    for (const listener of listeners.get(event) ?? []) listener(data, client)
  }

  function disconnect(id) {
    const client = clients.get(id)
    if (!client) return
    clients.delete(id)
    client.socket.readyState = 3
    client.socket.emit('close')
    emitCustom('vite:client:disconnect', undefined, client)
  }

  function onMessage({ data: message }) {
    if (message.from !== 'client') return
    const { client: id, type } = message
    if (type === 'open') {
      post(id, 'opened')
      if (message.ping) return post(id, 'close')
      const socket = Object.assign(new EventEmitter(), {
        readyState: 1,
        send: (data) => post(id, 'message', data),
        close() {
          post(id, 'close')
          disconnect(id)
        },
      })
      socket.terminate = socket.close
      const client = {
        socket,
        send(...args) {
          const payload =
            typeof args[0] === 'string'
              ? { type: 'custom', event: args[0], data: args[1] }
              : args[0]
          socket.send(JSON.stringify(payload))
        },
      }
      clients.set(id, client)
      events.emit('connection', socket, { url: '/', headers: {} })
      emitCustom('vite:client:connect', undefined, client)
      client.send({ type: 'connected' })
      if (buffered) client.send(buffered)
      buffered = null
    } else if (type === 'close') disconnect(id)
    else if (type === 'message') {
      const client = clients.get(id)
      if (!client) return
      client.socket.emit('message', message.data)
      let payload
      try {
        payload = JSON.parse(message.data)
      } catch {}
      if (payload?.type === 'custom' && payload.event)
        emitCustom(payload.event, payload.data, client)
    }
  }

  const hot = normalizeHotChannel(
    {
      send(payload) {
        if (
          (payload.type === 'error' || payload.type === 'full-reload') &&
          !clients.size
        ) {
          buffered = payload
          return
        }
        for (const client of clients.values()) client.send(payload)
      },
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set())
        listeners.get(event).add(fn)
      },
      off: (event, fn) => listeners.get(event)?.delete(fn),
      // During a restart the new server is created while the old one still owns
      // the channel, so only start answering once Vite says so.
      listen() {
        if (!enabled || channel) return
        channel = new BroadcastChannel(hmrChannel(config.base))
        channel.onmessage = onMessage
      },
      close() {
        for (const { socket } of clients.values()) socket.close()
        channel?.close()
        channel = undefined
      },
    },
    config.server.hmr !== false,
    false,
  )

  return {
    ...hot,
    on: (event, fn) =>
      (socketEvents.includes(event) ? events : hot).on(event, fn),
    off: (event, fn) =>
      (socketEvents.includes(event) ? events : hot).off(event, fn),
    close: async () => hot.close(),
    [isWebSocketServer]: true,
    get clients() {
      return new Set(clients.values())
    },
  }
}
