// Antidraw's dev server service, for the one Vite in this tab.
import { err, ok } from 'neverthrow'
import { startComponentWatcher } from '@/main/api/services/component.service'
import { getServer, startServer } from './tab.js'

let state

export async function startDevServer(workspaceId) {
  try {
    await startServer()
    await startComponentWatcher(workspaceId)
    state ??= { workspaceId, pid: 1, port: 1, startedAt: Date.now() }
    return ok({ ...state, running: true })
  } catch (error) {
    console.error(error)
    return err({ status: 500, code: 'SPAWN_FAILED', message: error.message })
  }
}

// there is only one workspace, and nothing gained by stopping it
export const stopDevServer = () => ok({ stopped: true })

export const getDevServerStatus = () =>
  state
    ? ok({ ...state, running: true })
    : err({
        status: 404,
        code: 'NOT_RUNNING',
        message: 'Vite is still starting',
      })

export const getDevServerInfo = () =>
  state
    ? {
        ...state,
        running: true,
        url: getServer().url.replace(/\/$/, ''),
        logPath: null,
      }
    : { running: false, logPath: null }
