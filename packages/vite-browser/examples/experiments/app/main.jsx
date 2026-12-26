import { showError } from './loader.js'

async function start() {
  if (!globalThis.crossOriginIsolated || !navigator.serviceWorker)
    throw new Error('This browser cannot run Vite. Try Chrome on a computer.')
  // two pages would overwrite each other's files
  const isFirst = await new Promise((resolve) => {
    navigator.locks.request(
      'antidraw-experiments',
      { ifAvailable: true },
      (lock) => {
        resolve(!!lock)
        return lock && new Promise(() => {})
      },
    )
  })
  if (!isFirst)
    throw new Error(
      'The canvas is already open in another tab of this browser.',
    )

  const { run } = await import('./app.jsx')
  await run()
}

start().catch((error) => {
  console.error(error)
  showError(error.message)
})
