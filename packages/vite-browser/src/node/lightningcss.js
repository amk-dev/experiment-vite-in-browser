// lightningcss-wasm returns plain Uint8Arrays, its callers expect Buffers
import * as impl from '#lightningcss-wasm'
import { Buffer } from './buffer.js'

const wrap = (result) => {
  if (result.code) result.code = Buffer.from(result.code)
  if (result.map) result.map = Buffer.from(result.map)
  return result
}
await impl.default()

export const { Features, browserslistToTargets, composeVisitors } = impl
export const transform = (options) => wrap(impl.transform(options))
export const transformStyleAttribute = (options) =>
  wrap(impl.transformStyleAttribute(options))
export const bundle = (options) => wrap(impl.bundle(options))
export const bundleAsync = async (options) =>
  wrap(await impl.bundleAsync(options))
