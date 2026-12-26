// Builds Antidraw's own interface, API and MCP tools for a browser tab. They are
// read from its repository, which stays as it is; what needs Electron or Node is
// replaced with the files in `backend`.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build, defineConfig } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo =
  process.env.ANTIDRAW_REPO ?? path.join(os.homedir(), 'personal/antidraw')
const shell = path.join(repo, 'packages/shell')
const src = path.join(shell, 'src')
const own = (name) => path.join(here, name)
const read = (file) => fs.readFileSync(file, 'utf8')

const replaced = Object.fromEntries(
  Object.entries({
    'main/api/init.ts': 'backend/paths.js',
    'main/db/index.ts': 'backend/db.js',
    'main/lib/posthog.ts': 'backend/stubs.js',
    'main/lib/package-manager.ts': 'backend/stubs.js',
    'main/services/publish.service.ts': 'backend/stubs.js',
    'main/services/dev-server.service.ts': 'backend/dev-server.js',
    'main/api/tools/dev-server.ts': 'backend/dev-server.js',
    'main/mcp/instructions.ts': 'backend/instructions.js',
    'shared/utils/preview-url.ts': 'backend/paths.js',
    'renderer/hooks/use-send-to-chat.ts': 'app/use-send-to-chat.js',
    'renderer/components/PublishButton.tsx': 'app/nothing.js',
    'renderer/components/McpSetup.tsx': 'app/nothing.js',
  }).map(([from, to]) => {
    const file = path.join(src, from)
    if (!fs.existsSync(file))
      throw new Error(`Antidraw has no ${from} any more`)
    return [file, own(to)]
  }),
)
const nodeModules = {
  'node:fs/promises': own('backend/fs-promises.js'),
  'node:path': own('node_modules/path-browserify/index.js'),
  'node:events': own('node_modules/events/events.js'),
  events: own('node_modules/events/events.js'),
  'node:zlib': own('backend/stubs.js'),
  chokidar: own('backend/watch.js'),
  electron: own('backend/electron.js'),
}

/** Small changes to the interface. Each has to match, or the build stops. */
const edits = {
  'renderer/Canvas.tsx': [
    [
      '`https://localhost:${port}/preview?componentName=',
      '`${window.__previewUrl}preview?componentName=',
    ],
  ],
  'renderer/SidePanel.tsx': [
    ['chat: ChatPanel,', 'chat: AgentPanel, files: () => null,'],
    ['<ActivePanel />', '<><ActivePanel /><FilesSidePanel /></>'],
    [
      'import { AppChat } from "./Chat";',
      `import { AgentPanel } from ${JSON.stringify(own('app/AgentPanel.jsx'))};
       import { FilesSidePanel } from ${JSON.stringify(own('app/files/FilesOverCanvas.jsx'))};
       const AppChat = () => null;`,
    ],
    ['defaultWidth={500}', 'defaultWidth={340}'],
  ],
  'renderer/App.tsx': [
    [
      'import { AppCanvas } from "./Canvas";',
      `import { AppCanvas } from "./Canvas";
       import { FilesOverCanvas } from ${JSON.stringify(own('app/files/FilesOverCanvas.jsx'))};`,
    ],
    [
      '<AppCanvas className="flex-1 border-l border-[#333]" />',
      '<FilesOverCanvas><AppCanvas className="flex-1 border-l border-[#333]" /></FilesOverCanvas>',
    ],
  ],
  'renderer/IconStrip.tsx': [
    [
      'import { MessageSquare, Blocks } from',
      'import { MessageSquare, Blocks, FolderTree } from',
    ],
    [
      'icon: Blocks, label: "Components" },',
      'icon: Blocks, label: "Components" }, { id: "files" as const, icon: FolderTree, label: "Files" },',
    ],
    [
      'icon: MessageSquare, label: "Chat"',
      'icon: MessageSquare, label: "Agent"',
    ],
  ],
  // room for the window buttons of macOS
  'renderer/components/titlebar.tsx': [
    ['pl-[76px] font-sans', 'pl-2 font-sans'],
  ],
}

