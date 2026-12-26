// Runs the app in one vite-browser, and the open workspace in another.
import { createBrowserServer } from '/vite-browser/index.js'

const status = document.querySelector('#status')
const assetsUrl = '/vite-browser/'
const progress = ({ phase, done, total }) =>
  phase === 'resolve'
    ? `Resolving packages (${done})`
    : `Installing packages (${done} of ${total})`
const onLog =
  (name) =>
  ({ level, message }) =>
    console[level](`[${name}]`, message)

async function getJson(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

let latest = 0
let running

/** What the app calls, through `window.parent`. */
window.antidraw = {
  // requests of the app itself would end up at its own dev server
  fetch: (url, init) => fetch(String(url).replace('antidraw://app', ''), init),

  async openWorkspace(id, onStatus) {
    const own = ++latest
    await window.antidraw.closeWorkspace(own)
    onStatus('Reading files')
    const { files, components, layouts } = await getJson(
      `/api/workspaces/${id}/source`,
    )
    if (own !== latest) return
    onStatus('Starting Vite')
    const server = await createBrowserServer({
      files,
      assetsUrl,
      env: { ANTIDRAW_FILES: `/api/workspaces/${id}/files/` },
      onLog: onLog('workspace'),
      onInstallProgress: (event) => onStatus(progress(event)),
    })
    // closed, or another one opened, in the meantime
    if (own !== latest) return void server.close()
    running = server
    return { url: server.url, components, layouts }
  },

  async closeWorkspace(own = ++latest) {
    const server = running
    running = undefined
    await server?.close()
    return own
  },
}

try {
  const files = Object.fromEntries(
    Object.entries(await getJson('/api/app')).map(([path, content]) => [
      path,
      typeof content === 'string'
        ? content
        : Uint8Array.from(atob(content.base64), (c) => c.charCodeAt(0)),
    ]),
  )
  const app = await createBrowserServer({
    files,
    assetsUrl,
    onLog: onLog('app'),
    onInstallProgress: (event) => (status.textContent = progress(event)),
  })
  const frame = document.createElement('iframe')
  frame.title = 'Antidraw'
  frame.src = app.url
  document.body.append(frame)
} catch (error) {
  console.error(error)
  status.textContent = `Could not start\n${error.message}`
}
