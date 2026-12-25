/* oxlint-disable n/no-unsupported-features/node-builtins */
// Vite needs synchronous hashing, which WebCrypto does not offer.
import { hmac } from '@noble/hashes/hmac.js'
import { md5, sha1 } from '@noble/hashes/legacy.js'
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js'
import { Buffer } from './buffer.js'

const algorithms = { md5, sha1, sha256, sha384, sha512 }
const encoder = new TextEncoder()

function getAlgorithm(name) {
  const algorithm = algorithms[name.toLowerCase().replace('-', '')]
  if (!algorithm) throw new Error(`Digest method not supported: ${name}`)
  return algorithm
}
const toBytes = (data, encoding) =>
  typeof data !== 'string'
    ? new Uint8Array(data.buffer ?? data, data.byteOffset, data.byteLength)
    : encoding && encoding !== 'utf8' && encoding !== 'utf-8'
      ? new Uint8Array(Buffer.from(data, encoding))
      : encoder.encode(data)
const encode = (bytes, encoding) => {
  const buffer = Buffer.from(bytes)
  return !encoding || encoding === 'buffer' ? buffer : buffer.toString(encoding)
}

export const hash = (name, data, encoding = 'hex') =>
  encode(getAlgorithm(name)(toBytes(data)), encoding)

function wrap(state) {
  return {
    update(data, encoding) {
      state.update(toBytes(data, encoding))
      return this
    },
    digest: (encoding) => encode(state.digest(), encoding),
  }
}
export const createHash = (name) => wrap(getAlgorithm(name).create())
export const createHmac = (name, key) =>
  wrap(hmac.create(getAlgorithm(name), toBytes(key)))
export const getHashes = () => Object.keys(algorithms)
export const webcrypto = globalThis.crypto
export const getRandomValues = (array) => webcrypto.getRandomValues(array)
export const randomUUID = () => webcrypto.randomUUID()
export const randomBytes = (size, callback) => {
  const bytes = Buffer.from(webcrypto.getRandomValues(new Uint8Array(size)))
  if (callback) queueMicrotask(() => callback(null, bytes))
  else return bytes
}
export const randomInt = (min, max) => {
  if (max === undefined) [min, max] = [0, min]
  return min + Math.floor(Math.random() * (max - min))
}
export function timingSafeEqual(a, b) {
  if (a.length !== b.length)
    throw new RangeError('Input buffers must have the same byte length')
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}
export class X509Certificate {
  constructor() {
    throw new Error('X509Certificate is not supported in vite-in-browser')
  }
}
export default {
  hash,
  createHash,
  createHmac,
  getHashes,
  webcrypto,
  getRandomValues,
  randomUUID,
  randomBytes,
  randomInt,
  timingSafeEqual,
  X509Certificate,
}