const files = (dir, base = dir, out = {}) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.name === 'node_modules') continue
    if (entry.isDirectory()) files(file, base, out)
    else out[path.relative(base, file)] = read(file)
  }
  return out
}

const virtual = {
  'virtual:migrations': () => {
    const dir = path.join(src, 'main/db/drizzle')
    const { entries } = JSON.parse(read(path.join(dir, 'meta/_journal.json')))
    return entries.map(({ tag }) => read(path.join(dir, `${tag}.sql`)))
  },
  /** Antidraw's template for new workspaces, and the frames to start with. */
  'virtual:workspace': () => {
    const template = files(
      path.join(repo, 'packages/create-workspace/template'),
    )
    for (const name of ['package.json', '_gitignore', 'eslint.config.js'])
      delete template[name]
    delete template['src/components/user-components/.gitkeep']
    return { ...template, ...files(own('workspace')) }
  },
  /** The inspector's part in the frames, see `frameAgent()` in Antidraw. */
  'virtual:frame-agent': async () => {
    const [output] = [
      await build({
        configFile: false,
        logLevel: 'warn',
        root: src,
        build: {
          write: false,
          lib: {
            entry: path.join(src, 'agent/index.ts'),
            formats: ['iife'],
            name: 'antidrawAgent',
          },
        },
      }),
    ].flat()
    return output.output[0].code
  },
}

const antidraw = () => ({
  name: 'antidraw-in-a-tab',
  enforce: 'pre',
  async resolveId(id, importer, options) {
    if (id in virtual) return `\0${id}`
    if (id in nodeModules) return nodeModules[id]
    // one copy of React for everything
    if (/^react(-dom)?(\/|$)/.test(id) && !importer?.startsWith(repo))
      importer = path.join(src, 'renderer/main.tsx')
    const isBare = /^(?:@[\w-]+\/)?[\w-]/.test(id)
    // the packages of Antidraw, for the files that take part in it
    if (
      isBare &&
      importer?.startsWith(here) &&
      !importer.includes('node_modules') &&
      !fs.existsSync(own(`node_modules/${id.match(/^(?:@[^/]+\/)?[^/]+/)[0]}`))
    )
      importer = path.join(src, 'renderer/main.tsx')
    const resolved = await this.resolve(id, importer, {
      ...options,
      skipSelf: true,
    })
    return resolved && replaced[resolved.id] ? replaced[resolved.id] : resolved
  },
  async load(id) {
    if (id.startsWith('\0virtual:') && id.slice(1) in virtual)
      return `export default ${JSON.stringify(await virtual[id.slice(1)]())}`
    if (id === path.join(src, 'renderer/index.css'))
      return `${read(id)}\n@source ${JSON.stringify(path.join(src, 'renderer'))};\n@source ${JSON.stringify(own('app'))};`
  },
  transform(code, id) {
    const name = path.relative(src, id)
    if (!Object.hasOwn(edits, name)) return
    for (const [from, to] of edits[name]) {
      if (!code.includes(from))
        this.error(`${name} has no ${JSON.stringify(from)} any more`)
      code = code.replace(from, () => to)
    }
    return code
  },
  closeBundle() {
    const from = path.join(here, '../../dist')
    fs.cpSync(from, own('dist/vite-browser'), {
      recursive: true,
      filter: (file) => file !== path.join(from, 'demo'),
    })
  },
})

export default defineConfig({
  root: own('app'),
  publicDir: false,
  plugins: [antidraw(), react(), tailwindcss()],
  resolve: { alias: { '@': src } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: own('dist'),
    emptyOutDir: true,
    target: 'esnext',
    chunkSizeWarningLimit: 4000,
    rollupOptions: { external: [/^\/vite-browser\//] },
  },
})
