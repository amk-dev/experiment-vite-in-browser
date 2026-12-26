// Antidraw's MCP tools, the shell, and a look at the frames. The server runs in
// this page: the relay only carries its messages.
import EventEmitter from 'events'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { INSTRUCTIONS } from '@/main/mcp/instructions'
import { localCanvasState, localWorkspaceHost } from '@/main/mcp/local'
import { countingCalls, registerTools } from '@/main/mcp/tools'
import { runInTab } from './shell.js'
import { getServer, log, startServer } from './tab.js'

/** What `ipcMain` would send to the window. */
export const toWindow = new EventEmitter()
const appWindow = {
  isDestroyed: () => false,
  webContents: { send: (channel, ...args) => toWindow.emit(channel, ...args) },
}
const deps = {
  host: localWorkspaceHost,
  canvas: localCanvasState(() => appWindow),
}

const text = (value, isError = false) => ({
  content: [
    {
      type: 'text',
      text: typeof value === 'string' ? value : JSON.stringify(value),
    },
  ],
  isError,
})
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const overlayText = (document) =>
  document
    ?.querySelector('vite-error-overlay')
    ?.shadowRoot?.querySelector('.message')
    ?.textContent.trim()

/** Renders a frame out of sight and says what became of it. */
async function inspectFrame(name) {
  const frame = document.createElement('iframe')
  frame.style.cssText =
    'position:fixed;left:-10000px;top:0;width:1280px;height:900px;border:0'
  frame.src = `${getServer().url}preview?componentName=${encodeURIComponent(name)}`
  document.body.append(frame)
  try {
    let content
    for (const end = Date.now() + 15_000; Date.now() < end;) {
      await wait(150)
      content = frame.contentDocument?.querySelector('#root')?.firstElementChild
      if (content || overlayText(frame.contentDocument)) break
    }
    // effects, and images that turn out to be missing
    await wait(500)
    const { contentDocument, contentWindow } = frame
    content = contentDocument.querySelector('#root')?.firstElementChild
    const viteError = overlayText(contentDocument)
    const errors = [
      ...(viteError ? [viteError] : []),
      ...new Set(contentWindow.__errors),
    ]
    return {
      component: name,
      ok: !!content && errors.length === 0,
      errors: errors.slice(0, 5).map((error) => error.slice(0, 1500)),
      size: sizeOf(content),
      text: content?.innerText.slice(0, 1000),
      brokenImages: [...contentDocument.images]
        .filter((image) => image.complete && !image.naturalWidth)
        .map((image) => image.getAttribute('src'))
        .slice(0, 10),
    }
  } finally {
    frame.remove()
  }
}

/** Of what is in the frame: the element around it is as wide as the page. */
function sizeOf(content) {
  const boxes = [...(content?.children ?? [])].map((child) =>
    child.getBoundingClientRect(),
  )
  if (!boxes.length) return
  return {
    width: Math.round(Math.max(...boxes.map((box) => box.right))),
    height: Math.round(Math.max(...boxes.map((box) => box.bottom))),
  }
}

/** Told of each tool call as it starts and ends, for the panel. */
export const calls = new EventEmitter()

function createServer() {
  const server = new McpServer(
    { name: 'antidraw', version: '1.0.0' },
    { instructions: INSTRUCTIONS },
  )
  const registry = countingCalls(server, (call) => calls.emit('call', call))
  registerTools(registry, deps)
  registry.registerTool(
    'bash',
    {
      description:
        "Runs a bash script on the project in the user's browser tab, at /app, and answers its output. Every call is a " +
        'new shell: cd and variables do not last. It has the usual text tools (cat, ls, grep, sed, awk, find, jq, …); ' +
        'write files with a quoted heredoc. "npm install <package>" and "npm run build" work. There is no node, git or ' +
        'network. The dev server is already running and shows each saved file at once.',
      inputSchema: { command: z.string().describe('The script to run') },
    },
    async ({ command }) => {
      calls.emit('bash', command)
      const { stdout, stderr, exitCode } = await runInTab(command)
      return text(
        [
          stdout,
          stderr && `stderr:\n${stderr}`,
          exitCode && `exit code ${exitCode}`,
        ]
          .filter(Boolean)
          .join('\n') || '(no output)',
        exitCode !== 0,
      )
    },
  )
  registry.registerTool(
    'preview_status',
    {
      description:
        'Renders one frame and says whether it works: errors from Vite and the browser, the size and text it shows, and ' +
        "images that did not load. Without a component, the last lines of Vite's log. Use it after each change.",
      inputSchema: {
        component: z
          .string()
          .optional()
          .describe("The frame's name, such as PricingCard"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ component }) => {
      await startServer()
      if (!component)
        return text({
          log: log
            .slice(-20)
            .map(({ level, message }) => `${level}: ${message.slice(0, 500)}`),
        })
      return text(await inspectFrame(component))
    },
  )
  return server
}

/** Answers one JSON-RPC message, or a batch, as a stateless server does. */
export async function answer(body) {
  const messages = [body].flat()
  const waiting = new Set(
    messages.filter((m) => m.method && m.id !== undefined).map((m) => m.id),
  )
  if (!waiting.size) return null
  const server = createServer()
  try {
    const answers = await new Promise((resolve, reject) => {
      const received = []
      const transport = {
        start: async () => {},
        close: async () => {},
        send: async (message) => {
          if (!waiting.delete(message.id)) return
          received.push(message)
          if (!waiting.size) resolve(received)
        },
      }
      server.connect(transport).then(() => {
        for (const message of messages) transport.onmessage(message)
      }, reject)
    })
    return Array.isArray(body) ? answers : answers[0]
  } finally {
    await server.close()
  }
}
