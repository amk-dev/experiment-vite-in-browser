import {
  type BrowserServer,
  type Files,
  createBrowserServer,
} from '@antidrawhq/vite-browser'
import {
  type FileContents,
  File,
  FileDiff,
  getResolvedOrResolveTheme,
} from '@pierre/diffs'
import { Editor } from '@pierre/diffs/edit'
import { themes } from '@pierre/highlights/themes/loader'
import { FileTree, themeToTreeStyles } from '@pierre/trees'

type Template = Record<string, string | { base64: string }>

const $ = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
const select = $<HTMLSelectElement>('#template')
const themeSelect = $<HTMLSelectElement>('#theme')
const themeButton = $<HTMLButtonElement>('#theme-button')
const themePopover = $('#theme-popover')
const code = $('#code')
const views = {
  code: $<HTMLButtonElement>('#view-code'),
  changes: $<HTMLButtonElement>('#view-changes'),
}
const preview = $<HTMLIFrameElement>('#preview')
const buttons = [
  $<HTMLButtonElement>('#add button'),
  $<HTMLButtonElement>('#build'),
]
const packageInput = $<HTMLInputElement>('#package')

let server: BrowserServer | undefined
let files: Files = {}
let original: Files = {}
let current = ''
let view: keyof typeof views = 'code'
let updateViewTheme: (() => void) | undefined
let closeView: (() => void) | undefined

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

// #region Files and code

const codeOptions = {
  // the demo is bundled without Shiki, see `rolldown.config.ts`
  preferredHighlighter: 'highlights',
  disableFileHeader: true,
} as const
let theme = 'pierre-dark'

const tree = new FileTree({
  paths: [],
  initialExpansion: 'open',
  density: 'compact',
  onSelectionChange(paths) {
    const path = paths.at(-1)
    if (path && path !== current && typeof files[path] === 'string')
      openFile(path)
  },
})
tree.render({ containerWrapper: $('#files') })

const THEME_KEY = 'vite-browser-demo:theme'
const lightRE = /light|latte|dawn|lotus|bright|ochin/
const darkMode = matchMedia('(prefers-color-scheme: dark)')

const selectedTheme = () =>
  themeSelect.value || (darkMode.matches ? 'pierre-dark' : 'pierre-light')

/** The code, the file tree and the page around them. */
async function applyTheme() {
  const name = selectedTheme()
  themeButton.querySelector('span')!.textContent =
    themeSelect.selectedOptions[0].text
  const resolved = await getResolvedOrResolveTheme(name, 'highlights')
  // another one was selected in the meantime
  if (name !== selectedTheme()) return
  theme = name
  updateViewTheme?.()

  const root = document.documentElement.style
  // the preview follows this one as well, with `prefers-color-scheme`
  root.colorScheme = resolved.type
  root.setProperty('--bg', resolved.bg)
  root.setProperty('--fg', resolved.fg)

  const container = tree.getFileTreeContainer()!.style
  for (const [key, value] of Object.entries(themeToTreeStyles(resolved)))
    if (key.startsWith('--')) container.setProperty(key, String(value))
  container.colorScheme = resolved.type
  container.height = '100%'
  container.setProperty('--trees-bg-override', 'var(--panel)')
  container.setProperty('--trees-fg-override', 'var(--fg)')
}

for (const [label, light] of [
  ['Light', true],
  ['Dark', false],
] as const) {
  const group = document.createElement('optgroup')
  group.label = label
  group.append(
    ...Object.keys(themes)
      .filter((name) => lightRE.test(name) === light)
      .map(
        (name) =>
          new Option(
            name
              .replaceAll('-', ' ')
              .replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
            name,
          ),
      ),
  )
  themeSelect.append(group)
}
const savedTheme = localStorage.getItem(THEME_KEY)
if (savedTheme && savedTheme in themes) themeSelect.value = savedTheme
function selectTheme(name: string) {
  themeSelect.value = name
  localStorage.setItem(THEME_KEY, name)
  void applyTheme()
}
// also fires for every arrow key
themeSelect.addEventListener('change', () => selectTheme(themeSelect.value))

