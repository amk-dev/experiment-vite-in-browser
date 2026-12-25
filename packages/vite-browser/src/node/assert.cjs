/* oxlint-disable eqeqeq */
class AssertionError extends Error {
  constructor(options) {
    super(typeof options === 'string' ? options : options.message)
    this.name = 'AssertionError'
    this.code = 'ERR_ASSERTION'
  }
}
function assert(value, message) {
  if (value) return
  throw message instanceof Error
    ? message
    : new AssertionError(message || 'The expression evaluated to a falsy value')
}
const json = (value) => JSON.stringify(value)
module.exports = Object.assign(assert, {
  AssertionError,
  ok: assert,
  equal: (a, b, m) => assert(a == b, m),
  notEqual: (a, b, m) => assert(a != b, m),
  strictEqual: (a, b, m) => assert(Object.is(a, b), m),
  notStrictEqual: (a, b, m) => assert(!Object.is(a, b), m),
  deepEqual: (a, b, m) => assert(json(a) === json(b), m),
  deepStrictEqual: (a, b, m) => assert(json(a) === json(b), m),
  fail: (m) => assert(false, m),
  throws(fn, m) {
    try {
      fn()
    } catch {
      return
    }
    assert(false, m || 'Missing expected exception')
  },
})
module.exports.strict = assert
