# @antidrawhq/vite-browser

Vite 8, running entirely inside a browser tab: dev server, hot updates, plugins, npm installs and production builds. There is no server behind it. This is a build of the real Vite source, with the parts that need Node.js replaced by browser features.

## Try it

It is not published to npm, so install the tarball in a project first:

```bash
npm install ./antidrawhq-vite-browser-8.4.6-browser.0.tgz
```

```bash
npx @antidrawhq/vite-browser demo
```

Then open http://localhost:5180. Always use the full name: the package called just `vite-browser` on npm is an unrelated one. The command only serves static files. Everything you see happens in the tab.

## Use it in your own page

Copy the runtime files to a directory that your site serves as they are:

```bash
npx @antidrawhq/vite-browser copy public/vite-browser
```

```js
import { createBrowserServer } from '@antidrawhq/vite-browser'

const server = await createBrowserServer({
  files: {
    'package.json': JSON.stringify({
      type: 'module',
      dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
      devDependencies: { '@vitejs/plugin-react': '^6.0.0' },
    }),
    'vite.config.js': `
      import react from '@vitejs/plugin-react'
      export default { plugins: [react()] }`,
    'index.html':
      '<div id="root"></div><script type="module" src="/src/main.jsx"></script>',
    'src/main.jsx': `
      import { createRoot } from 'react-dom/client'
      createRoot(document.getElementById('root')).render(<h1>Hello</h1>)`,
  },
  onLog: ({ level, message }) => console.log(level, message),
})

document.querySelector('iframe').src = server.url

await server.fs.writeFile('src/main.jsx', '…') // hot update
await server.install(['lodash', 'dayjs@1']) // from npm
const files = await server.build() // { 'index.html': Uint8Array, … }
```

### Required headers

The page has to be [cross-origin isolated](https://developer.mozilla.org/docs/Web/API/Window/crossOriginIsolated), because the bundler uses threads. Send these headers with your HTML:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

If your page is itself served by Vite, set `server.headers` and `preview.headers`. The page also needs HTTPS or `localhost`.

### API

`createBrowserServer(options)`

| Option                       | Default          |                                                                                                            |
| ---------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `files`                      |                  | The project: contents by path, strings or `Uint8Array`                                                     |
| `assetsUrl`                  | `/vite-browser/` | Where the copied files are                                                                                 |
| `install`                    | `true`           | Install the dependencies in `package.json` first                                                           |
| `registry`                   | npm              | Another npm registry. It has to allow cross-origin requests                                                |
| `config`                     |                  | Vite config that wins over the project's own. No functions, so no plugins: put those into `vite.config.js` |
| `mode`, `env`                |                  | Vite's mode, and environment variables for the config                                                      |
| `onLog`, `onInstallProgress` |                  | Callbacks                                                                                                  |

The result has `url`, `fs` (`readFile`, `writeFile`, `rm`, `rename`, `exists`, `stat`, `mkdir`, `readdir`), `install()`, `build()`, `restart()` and `close()`. The types describe them.

Files live in memory. To keep a project, save what you write, for example to IndexedDB. Downloaded packages are cached by the browser, and a `package-lock.json` in `files` is respected.

## What works

- Everything in Vite's dev server and build that a frontend project uses: TypeScript, JSX, CSS modules, PostCSS, Sass, Less, assets, `import.meta.glob`, `.env` files, web workers, dependency pre-bundling
- `vite.config.js` or `.ts` with plugins from npm. Tested: React, Vue, Svelte, Solid, Preact, Lit, Tailwind CSS 4
- npm packages for the browser
- Native addons that come with a WASM build made by NAPI-RS (`*-wasm32-wasi`)

## What does not

- Packages for servers: whatever opens sockets, starts processes or loads other native addons (`express`, `sharp`, `prisma`, …)
- Install scripts of packages are not run. Dependencies from git, URLs or workspaces cannot be installed
- `server.proxy`, `vite preview`, HTTPS options, opening an editor from the error overlay
- Type checking. As usual with Vite, types are only removed

## Browsers

Developed and tested with Chromium. Firefox and Safari have the required features on paper, but nobody has tried them yet.

The runtime is up to 11 MB if your server compresses it (40 MB if not), plus the packages of the project. It keeps the project in memory, including `node_modules`.

## Security

The previewed app runs on the same origin as your page. It can reach your page's storage and cookies. If you run code of other people, host the page with vite-browser on a separate domain.

## How it is made

`rolldown.config.ts` bundles `packages/vite/src/node` without changing it. Imports are pointed to replacements, and a few places are patched while bundling. The build fails if one of them is no longer found, so updating Vite cannot break them silently.

| Node.js                                     | Here                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Process                                     | A web worker. Builds get a fresh one, like a separate `vite build`                               |
| `fs`                                        | In-memory volume, shared with the bundler's threads (`src/node/fs.js`, `src/worker/threadFs.js`) |
| HTTP server                                 | A service worker that forwards the iframe's requests (`src/client/sw.js`)                        |
| WebSocket for HMR                           | `BroadcastChannel` (`src/worker/ws.js`, `src/client/hmrSocket.js`)                               |
| File watcher                                | Events from our own `fs` (`src/node/chokidar.js`)                                                |
| Loading configs and plugins                 | Bundled with Rolldown and imported from a blob URL (`src/worker/loader.js`)                      |
| `npm install`                               | `src/worker/installer.ts`                                                                        |
| Rolldown, Lightning CSS, Tailwind's scanner | Their WASM builds                                                                                |

To build it from the repository:

```bash
pnpm install && pnpm --filter vite build-bundle && pnpm --filter @antidrawhq/vite-browser build
```

The tests install real packages from npm: `pnpm --filter @antidrawhq/vite-browser test`.
