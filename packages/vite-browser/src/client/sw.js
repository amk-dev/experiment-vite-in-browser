// Forwards the requests of preview pages to the dev server in the page's worker.
// Keeps no state, because browsers stop idle service workers at any time.
import { httpChannel } from '../shared.ts'

const previewRoot = new URL('./preview/', self.registration.scope).pathname
// Safari does not know `credentialless` and would refuse to load the frame
const isSafari =
  /safari/i.test(navigator.userAgent) &&
  !/chrom|android|firefox/i.test(navigator.userAgent)
const embedderPolicy = isSafari ? 'require-corp' : 'credentialless'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim()),
)

/** `/…/preview/<id>/` for URLs of a preview */
function getBase(url) {
  const { origin, pathname } = new URL(url)
  if (origin !== location.origin || !pathname.startsWith(previewRoot)) return
  const id = pathname.slice(previewRoot.length).split('/')[0]
  return id && `${previewRoot}${id}/`
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (url.origin !== location.origin) return
  const base = getBase(request.url)
  if (base) event.respondWith(forward(event, base, url.pathname + url.search))
  else if (event.clientId) {
    // a preview page asked for `/logo.png` instead of `<base>/logo.png`
    event.respondWith(
      self.clients.get(event.clientId).then((client) => {
        const clientBase = client && getBase(client.url)
        return clientBase
          ? forward(
              event,
              clientBase,
              clientBase + url.pathname.slice(1) + url.search,
            )
          : fetch(request)
      }),
    )
  }
})

async function forward({ request }, base, url) {
  const id = crypto.randomUUID()
  const headers = Object.fromEntries(request.headers)
  headers.host = location.host
  headers['sec-fetch-dest'] = request.destination || 'empty'
  headers['sec-fetch-mode'] = request.mode
  headers['sec-fetch-site'] = 'same-origin'
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  const body = hasBody ? await request.arrayBuffer() : null

  const channel = new BroadcastChannel(httpChannel(base))
  const response = await new Promise((resolve) => {
    // the dev server acknowledges at once, then takes as long as it needs
    const timer = setTimeout(() => resolve(null), 10000)
    channel.onmessage = ({ data }) => {
      if (data.id !== id) return
      if (data.type === 'ack') clearTimeout(timer)
      else if (data.type === 'response') resolve(data)
    }
    channel.postMessage({
      type: 'request',
      id,
      url,
      method: request.method,
      headers,
      body,
    })
  })
  channel.close()

  const extraHeaders = {
    'cross-origin-embedder-policy': embedderPolicy,
    'cross-origin-resource-policy': 'same-origin',
  }
  if (!response) {
    return new Response(
      'This preview is no longer running. Reload the page that created it.',
      {
        status: 503,
        headers: { 'content-type': 'text/plain', ...extraHeaders },
      },
    )
  }
  // A redirect to `/file` stays in the preview, like every other request for
  // such a path. With a full address it leads to the site around the preview,
  // where the browser cannot go by itself: it would ask this service worker.
  const { location: target } = response.headers
  if (
    response.status >= 300 &&
    response.status < 400 &&
    request.mode !== 'navigate' &&
    target?.startsWith(`${location.origin}/`) &&
    !getBase(target)
  ) {
    return fetch(target, {
      method: request.method,
      // with the range that videos ask for
      headers: request.headers,
      body,
      signal: request.signal,
    })
  }
  delete response.headers['content-length']
  return new Response(response.body.length ? response.body : null, {
    status: response.status,
    headers: { ...response.headers, ...extraHeaders },
  })
}
