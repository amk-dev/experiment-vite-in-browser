# Vite, in a browser tab

A fork of [Vite](https://github.com/vitejs/vite) 8 that runs entirely in the browser: dev server, HMR, plugins, npm installs and builds. No server, no container, no Node.

**Try it: [experiments.antidraw.app](https://experiments.antidraw.app)**. This is just an experiment.

![Vite, lifted out of Node and into a browser tab](packages/vite-browser/media/vite-in-a-tab.webp)

## Why

Running a dev server for every user is expensive, because each one has to run inside a container. So you end up paying for the container, the sandbox, or whatever you use.

But what if we take Vite, remove the parts that need Node, and rewrite them to work in a normal browser? That should be doable, right?

There are a few layers you can do this at:

| Wrap…    | Like                                                     | And then                                                                |
| -------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| the OS   | [unkernel](https://github.com/pithings/unkernel)         | Anything runs, but you bring a whole Linux along to get to Vite         |
| Node     | [WebContainers](https://webcontainers.io), by StackBlitz | Most of Node runs, but there are a lot of moving parts to get right     |
| **Vite** | **this**                                                 | Only Vite runs, so only the parts of Node that Vite uses need replacing |

If all your app needs is Vite, you can take the last one.

## How

Instead of rewriting a whole lot of things, we swap the parts of Node that Vite uses, and implement them with what a browser has. Vite's own source isn't changed: the swaps happen while bundling it.

![The parts of Node, each replaced by something from the browser](packages/vite-browser/media/swaps.webp)

| In Node           | In the tab                                             |
| ----------------- | ------------------------------------------------------ |
| The process       | A web worker                                           |
| The file system   | Memory                                                 |
| The HTTP server   | A service worker that catches the requests             |
| The HMR WebSocket | A `BroadcastChannel`                                   |
| The bundler       | Rolldown, as WebAssembly                               |
| `npm install`     | A small installer that downloads from the npm registry |

React, Vue, Svelte, Solid, Preact, Lit and Tailwind CSS 4 are tested, with their usual Vite plugins. The [package's README](packages/vite-browser/README.md) has the API, what works and what doesn't.

## Letting an agent in

To make this useful, a coding agent needs to edit the files. Agents are better at bash than at custom MCP tools, so it gets bash: [just-bash](https://github.com/vercel-labs/just-bash) runs the commands as TypeScript functions, on the same in-memory file system.

![Bash commands as functions that work on the files in the tab](packages/vite-browser/media/just-bash.webp)

The agent can't reach a browser tab directly, so there's a small MCP relay in between, on a Cloudflare Durable Object. It passes messages on and stores nothing.

![A coding agent, the relay, and the tab](packages/vite-browser/media/relay.webp)

## The demo

An app that renders React components on a canvas, with Vite compiling them in the tab.

![React components on a canvas, some of them just made by an agent](packages/vite-browser/media/canvas.webp)

Connect your agent and let it change some components. Or edit the code yourself: HMR picks up the change, and updates the component.

![A color changed in the code, and the component updated by HMR](packages/vite-browser/media/hmr.webp)

Its code is in [`packages/vite-browser/examples/experiments`](packages/vite-browser/examples/experiments). It builds the canvas from a separate repository that isn't included here.

## Run it

```bash
pnpm install
pnpm --filter vite build-bundle
pnpm --filter @antidrawhq/vite-browser build
node packages/vite-browser/bin/vite-browser.js demo
```

Then open http://localhost:5180. That command only serves static files; everything you see happens in the tab.

## Where things are

- [`packages/vite-browser`](packages/vite-browser) is everything that this fork adds.
- The rest is Vite 8.4.6, as it is upstream.

It is only tested in Chromium so far. It isn't made or endorsed by the Vite team; for the real thing, go to [vite.dev](https://vite.dev).

## License

[MIT](LICENSE), like Vite.
