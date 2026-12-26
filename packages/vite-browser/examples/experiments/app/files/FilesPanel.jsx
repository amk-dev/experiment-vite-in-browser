import {
  IconCopy,
  IconFilePlus,
  IconFiles,
  IconFolderPlus,
  IconMagnifyingGlassFocus,
  IconPencil,
  IconSearch,
  IconTrash,
  IconX,
} from '@pierre/icons'
// The tree of the workspace's files, over @pierre/trees. It brings the keyboard,
// renaming in place, dragging, and marks for what changed.
import { FileTree, useFileTree } from '@pierre/trees/react'
import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useWorkspaceStore } from '@/renderer/store/workspace'
import {
  dirOf,
  frameOf,
  FRAMES_DIR,
  nameOf,
  useFiles,
} from '../../backend/project-files.js'
import { icons } from './FileIcon.jsx'

const treeStyle = {
  height: '100%',
  colorScheme: 'dark',
  '--trees-bg-override': '#2A2A2A',
  '--trees-fg-override': '#d4d4d4',
  '--trees-fg-muted-override': '#a3a3a3',
  '--trees-bg-muted-override': 'rgba(255,255,255,0.05)',
  '--trees-selected-bg-override': 'rgba(255,255,255,0.1)',
  '--trees-selected-fg-override': '#fafafa',
  '--trees-selected-focused-border-color-override': 'transparent',
  '--trees-focus-ring-color-override': 'rgba(255,255,255,0.35)',
  '--trees-indent-guide-bg-override': '#3a3a3a',
  '--trees-input-bg-override': '#1f1f1f',
  '--trees-font-family-override': 'inherit',
  '--trees-font-size-override': '13px',
  '--trees-border-radius-override': '6px',
  '--trees-padding-inline-override': '8px',
  '--trees-status-modified-override': '#e2b86b',
  '--trees-status-added-override': '#86d8a6',
}
const labels = {
  gitStatusTitles: {
    modified: 'Changed since you opened the page',
    added: 'Added since you opened the page',
  },
  containsGitStatusTitle: 'Has changes',
}
const iconButton =
  'grid size-6 shrink-0 place-items-center rounded-md text-neutral-400 outline-none hover:bg-white/[0.06] hover:text-neutral-100 focus-visible:bg-white/[0.06] focus-visible:text-neutral-100'

const run = (action) =>
  action.catch((error) => console.error('The file did not change', error))
const isKnown = (path) => useFiles.getState().paths.some((p) => p === path)
const isFolder = (path) =>
  useFiles.getState().paths.some((p) => p.startsWith(path))

