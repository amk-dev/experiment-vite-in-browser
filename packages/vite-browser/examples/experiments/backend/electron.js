import fs from './fs-promises.js'

export const shell = { trashItem: (path) => fs.rm(path) }
