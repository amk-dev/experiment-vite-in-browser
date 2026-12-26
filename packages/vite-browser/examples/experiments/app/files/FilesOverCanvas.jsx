// Files in Antidraw's window: the tree is a third side panel, and an open file
// takes the canvas's place. With no file open, or in another panel, there's the
// canvas. It stays as it is underneath, with its frames running.
import { lazy, Suspense, useEffect, useState } from 'react'
import { useWorkspaceStore } from '@/renderer/store/workspace'
import { useFiles } from '../../backend/project-files.js'

// the tree and the editor are large, and not needed to see the canvas
const FilesPanel = lazy(() => import('./FilesPanel.jsx'))
const FileViewer = lazy(() => import('./FileViewer.jsx'))

const useInFiles = () => useWorkspaceStore((s) => s.activeSidePanel === 'files')

/** Hidden, not unmounted: the folders stay open, and the search. */
export const FilesSidePanel = () => {
  const inFiles = useInFiles()
  const [wasShown, setWasShown] = useState(inFiles)
  if (inFiles && !wasShown) setWasShown(true)
  if (!wasShown) return null
  return (
    <div
      data-files
      className={inFiles ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}
    >
      <Suspense>
        <FilesPanel />
      </Suspense>
    </div>
  )
}

export const FilesOverCanvas = ({ children }) => {
  const inFiles = useInFiles()
  const isOpen = useFiles((s) => s.current !== null)
  const isViewing = inFiles && isOpen

  // Somebody, or an agent, asks to see a frame.
  useEffect(
    () =>
      useWorkspaceStore.subscribe((s, before) => {
        if (
          s.focusComponentName &&
          s.focusComponentName !== before.focusComponentName &&
          s.activeSidePanel === 'files' &&
          useFiles.getState().current
        )
          s.setActiveSidePanel('components')
      }),
    [],
  )

  return (
    <div className="relative flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1" inert={isViewing}>
        {children}
      </div>
      {isOpen && (
        <div
          data-files
          data-file-viewer={isViewing ? '' : undefined}
          className={
            isViewing
              ? 'absolute inset-0 z-50 flex flex-col border-l border-[#333] bg-[#282828]'
              : 'hidden'
          }
        >
          <Suspense>
            <FileViewer />
          </Suspense>
        </div>
      )}
    </div>
  )
}
