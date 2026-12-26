// Put in front of a workspace's own config when it runs in a browser tab.
import fs from 'node:fs'
import path from 'node:path'
import config from './vite.config.ts'

// what the server puts in place of a file that it did not send
const isOnDisk = (file) => {
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  return (
    stat?.isFile() &&
    (stat.size === 0 ||
      (file.endsWith('.svg') &&
        fs.readFileSync(file, 'utf8').startsWith('<!-- on disk -->')))
  )
}

/** Pictures, videos and fonts are not in the tab: the server has them. */
const filesFromDisk = () => ({
  name: 'antidraw-browser:files',
  configureServer({ config, middlewares }) {
    middlewares.use((req, res, next) => {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost')
      // these are modules with the address or the content of the file
      if (
        ['import', 'url', 'raw', 'inline'].some((key) => searchParams.has(key))
      )
        return next()
      const name = decodeURIComponent(pathname).replace(/^\/@fs\/app(?=\/)/, '')
      const file = [`public${name}`, name.slice(1)].find((file) =>
        isOnDisk(path.join(config.root, file)),
      )
      if (!file || file.startsWith('node_modules/')) return next()
      res.writeHead(302, {
        // the full address, as it is not one of the preview
        location:
          `http://${req.headers.host}` +
          process.env.ANTIDRAW_FILES +
          file.split('/').map(encodeURIComponent).join('/'),
      })
      res.end()
    })
  },
})

const adapt = () => ({
  name: 'antidraw-browser:adapt',
  enforce: 'post',
  config(config) {
    // there is no connection to encrypt
    if (config.server) delete config.server.https
  },
  transform: {
    order: 'pre',
    filter: { id: /@antidrawapp\/runtime\/src\/router\.ts/ },
    // the page is at /…/preview/<id>/preview, the route is /preview
    handler: (code) =>
      code.replace(/window\.location\.pathname(?=\s*\+)/, () => '"/preview"'),
  },
})

// one needs esbuild, the other is for the inspector of the app
const unused = ['antidraw:tolerate-unparsable-source', 'antidraw:tag-source']

async function flatten(plugins) {
  const list = await Promise.all([plugins].flat(Infinity))
  return list.some(Array.isArray) ? flatten(list) : list
}

export default async (env) => {
  const own = await (typeof config === 'function' ? config(env) : config)
  return {
    ...own,
    plugins: [
      filesFromDisk(),
      ...(await flatten(own.plugins ?? [])).filter(
        (plugin) => plugin && !unused.includes(plugin.name),
      ),
      adapt(),
    ],
    optimizeDeps: {
      ...own.optimizeDeps,
      // `adapt()` does not see what is bundled up front
      exclude: [...(own.optimizeDeps?.exclude ?? []), '@antidrawapp/runtime'],
      include: [
        ...(own.optimizeDeps?.include ?? []),
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        '@tanstack/react-router',
      ],
    },
  }
}
