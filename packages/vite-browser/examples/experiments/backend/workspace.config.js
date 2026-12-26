// Written by Antidraw for the browser, in front of the project's vite.config.ts.
import config from './vite.config.ts'

const forTheTab = () => ({
  name: 'antidraw-tab',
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
  transformIndexHtml: () => [
    {
      tag: 'script',
      injectTo: 'head-prepend',
      children: `window.__errors = []
        addEventListener('error', (e) => __errors.push(String(e.error?.stack ?? e.message)))
        addEventListener('unhandledrejection', (e) => __errors.push(String(e.reason?.stack ?? e.reason)))
        const { error } = console
        console.error = (...args) => {
          let rest = args
          if (typeof args[0] === 'string' && args[0].includes('%')) {
            const values = args.slice(1)
            rest = [args[0].replace(/%[sdifoOc]/g, () => { const v = values.shift(); return v?.stack ?? String(v ?? '') }), ...values]
          }
          __errors.push(rest.map((a) => a?.stack ?? String(a)).join(' ').trim())
          error(...args)
        }`,
    },
    {
      tag: 'script',
      injectTo: 'body',
      children: (process.env.ANTIDRAW_FRAME_AGENT ?? '').replaceAll(
        '</script',
        '<\\/script',
      ),
    },
  ],
})

async function flatten(plugins) {
  const list = await Promise.all([plugins].flat(Infinity))
  return list.some(Array.isArray) ? flatten(list) : list
}

export default async (env) => {
  const own = await (typeof config === 'function' ? config(env) : config)
  const plugins = await flatten(own.plugins ?? [])
  return {
    ...own,
    plugins: [
      // this one needs esbuild
      ...plugins.filter(
        (plugin) =>
          plugin && plugin.name !== 'antidraw:tolerate-unparsable-source',
      ),
      forTheTab(),
    ],
    optimizeDeps: {
      ...own.optimizeDeps,
      // the transform above does not see what is bundled up front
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
