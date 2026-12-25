import * as impl from 'buffer/'

const { Buffer } = impl
const { toString } = Buffer.prototype
const { from, isEncoding, byteLength } = Buffer
const toBase64 = (s) => s.replace(/-/g, '+').replace(/_/g, '/')

// the `buffer` package has no `base64url`
Buffer.prototype.toString = function (encoding, ...args) {
  if (encoding !== 'base64url') return toString.call(this, encoding, ...args)
  return toString
    .call(this, 'base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}
Buffer.from = (value, encoding, length) =>
  encoding === 'base64url'
    ? from(toBase64(value), 'base64')
    : from(value, encoding, length)
Buffer.byteLength = (value, encoding) =>
  encoding === 'base64url'
    ? byteLength(toBase64(value), 'base64')
    : byteLength(value, encoding)
Buffer.isEncoding = (encoding) =>
  encoding === 'base64url' || isEncoding(encoding)

export const { SlowBuffer, INSPECT_MAX_BYTES, kMaxLength } = impl
export const constants = {
  MAX_LENGTH: kMaxLength,
  MAX_STRING_LENGTH: 536870888,
}
export const Blob = globalThis.Blob
export const File = globalThis.File
export const atob = (s) => globalThis.atob(s)
export const btoa = (s) => globalThis.btoa(s)
export { Buffer }
export default {
  Buffer,
  SlowBuffer,
  INSPECT_MAX_BYTES,
  kMaxLength,
  constants,
  Blob,
  File,
  atob,
  btoa,
}
