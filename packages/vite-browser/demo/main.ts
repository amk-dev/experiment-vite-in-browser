import {
  type BrowserServer,
  type Files,
  createBrowserServer,
} from '@antidrawhq/vite-browser'

type Template = Record<string, string | { base64: string }>

const $ = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
const select = $<HTMLSelectElement>('#template')
const code = $<HTMLTextAreaElement>('#code')
const preview = $<HTMLIFrameElement>('#preview')
const buttons = [
  $<HTMLButtonElement>('#add button'),
  $<HTMLButtonElement>('#build'),
]
const packageInput = $<HTMLInputElement>('#package')

let server: BrowserServer | undefined
let files: Files = {}
let current = ''

const setStatus = (text: string) => ($('#status').textContent = text)
const seconds = (since: number) =>
  `${((performance.now() - since) / 1000).toFixed(1)}s`

function log(message: string, level = 'info') {
  const line = document.createElement('div')
  line.className = level
  // eslint-disable-next-line no-control-regex
  line.textContent = message.replace(/\x1b\[[\d;]*m/g, '')
  $('#log').append(line)
  $('#log').scrollTop = 1e9
}

function openFile(path: string) {
  current = path
  code.value = files[path] as string
  renderFiles()
}

function renderFiles() {
  const paths = Object.keys(files).filter(
    (path) => typeof files[path] === 'string',
  )
  $('#files').replaceChildren(
    ...paths
      .sort((a, b) => +a.includes('/') - +b.includes('/') || (a < b ? -1 : 1))
      .map((path) => {
        const button = document.createElement('button')
        button.textContent = path
        button.title = path
        button.setAttribute('aria-current', String(path === current))
        button.onclick = () => openFile(path)
        return button
      }),
  )
}

async function run(task: () => Promise<void>) {
  for (const button of buttons) button.disabled = true
  select.disabled = true
  try {
    await task()
  } catch (error) {
    log(String((error as Error).message), 'error')
    setStatus('Failed, see the log')
  }
  for (const button of buttons) button.disabled = !server
  select.disabled = false
}

async function start(name: string, templates: Record<string, Template>) {
  await server?.close()
  server = undefined
  preview.src = 'about:blank'
  $('#log').textContent = ''
  files = Object.fromEntries(
    Object.entries(templates[name]).map(([path, content]) => [
      path,
      typeof content === 'string'
        ? content
        : Uint8Array.from(atob(content.base64), (c) => c.charCodeAt(0)),
    ]),
  )
  openFile(
    Object.keys(files).find((path) =>
      /^src\/(?:App|main|my-element)\.(?:[jt]sx?|vue|svelte)$/i.test(path),
    ) ?? 'index.html',
  )
  setStatus('Starting…')
  const started = performance.now()
  server = await createBrowserServer({
    files,
    onLog: ({ level, message }) => log(message, level),
    onInstallProgress: ({ phase, done, total }) =>
      setStatus(
        phase === 'resolve'
          ? `Resolving packages (${done})`
          : `Installing ${done} of ${total}`,
      ),
  })
  preview.src = server.url
  setStatus(`Ready in ${seconds(started)}`)
  Object.assign(globalThis, { server })
}

let timer: ReturnType<typeof setTimeout> | undefined
code.addEventListener('input', () => {
  const path = current
  files[path] = code.value
  clearTimeout(timer)
  timer = setTimeout(() => server?.fs.writeFile(path, files[path]), 150)
})

$('#add').addEventListener('submit', (event) => {
  event.preventDefault()
  const names = packageInput.value.trim().split(/\s+/).filter(Boolean)
  if (!names.length || !server) return
  void run(async () => {
    const started = performance.now()
    await server!.install(names)
    files['package.json'] = await server!.fs.readFile('package.json', 'utf8')
    if (current === 'package.json') openFile(current)
    packageInput.value = ''
    setStatus(`Installed in ${seconds(started)}`)
  })
})

$('#build').addEventListener('click', () =>
  run(async () => {
    setStatus('Building…')
    const started = performance.now()
    const output = await server!.build()
    for (const [path, content] of Object.entries(output))
      log(`dist/${path}  ${(content.length / 1024).toFixed(1)} kB`)
    setStatus(`Built in ${seconds(started)}`)
  }),
)

const templates: Record<string, Template> = await (
  await fetch('./templates.json')
).json()
select.append(...Object.keys(templates).map((name) => new Option(name)))
const wanted = new URLSearchParams(location.search).get('template')
if (wanted && wanted in templates) select.value = wanted
select.addEventListener('change', () =>
  run(() => start(select.value, templates)),
)
void run(() => start(select.value, templates))
