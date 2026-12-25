/* oxlint-disable no-restricted-globals, typescript/no-require-imports */
// Replaces `postcss-load-config/src/req.js`, which loads PostCSS configs and plugins.
const { createRequire } = require('node:module')

module.exports = async (name, rootFile) => {
  // not at the top: the loader needs top-level await, this file is `require`d
  const { importPackage, loadModule } = await import('./loader.js')
  const file = createRequire(rootFile).resolve(name)
  const module = file.includes('/node_modules/')
    ? await importPackage(file)
    : (await loadModule(file)).module
  return module.default
}
