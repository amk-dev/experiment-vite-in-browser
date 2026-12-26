// The part of `node:fs/promises` that Antidraw's services use.
import {
  remove,
  rename as move,
  startServer,
  writeFile as write,
} from './tab.js'

const withCode = (code, path) =>
  Object.assign(new Error(`${code}: ${path}`), { code, path })

export async function readFile(path, options) {
  const { fs } = await startServer()
  const encoding = typeof options === 'string' ? options : options?.encoding
  return fs.readFile(path, encoding ? 'utf8' : undefined)
}
export async function writeFile(path, content, options) {
  const { fs } = await startServer()
  if (options?.flag === 'wx' && (await fs.exists(path)))
    throw withCode('EEXIST', path)
  await write(path, content)
}
export const readdir = async (path) =>
  (await (await startServer()).fs.readdir(path)).map(({ name }) => name)
export const mkdir = async (path) => (await startServer()).fs.mkdir(path)
export const stat = async (path) => (await startServer()).fs.stat(path)
export const access = stat
export async function rm(path) {
  await startServer()
  await remove(path)
}
export const unlink = rm
export async function rename(from, to) {
  await startServer()
  await move(from, to)
}

export default {
  readFile,
  writeFile,
  readdir,
  mkdir,
  stat,
  access,
  rm,
  unlink,
  rename,
}
