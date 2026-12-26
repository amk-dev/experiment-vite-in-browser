// chokidar for files that only change through `tab.js`.
import EventEmitter from 'events'
import { files } from './tab.js'

export default {
  watch(dir, { ignored = () => false } = {}) {
    const watcher = new EventEmitter()
    const listeners = ['add', 'change', 'unlink'].map((event) => {
      const listener = (path) => {
        if (path.startsWith(`${dir}/`) && !ignored(path))
          watcher.emit(event, path)
      }
      files.on(event, listener)
      return [event, listener]
    })
    watcher.close = async () => {
      for (const [event, listener] of listeners) files.off(event, listener)
    }
    return watcher
  },
}
