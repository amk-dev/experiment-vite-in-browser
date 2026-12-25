export interface TarEntry {
  /** Path inside the package, without the leading `package/` directory. */
  path: string
  content: Uint8Array
}

const decoder = new TextDecoder()
const readString = (bytes: Uint8Array) => {
  const end = bytes.indexOf(0)
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end))
}

function parsePax(bytes: Uint8Array): Record<string, string> {
  const result: Record<string, string> = {}
  let offset = 0
  while (offset < bytes.length) {
    const space = bytes.indexOf(32, offset)
    if (space < 0) break
    const length = Number.parseInt(
      decoder.decode(bytes.subarray(offset, space)),
      10,
    )
    if (!length) break
    const record = decoder.decode(
      bytes.subarray(space + 1, offset + length - 1),
    )
    const equals = record.indexOf('=')
    result[record.slice(0, equals)] = record.slice(equals + 1)
    offset += length
  }
  return result
}

/** Reads the regular files of an uncompressed npm tarball. */
export function* readTar(tar: Uint8Array): Generator<TarEntry> {
  let offset = 0
  let longPath: string | undefined
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    if (header[0] === 0) break
    const size = Number.parseInt(
      readString(header.subarray(124, 136)).trim() || '0',
      8,
    )
    const type = String.fromCharCode(header[156])
    const start = offset + 512
    if (start + size > tar.length) throw new Error('Truncated tarball')
    const content = tar.subarray(start, start + size)
    offset = start + Math.ceil(size / 512) * 512

    if (type === 'x') longPath = parsePax(content).path
    else if (type === 'L') longPath = readString(content)
    else if (type === '0' || type === '\0' || type === '7') {
      const isUstar = decoder.decode(header.subarray(257, 262)) === 'ustar'
      const prefix = isUstar ? readString(header.subarray(345, 500)) : ''
      const name = readString(header.subarray(0, 100))
      const full = longPath ?? (prefix ? `${prefix}/${name}` : name)
      longPath = undefined
      const path = full
        .replace(/^\.?\/+/, '')
        .split('/')
        .slice(1)
        .join('/')
      // never let a package write outside of its own directory
      if (path && !path.split('/').includes('..')) yield { path, content }
    } else longPath = undefined
  }
}
