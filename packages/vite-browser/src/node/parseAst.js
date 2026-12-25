// `rolldown/parseAst` has no browser entry upstream
import { parse, parseSync } from 'rolldown/utils'

const defaults = { lang: 'js', preserveParens: false }

function unwrap(result, filename, source) {
  if (!result.errors.length) return result.program
  const [first] = result.errors
  const error = new Error(
    `Parse failed with ${result.errors.length} error(s):\n${result.errors.map((e) => e.codeframe || e.message).join('\n')}`,
  )
  error.code = 'PARSE_ERROR'
  error.id = filename
  const pos = first.labels?.[0]?.start
  if (pos !== undefined) {
    const lines = source.slice(0, pos).split('\n')
    error.pos = pos
    error.loc = {
      file: filename,
      line: lines.length,
      column: lines.at(-1).length,
    }
  }
  throw error
}
export const parseAst = (source, options, filename = 'file.js') =>
  unwrap(
    parseSync(filename, source, { ...defaults, ...options }),
    filename,
    source,
  )
export const parseAstAsync = async (source, options, filename = 'file.js') =>
  unwrap(
    await parse(filename, source, { ...defaults, ...options }),
    filename,
    source,
  )