const Tree = () => {
  // not the text: that changes with every letter typed
  const { paths, marks, current, deleted } = useFiles(
    useShallow(({ paths, marks, current, deleted }) => ({
      paths,
      marks,
      current,
      deleted,
    })),
  )
  const [search, setSearch] = useState('')
  // set while the tree follows the app, so that it isn't taken for a click
  const following = useRef(false)
  const actions = useFiles.getState()

  const { model } = useFileTree({
    paths,
    initialExpansion: 'closed',
    initialExpandedPaths: ['src/', 'src/components/', FRAMES_DIR],
    initialSelectedPaths: current ? [current] : [],
    rootOrder: ['src'],
    flattenEmptyDirectories: true,
    flattenedSegmentsTruncation: 'keep-last',
    stickyFolders: true,
    itemHeight: 28,
    fileTreeSearchMode: 'hide-non-matches',
    icons,
    gitStatus: marks,
    labels,
    composition: { contextMenu: { enabled: true, triggerMode: 'both' } },
    renaming: {
      onRename: ({ sourcePath, destinationPath, isFolder: folder }) => {
        const from = sourcePath + (folder ? '/' : '')
        const to = destinationPath + (folder ? '/' : '')
        if (folder ? isFolder(from) : isKnown(from)) run(actions.move(from, to))
        // one that was just made, with its name
        else run(folder ? actions.createFolder(to) : actions.createFile(to))
      },
    },
    dragAndDrop: {
      onDropComplete: ({ draggedPaths, target }) =>
        run(
          (async () => {
            for (const path of draggedPaths)
              await actions.move(
                path,
                (target.directoryPath ?? '') +
                  nameOf(path) +
                  (path.endsWith('/') ? '/' : ''),
              )
          })(),
        ),
    },
    onSelectionChange: ([path, ...others]) => {
      if (following.current || others.length || !path || path.endsWith('/'))
        return
      if (isKnown(path)) run(actions.show(path))
    },
  })

  // The tree says nothing when a new file keeps the name it was given. It has
  // that name once the field is gone and the file is still there.
  const made = useRef(null)
  const container = useRef(null)
  useEffect(
    () =>
      model.subscribe(() =>
        requestAnimationFrame(() => {
          const path = made.current
          const tree = container.current?.querySelector('file-tree-container')
          if (
            !path ||
            tree?.shadowRoot.querySelector('[data-item-rename-input]')
          )
            return
          made.current = null
          if (!model.getItem(path) || isKnown(path)) return
          run(
            path.endsWith('/')
              ? useFiles.getState().createFolder(path)
              : useFiles.getState().createFile(path),
          )
        }),
      ),
    [model],
  )

  // What an agent, or another part of the app, did to the files.
  const shown = useRef(paths)
  useEffect(() => {
    const before = shown.current
    shown.current = paths
    const now = new Set(paths)
    for (const path of before)
      if (
        !now.has(path) &&
        model.getItem(path) &&
        !(path.endsWith('/') && paths.some((p) => p.startsWith(path)))
      )
        model.remove(path, { recursive: true })
    for (const path of paths) if (!model.getItem(path)) model.add(path)
  }, [model, paths])
  useEffect(() => model.setGitStatus(marks), [model, marks])

  // The file of the open tab is the one selected here.
  useEffect(() => {
    if (current && model.getSelectedPaths().includes(current)) return
    following.current = true
    for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect()
    if (current && model.getItem(current)) {
      model.getItem(current).select()
      model.scrollToPath(current, { focus: false })
    }
    following.current = false
  }, [model, current, paths])

  const create = (extension) => {
    const [selected] = model.getSelectedPaths()
    const dir = selected
      ? selected.endsWith('/')
        ? selected
        : dirOf(selected)
      : FRAMES_DIR
    let path
    for (let n = 1; !path || model.getItem(path); n++)
      path = `${dir}Untitled${n > 1 ? n : ''}${extension}`
    model.add(path)
    model.startRenaming(path, { removeIfCanceled: true })
    // after the field is there
    requestAnimationFrame(() =>
      requestAnimationFrame(() => (made.current = path)),
    )
  }
  const find = (value) => {
    setSearch(value)
    model.setSearch(value || null)
  }

  return (
    <>
      <div className="flex items-center gap-0.5 border-b border-[#333] p-2">
        <span className="mr-auto px-2.5 py-0.5 text-[13px] font-medium text-neutral-200">
          Files
        </span>
        <button
          aria-label="New file"
          title="New file"
          className={iconButton}
          onClick={() => create('.tsx')}
        >
          <IconFilePlus size={16} />
        </button>
        <button
          aria-label="New folder"
          title="New folder"
          className={iconButton}
          onClick={() => create('/')}
        >
          <IconFolderPlus size={16} />
        </button>
      </div>

      <div className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
        <IconSearch
          size={14}
          className={`shrink-0 ${search ? 'text-neutral-200' : 'text-neutral-400'}`}
        />
        <input
          aria-label="Search files"
          placeholder="Search..."
          value={search}
          onChange={(event) => find(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && find('')}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-neutral-200 outline-none placeholder:text-neutral-400"
        />
        {search && (
          <button
            aria-label="Clear search"
            className={iconButton}
            onClick={() => find('')}
          >
            <IconX size={14} />
          </button>
        )}
      </div>

      <div ref={container} className="min-h-0 flex-1">
        <FileTree
          model={model}
          style={treeStyle}
          renderContextMenu={({ path }, menu) => (
            <Menu
              path={path}
              close={menu.close}
              onRename={() => model.startRenaming(path)}
            />
          )}
        />
      </div>

      {deleted && (
        <div
          role="status"
          className="flex items-center gap-2 border-t border-[#333] py-2 pr-2 pl-4 text-[12.5px] text-neutral-300"
        >
          <span className="min-w-0 flex-1 truncate">
            Deleted {deleted.name}
          </span>
          <button
            className="rounded-md px-2 py-0.5 font-medium text-neutral-100 hover:bg-white/[0.08]"
            onClick={() => run(actions.undoDelete())}
          >
            Undo
          </button>
          <button
            aria-label="Dismiss"
            className={iconButton}
            onClick={actions.dismissDeleted}
          >
            <IconX size={14} />
          </button>
        </div>
      )}
    </>
  )
}

const Menu = ({ path, close, onRename }) => {
  const { duplicate, remove } = useFiles.getState()
  const frame = frameOf(path)
  const items = [
    frame && {
      label: 'Show on canvas',
      Icon: IconMagnifyingGlassFocus,
      act: () => useWorkspaceStore.getState().setFocusComponentName(frame),
    },
    { label: 'Rename', Icon: IconPencil, keys: 'F2', act: onRename },
    !path.endsWith('/') && {
      label: 'Duplicate',
      Icon: IconFiles,
      act: () => run(duplicate(path)),
    },
    {
      label: 'Copy path',
      Icon: IconCopy,
      act: () => run(navigator.clipboard.writeText(path)),
    },
    { label: 'Delete', Icon: IconTrash, act: () => run(remove(path)) },
  ].filter(Boolean)
  return (
    <div
      role="menu"
      className="w-[184px] rounded-[10px] bg-[#2c2c2c] p-1 shadow-[0_0_0_1px_#3a3a3a,0_12px_32px_-8px_rgba(0,0,0,0.7)]"
    >
      {items.map(({ label, Icon, keys, act }) => (
        <button
          key={label}
          role="menuitem"
          onClick={() => {
            close({ restoreFocus: label !== 'Rename' })
            act()
          }}
          className="flex h-7 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-neutral-200 outline-none hover:bg-white/[0.08] focus-visible:bg-white/[0.08]"
        >
          <Icon size={14} className="text-neutral-400" />
          <span className="flex-1">{label}</span>
          {keys && <span className="text-[11px] text-neutral-400">{keys}</span>}
        </button>
      ))}
    </div>
  )
}

export default function FilesPanel() {
  const isLoaded = useFiles((s) => s.paths !== null)
  // most likely a file is opened next
  useEffect(() => void import('./FileViewer.jsx'), [])
  return isLoaded ? <Tree /> : null
}
