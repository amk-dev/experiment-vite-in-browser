/* oxlint-disable no-unused-vars -- used by the code that this is prepended to */
// Prepended to Vite's client module, where it shadows `WebSocket`. The app's own
// sockets are not affected. `__HMR_CHANNEL__` is derived from the module's URL.

// Vite waits for a restarted server in a shared worker, where this would not apply
const SharedWorker = undefined

class WebSocket extends EventTarget {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = 0
  constructor(url, protocol) {
    super()
    this.url = String(url)
    this.protocol = protocol
    this.id = Math.random().toString(36).slice(2)
    const base = new URL('..', import.meta.url).pathname
    this.channel = new BroadcastChannel(`vite-in-browser:hmr:${base}`)
    this.channel.onmessage = ({ data }) => {
      if (data.from !== 'server' || data.client !== this.id) return
      if (data.type === 'opened' && !this.readyState) {
        clearTimeout(this.timer)
        this.readyState = 1
        this.dispatchEvent(new Event('open'))
      } else if (data.type === 'message') {
        this.dispatchEvent(new MessageEvent('message', { data: data.data }))
      } else if (data.type === 'close') this.finish()
    }
    this.timer = setTimeout(
      () => {
        this.dispatchEvent(new Event('error'))
        this.finish()
      },
      protocol === 'vite-ping' ? 300 : 5000,
    )
    this.onHide = () => this.close()
    addEventListener('pagehide', this.onHide)
    this.post('open', { ping: protocol === 'vite-ping' })
  }
  post(type, extra) {
    this.channel.postMessage({
      from: 'client',
      client: this.id,
      type,
      ...extra,
    })
  }
  send(data) {
    this.post('message', { data })
  }
  close() {
    if (this.readyState < 2) this.post('close')
    this.finish()
  }
  finish() {
    if (this.readyState === 3) return
    this.readyState = 3
    clearTimeout(this.timer)
    removeEventListener('pagehide', this.onHide)
    this.channel.close()
    this.dispatchEvent(
      Object.assign(new Event('close'), { wasClean: true, code: 1000 }),
    )
  }
}
