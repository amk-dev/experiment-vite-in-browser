/* oxlint-disable regexp/no-obscure-range */
// What unenv leaves out of `node:util`.
import base from 'unenv/node/util'

export * from 'unenv/node/util'

const unsupported = (error) =>
  Object.assign(error, { code: 'ERR_INVALID_ARG_VALUE' })

const styles = {
  reset: [0, 0],
  bold: [1, 22],
  dim: [2, 22],
  italic: [3, 23],
  underline: [4, 24],
  blink: [5, 25],
  inverse: [7, 27],
  hidden: [8, 28],
  strikethrough: [9, 29],
  black: [30, 39],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  blue: [34, 39],
  magenta: [35, 39],
  cyan: [36, 39],
  white: [37, 39],
  gray: [90, 39],
  grey: [90, 39],
  redBright: [91, 39],
  greenBright: [92, 39],
  yellowBright: [93, 39],
  blueBright: [94, 39],
  magentaBright: [95, 39],
  cyanBright: [96, 39],
  whiteBright: [97, 39],
  bgBlack: [40, 49],
  bgRed: [41, 49],
  bgGreen: [42, 49],
  bgYellow: [43, 49],
  bgBlue: [44, 49],
  bgMagenta: [45, 49],
  bgCyan: [46, 49],
  bgWhite: [47, 49],
}
export function styleText(format, text) {
  return [format].flat().reduceRight((result, name) => {
    if (name === 'none') return result
    const style = styles[name]
    if (!style) throw unsupported(new TypeError(`Unknown text style: ${name}`))
    return `\x1b[${style[0]}m${result}\x1b[${style[1]}m`
  }, String(text))
}

export const stripVTControlCharacters = (text) =>
  // oxlint-disable-next-line no-control-regex
  text.replace(/\x1b(?:\[[\d;?]*[ -/]*[@-~]|\][^\x07]*\x07)/g, '')

export function parseEnv(content) {
  const result = {}
  const start = /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*/gm
  for (let match = start.exec(content); match; match = start.exec(content)) {
    const rest = content.slice(start.lastIndex)
    const quote = rest[0]
    const end = /['"`]/.test(quote) ? rest.indexOf(quote, 1) : -1
    let value
    if (end > 0) {
      // quoted values can span lines
      value = rest.slice(1, end)
      if (quote === '"') value = value.replaceAll('\\n', '\n')
      start.lastIndex += end + 1
    } else value = /^[^#\r\n]*/.exec(rest)[0].trim()
    result[match[1]] = value
  }
  return result
}

export const callbackify = (fn) =>
  function (...args) {
    const callback = args.pop()
    fn.apply(this, args).then(
      (value) => queueMicrotask(() => callback(null, value)),
      (error) => queueMicrotask(() => callback(error)),
    )
  }

export default {
  ...base,
  styleText,
  stripVTControlCharacters,
  parseEnv,
  callbackify,
}
