import path from 'path-browserify'

path.matchesGlob ??= () => {
  throw new Error('path.matchesGlob is not supported')
}
path.toNamespacedPath ??= (p) => p
path.posix = path
path.win32 = path

export default path
export const posix = path
export const win32 = path
export const {
  resolve,
  join,
  dirname,
  basename,
  extname,
  relative,
  isAbsolute,
  normalize,
  sep,
  delimiter,
  parse,
  format,
  toNamespacedPath,
} = path
