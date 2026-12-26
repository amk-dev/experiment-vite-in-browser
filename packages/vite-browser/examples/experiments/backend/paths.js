// The workspace is the only thing on this "disk", at the root of vite-browser.
export const ROOT = '/app'
export const antidrawRoot = '/antidraw'
export const getAntidrawRoot = () => antidrawRoot
export const getWorkspacesPath = () => antidrawRoot
export const getWorkspacePath = () => antidrawRoot
export const getWorkspaceClaudePath = () => `${antidrawRoot}/.claude`
export const getWorkspaceSourcePath = () => ROOT
export const getWorkspaceLogsPath = () => `${antidrawRoot}/logs`
export const getWorkspaceDevServerLogPath = () =>
  `${antidrawRoot}/logs/dev-server.log`
export const getWorkspaceThumbnailPath = () => `${antidrawRoot}/thumbnail.jpg`
export const getDbPath = () => `${antidrawRoot}/antidraw.db`

export const isPreviewUrl = (url) => {
  const { origin, pathname } = new URL(url, location.href)
  return origin === location.origin && pathname.endsWith('/preview')
}
