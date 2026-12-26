import { setMirror } from '@/main/mcp/canvas-mirror'
import { setup } from '../backend/api.js'
import { toWindow } from '../backend/mcp.js'
import { loadFiles } from '../backend/project-files.js'
import { relay } from '../backend/relay.js'
import { clear } from '../backend/storage.js'
import { progress, startServer } from '../backend/tab.js'
import './app.css'
import { expandFrame, mountExpandedFrame } from './ExpandedFrame.jsx'
import './files/keys.js'
import './frames.js'
import { hideLoader, showError, showStep } from './loader.js'

const listen = (channel) => (callback) => {
  toWindow.on(channel, callback)
  return () => toWindow.off(channel, callback)
}

/** What Electron's preload script gives to the window. */
window.electronAPI = {
  appKey: '',
  track() {},
  openPreviewWindow: async (url) => expandFrame(url),
  showComments: async () => {},
  onCommentsShown: () => () => {},
  // the pixels of a page cannot be read from inside of it
  captureThumbnail: async () => {},
  mirrorCanvas: setMirror,
  onOpenWorkspace: listen('mcp:open-workspace'),
  onFocusComponent: listen('mcp:focus-component'),
  getUpdateStatus: async () => ({ pendingVersion: null }),
  installUpdate: async () => {},
  onUpdateDownloaded: () => () => {},
}

/** Or the dashboard, for somebody who had closed the canvas. */
async function canvasShown() {
  const root = document.querySelector('#root')
  for (const end = Date.now() + 5000; Date.now() < end;) {
    if (root.querySelector('.react-flow')) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

export async function run() {
  await setup()
  const showProgress = (state) => {
    if (state?.phase === 'resolve') showStep('packages')
    else if (state?.phase === 'download')
      showStep(
        state.done < state.total ? 'packages' : 'canvas',
        state.done < state.total ? `${state.done} of ${state.total}` : '',
      )
  }
  progress.on('change', showProgress)
  relay.connect()
  // the interface shows nothing until the server answers, so both can load
  const [started] = await Promise.allSettled([
    startServer(),
    import('@/renderer/main'),
  ]).then((results) => {
    progress.off('change', showProgress)
    return results
  })
  if (started.status === 'rejected') {
    console.error(started.reason)
    showError(started.reason.message, async () => {
      if (!confirm('Delete your changes and start over?')) return
      await clear()
      location.reload()
    })
    return
  }
  loadFiles()
  showStep('canvas')
  await canvasShown()
  mountExpandedFrame()
  hideLoader()
}
