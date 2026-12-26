// The open files: tabs, the code, and a frame's live preview.
import {
  canUseWASM,
  getFiletypeFromFileName,
  preloadHighlighter,
} from '@pierre/diffs'
import { Editor } from '@pierre/diffs/edit'
import { EditProvider, File, Virtualizer } from '@pierre/diffs/react'
import { IconCheck, IconCopy, IconX } from '@pierre/icons'
import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  dirOf,
  frameOf,
  nameOf,
  useFiles,
} from '../../backend/project-files.js'
import { centre } from '../ExpandedFrame.jsx'
import { FileIcon, FileIcons } from './FileIcon.jsx'

const THEME = 'gruvbox-dark-medium'
/** The theme's own background, and the canvas's. */
const BG = '#282828'

/** Pierre's own, in WebAssembly. It is quick enough to need no workers. */
const HIGHLIGHTER = canUseWASM() ? 'highlights' : 'shiki-js'

const options = {
  theme: THEME,
  preferredHighlighter: HIGHLIGHTER,
  // or the editor colors the whole file once more as it starts
  useTokenTransformer: true,
  overflow: 'scroll',
  disableFileHeader: true,
}
const scroller = { height: '100%', overflow: 'auto', backgroundColor: BG }
const style = {
  backgroundColor: BG,
  '--diffs-font-size': '12.5px',
  '--diffs-line-height': '20px', // what Virtualizer counts with
}
const createEditor = (type, editorOptions, key) =>
  new Editor(type, editorOptions, key)

const iconButton =
  'grid size-6 shrink-0 place-items-center rounded-md text-neutral-400 outline-none hover:bg-white/[0.06] hover:text-neutral-100 focus-visible:bg-white/[0.06] focus-visible:text-neutral-100'

// Ready before the first file is opened: this module comes with the tree.
const warm = (langs) =>
  preloadHighlighter({
    themes: [THEME],
    langs,
    preferredHighlighter: HIGHLIGHTER,
  })
warm(['tsx']).catch(() => {}) // said when a file is opened

/** The language has to be there before the editor is. */
const useLanguage = (path) => {
  const language = getFiletypeFromFileName(path)
  const [ready, setReady] = useState(null)
  useEffect(() => {
    let isCurrent = true
    warm([language])
      .catch((error) => console.error(`No colors for ${language}`, error))
      .then(() => isCurrent && setReady(language))
    return () => {
      isCurrent = false
    }
  }, [language])
  return ready === language
}

const Code = ({ path }) => {
  const write = useFiles((s) => s.write)
  const isReady = useLanguage(path)
  // The editor has the text from here on. Another object would start it over.
  const [file] = useState(() => ({
    name: path,
    contents: useFiles.getState().content[path].text,
  }))
  if (!isReady) return null
  return (
    <EditProvider createEditor={createEditor}>
      {/* only the lines in view are in the page */}
      <Virtualizer style={scroller}>
        <File
          file={file}
          options={options}
          style={style}
          edit
          onEditChange={(event) => write(path, event.file.contents)}
          onEditComplete={() => 'accept'}
        />
      </Virtualizer>
    </EditProvider>
  )
}

const Preview = ({ name }) => {
  const [frame, setFrame] = useState(null)
  useEffect(() => {
    if (!frame) return
    // see frames.js
    const onRendered = () => centre(frame)
    frame.addEventListener('rendered', onRendered)
    return () => frame.removeEventListener('rendered', onRendered)
  }, [frame])
  return (
    <iframe
      ref={setFrame}
      src={`${window.__previewUrl}preview?componentName=${encodeURIComponent(name)}`}
      title={`Preview of ${name}`}
      className="size-full border-0"
      sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
      allow="clipboard-read; clipboard-write; fullscreen"
    />
  )
}

const Tabs = () => {
  const { tabs, current, show, close } = useFiles(
    useShallow(({ tabs, current, show, close }) => ({
      tabs,
      current,
      show,
      close,
    })),
  )
  return (
    <nav
      aria-label="Open files"
      className="flex h-10 shrink-0 overflow-x-auto border-b border-[#333] bg-[#2A2A2A]"
    >
      <FileIcons />
      {tabs.map((path) => {
        const isCurrent = path === current
        return (
          <div
            key={path}
            ref={(tab) => {
              if (isCurrent) tab?.scrollIntoView({ inline: 'nearest' })
            }}
            className={`flex shrink-0 items-center border-r border-[#333] pr-1.5 text-[12.5px] ${isCurrent ? 'bg-[#282828] text-neutral-100' : 'text-neutral-400 hover:text-neutral-100'}`}
          >
            <button
              title={path}
              aria-current={isCurrent || undefined}
              onClick={() => show(path)}
              onAuxClick={(event) => event.button === 1 && close(path)}
              className="flex h-full items-center gap-2 pr-1.5 pl-3"
            >
              <FileIcon path={path} />
              {nameOf(path)}
            </button>
            <button
              aria-label={`Close ${nameOf(path)}`}
              onClick={() => close(path)}
              className="grid size-5 place-items-center rounded hover:bg-white/[0.1]"
            >
              <IconX size={12} />
            </button>
          </div>
        )
      })}
    </nav>
  )
}

const CopyButton = ({ text }) => {
  const [copied, setCopied] = useState(false)
  return (
    <button
      aria-label={copied ? 'Copied' : 'Copy file'}
      title="Copy file"
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      }}
      className={iconButton}
    >
      {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
    </button>
  )
}

export default function FileViewer() {
  const path = useFiles((s) => s.current)
  const content = useFiles((s) => s.content[path])
  const flush = useFiles((s) => s.flush)
  const [view, setView] = useState('File')
  const frame = useMemo(() => frameOf(path), [path])
  if (!content) return null
  const isPreview = frame && view === 'Preview'
  const isText = content.text !== undefined

  return (
    <>
      <Tabs />
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-[#333] pr-2 pl-3.5 text-[12.5px]">
        <span title={path} className="flex min-w-0 flex-1">
          <span className="truncate text-neutral-400">{dirOf(path)}</span>
          <span className="shrink-0 text-neutral-200">{nameOf(path)}</span>
        </span>
        {frame && (
          <div
            role="group"
            aria-label="View"
            className="flex shrink-0 rounded-md bg-white/[0.06] p-0.5"
          >
            {['File', 'Preview'].map((name) => (
              <button
                key={name}
                aria-pressed={(isPreview ? 'Preview' : 'File') === name}
                onClick={() => {
                  void flush()
                  setView(name)
                }}
                className={`h-5 rounded px-2 text-[12px] ${(isPreview ? 'Preview' : 'File') === name ? 'bg-white/[0.12] text-neutral-50' : 'text-neutral-400 hover:text-neutral-100'}`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        {isText && <CopyButton text={content.text} />}
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {isPreview ? (
          <Preview key={frame} name={frame} />
        ) : isText ? (
          <Code key={`${path}:${content.rev}`} path={path} />
        ) : content.image ? (
          <div className="grid h-full place-items-center overflow-auto p-10">
            <img
              src={content.image}
              alt={nameOf(path)}
              className="max-w-full"
            />
          </div>
        ) : (
          <p className="grid h-full place-items-center text-[13px] text-neutral-400">
            This file isn’t text, so it can’t be shown here.
          </p>
        )}
      </div>
    </>
  )
}
