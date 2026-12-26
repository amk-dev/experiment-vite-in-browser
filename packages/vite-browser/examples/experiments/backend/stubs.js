// What the tab does without: analytics, npm's command line, publishing, zlib.
const unavailable = (what) => () => {
  throw new Error(`${what} is not available in the browser`)
}

export const track = () => {}

export const npmCreate = unavailable('Creating workspaces')
export const npmInstall = unavailable('npm')
export const spawnNpm = unavailable('npm')

const noPublishing = {
  status: 404,
  code: 'NOT_AVAILABLE',
  message: 'Publishing is not available in the browser',
}
export const publishWorkspace = async () => ({
  isErr: () => true,
  isOk: () => false,
  error: noPublishing,
})

export const gunzipSync = unavailable('gunzip')
export const gzipSync = unavailable('gzip')
export const constants = {}
