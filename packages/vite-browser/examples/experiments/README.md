# Antidraw in a browser tab, for any agent

One Antidraw workspace that runs in the visitor's browser: Vite, the files, a shell, comments, the inspector and the design panel. An agent connects over MCP and works in the open tab.

```
agent ── MCP over HTTP ──▶ Worker ─▶ Durable Object ── WebSocket ──▶ tab: MCP server, just-bash, Vite
```

- `vite.config.js` builds Antidraw's own interface, API and MCP tools from its repository (`~/personal/antidraw`, or `ANTIDRAW_REPO`), without changing it. It lists what is replaced for the browser, and fails when Antidraw no longer has it.
- `backend/` replaces Electron and Node: SQLite in WebAssembly, the files of vite-browser, `just-bash`, the MCP server.
- `relay/worker.js` serves the page and passes on MCP requests. It stores nothing.
- `workspace/` has the frames that everybody starts with.

**Files** in the left strip has the workspace's files (`@pierre/trees`) and an editor for them (`@pierre/diffs`). An open file takes the canvas's place, and edits show in the frames as you type.

Each visitor has their own copy, saved in their browser. There is no publishing and no built-in chat.

```sh
pnpm build # in packages/vite-browser
npm install --ignore-scripts && npm run dev # in here, then open http://localhost:5191
```

It is live on https://experiments.antidraw.app. To deploy it again, run `npm run build` in here, then `npm install && npm run deploy` in `relay/`, which has the config for Cloudflare's `cf`. `wrangler.jsonc` is for `npm run dev`; keep the two alike.

The address in the panel is the only key to a tab: whoever has it can change that canvas. Previews run code that an agent wrote, on the origin of the page, so host it on a domain without logins.
