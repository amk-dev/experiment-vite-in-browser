// A frame at the size of the page, over the canvas. In the desktop app this is
// a window of its own.
import { ExternalLink, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@/renderer/components/ui/dialog'

const button =
  'grid size-7 place-items-center rounded-lg text-neutral-400 outline-none hover:bg-white/[0.08] hover:text-neutral-100 focus-visible:bg-white/[0.08] focus-visible:text-neutral-100'

let show
/** Opens the frame with this address. */
export const expandFrame = (url) => show?.(url)

/** What is smaller than the page is in the middle of it, not in a corner. */
export function centre(frame) {
  const container = frame.contentDocument?.querySelector('#root > div')
  const component = container?.firstElementChild
  if (!component || component.offsetWidth >= frame.clientWidth) return
  Object.assign(container.style, {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'safe center',
    minHeight: '100vh',
  })
}

const ExpandedFrame = () => {
  const [open, setOpen] = useState(false)
  // stays while the dialog fades out
  const [url, setUrl] = useState(null)
  const [frame, setFrame] = useState(null)

  useEffect(() => {
    show = (next) => {
      setUrl(next)
      setOpen(true)
    }
    return () => {
      show = undefined
    }
  }, [])

  useEffect(() => {
    if (!frame) return
    // see frames.js
    const onRendered = () => centre(frame)
    frame.addEventListener('rendered', onRendered)
    return () => frame.removeEventListener('rendered', onRendered)
  }, [frame])

  const name = url && new URL(url).searchParams.get('componentName')
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex h-[calc(100dvh-48px)] w-[calc(100vw-48px)] max-w-none flex-col gap-0 overflow-hidden rounded-xl border-[#3a3a3a] bg-[#2c2c2c] p-0 font-sans sm:max-w-none"
      >
        <div className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-4">
          <DialogTitle className="mr-auto truncate text-[13px] font-medium text-neutral-200">
            {name}
          </DialogTitle>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            aria-label="Open in a new tab"
            title="Open in a new tab"
            className={button}
          >
            <ExternalLink size={15} strokeWidth={1.75} />
          </a>
          <DialogClose aria-label="Close" title="Close" className={button}>
            <XIcon size={16} strokeWidth={1.75} />
          </DialogClose>
        </div>
        <iframe
          ref={setFrame}
          src={url}
          title={name}
          className="min-h-0 w-full flex-1 border-0"
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
          allow="clipboard-read; clipboard-write; fullscreen"
          onLoad={({ currentTarget }) => {
            currentTarget.focus()
            // keys pressed in the frame do not reach the dialog
            currentTarget.contentWindow.addEventListener('keydown', (event) => {
              if (event.key === 'Escape' && !event.defaultPrevented)
                setOpen(false)
            })
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

export function mountExpandedFrame() {
  const root = document.createElement('div')
  document.body.append(root)
  createRoot(root).render(<ExpandedFrame />)
}