let previousTheme = ''
themePopover.addEventListener('beforetoggle', (event) => {
  if (event.newState !== 'open') return
  previousTheme = themeSelect.value
  const { left, bottom } = themeButton.getBoundingClientRect()
  themePopover.style.left = `${Math.max(8, Math.min(left, innerWidth - 278))}px`
  themePopover.style.top = `${bottom + 4}px`
})
themePopover.addEventListener('toggle', (event) => {
  if (event.newState === 'open')
    themeSelect.selectedOptions[0]?.scrollIntoView({ block: 'nearest' })
})
themeSelect.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') selectTheme(previousTheme)
  if (event.key === 'Enter') {
    // would press the button, which gets the focus back
    event.preventDefault()
    themePopover.hidePopover()
  }
})
themeSelect.addEventListener('click', (event) => {
  if (event.target instanceof HTMLOptionElement) themePopover.hidePopover()
})
darkMode.addEventListener('change', applyTheme)
await applyTheme()

const isChanged = (path: string) => files[path] !== original[path]

function updateStatus() {
  tree.setGitStatus(
    Object.keys(files)
      .filter(isChanged)
      .map((path) => ({
        path,
        status: path in original ? 'modified' : 'added',
      })),
  )
}

const contents = (from: Files, path: string): FileContents => ({
  name: path,
  contents: (from[path] as string | undefined) ?? '',
})

function openFile(path: string) {
  current = path
  for (const selected of tree.getSelectedPaths())
    if (selected !== path) tree.getItem(selected)?.deselect()
  const item = tree.getItem(path)
  if (item && !item.isSelected()) item.select()
  renderView()
}

function renderView() {
  closeView?.()
  updateViewTheme = undefined
  code.replaceChildren()
  code.scrollTop = 0
  for (const [name, button] of Object.entries(views))
    button.setAttribute('aria-pressed', String(name === view))
  if (view === 'changes') {
    if (!isChanged(current)) {
      const note = document.createElement('p')
      note.textContent = `No changes in ${current}`
      code.append(note)
      closeView = undefined
      return
    }
    const diff = new FileDiff({ ...codeOptions, theme, diffStyle: 'unified' })
    updateViewTheme = () => {
      diff.setOptions({ ...diff.options, theme })
      diff.rerender()
    }
    diff.render({
      oldFile: contents(original, current),
      newFile: contents(files, current),
      containerWrapper: code,
    })
    closeView = () => diff.cleanUp()
    return
  }
  const path = current
  const file = new File({ ...codeOptions, theme })
  updateViewTheme = () => {
    file.setOptions({ ...file.options, theme })
    file.rerender()
  }
  const editor = new Editor('file', {
    onChange: ({ file }) => editFile(path, file.contents),
  })
  file.render({ file: contents(files, path), containerWrapper: code })
  editor.edit(file)
  closeView = () => {
    editor.cleanUp()
    file.cleanUp()
  }
}

for (const name of ['code', 'changes'] as const)
  views[name].addEventListener('click', () => {
    view = name
    renderView()
  })

const unsaved = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
function editFile(path: string, content: string) {
  files[path] = content
  unsaved.add(path)
  updateStatus()
  clearTimeout(timer)
  timer = setTimeout(save, 150)
}

async function save() {
  clearTimeout(timer)
  const paths = [...unsaved]
  unsaved.clear()
  await Promise.all(
    paths.map((path) => server?.fs.writeFile(path, files[path])),
  )
}
// #endregion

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
  clearTimeout(timer)
  unsaved.clear()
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
  original = { ...files }
  view = 'code'
  tree.resetPaths(
    Object.keys(files).filter((path) => typeof files[path] === 'string'),
  )
  updateStatus()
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

$('#add').addEventListener('submit', (event) => {
  event.preventDefault()
  const names = packageInput.value.trim().split(/\s+/).filter(Boolean)
  if (!names.length || !server) return
  void run(async () => {
    const started = performance.now()
    await save()
    await server!.install(names)
    files['package.json'] = await server!.fs.readFile('package.json', 'utf8')
    updateStatus()
    if (current === 'package.json') renderView()
    packageInput.value = ''
    setStatus(`Installed in ${seconds(started)}`)
  })
})

$('#build').addEventListener('click', () =>
  run(async () => {
    setStatus('Building…')
    const started = performance.now()
    await save()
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
