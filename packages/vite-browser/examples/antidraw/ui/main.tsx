// Antidraw's workspace list and canvas, without the rest of the app.
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Canvas, type FrameLayout } from '@/renderer/canvas/Canvas'
import { ListRows, SORTERS } from '@/renderer/dashboard/LocalList'
import { listWorkspaces } from '@/renderer/lib/api'
import '@/renderer/index.css'

type SavedLayout = FrameLayout & { sized: boolean; autoHeight: boolean }
type OpenWorkspace = {
  url: string
  components: { name: string }[]
  layouts: SavedLayout[]
}
type Host = {
  fetch: typeof fetch
  openWorkspace(
    id: string,
    onStatus: (status: string) => void,
  ): Promise<OpenWorkspace | undefined>
  closeWorkspace(): Promise<unknown>
}
const top = window.parent as Window & { antidraw: Host }
const host = top.antidraw
window.fetch = host.fetch

// the address bar belongs to the page around this one
const getId = () => top.location.hash.slice(1) || null
const setId = (id: string | null) => {
  top.location.hash = id ?? ''
}

const useWorkspaces = () =>
  useQuery({
    queryKey: ['workspaces'],
    queryFn: async () => {
      const result = await listWorkspaces()
      if (result.isErr()) throw new Error(result.error.message)
      return result.value.sort(SORTERS.active)
    },
  })

const Message = ({ children }: { children: React.ReactNode }) => (
  <div className="grid h-full place-items-center whitespace-pre-wrap text-[14px] text-[#9B9B9B]">
    {children}
  </div>
)

const List = () => {
  const { data: workspaces, error } = useWorkspaces()
  if (error) return <Message>{error.message}</Message>
  if (!workspaces) return <Message>Loading…</Message>
  return (
    <main className="h-full overflow-y-auto bg-[#222222] font-sans antialiased">
      <div className="mx-auto max-w-[1040px] px-[clamp(32px,5vw,72px)] pb-16">
        <h1 className="pt-12 pb-6 text-[20px] font-medium text-[#E9E9E9]">
          Workspaces <span className="text-[#9B9B9B]">{workspaces.length}</span>
        </h1>
        {/* the menu of a row has nothing to offer here */}
        <div className="[&_[aria-label=More]]:hidden">
          <ListRows
            items={workspaces}
            selected={null}
            onSelect={setId}
            onOpen={(workspace) => setId(workspace.id)}
            onMenu={() => {}}
          />
        </div>
      </div>
    </main>
  )
}

/**
 * The canvas gives every frame the size that its component reports. Frames that
 * were resized by hand keep theirs, except for a height that follows the content.
 */
const useSavedSizes = (layouts: SavedLayout[] | undefined) =>
  useMemo(() => {
    const sized = new Map(
      layouts?.filter((l) => l.sized).map((l) => [l.componentName, l]),
    )
    const listener = (event: MessageEvent) => {
      const layout = sized.get(event.data?.componentName)
      if (event.data?.type !== 'component-size' || !layout || event.data.saved)
        return
      event.stopImmediatePropagation()
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: event.origin,
          data: {
            ...event.data,
            saved: true,
            width: layout.width,
            height: layout.autoHeight ? event.data.height : layout.height,
          },
        }),
      )
    }
    return listener
  }, [layouts])

// Every frame is a live page, often with videos. Hundreds of them at once can
// bring a computer to its knees, so the rest only start when asked to.
const FRAME_LIMIT = 24

/** The frames around the middle one, which are next to each other. */
const pickFrames = ({ components, layouts }: OpenWorkspace) => {
  const places = new Map(layouts.map((l) => [l.componentName, l]))
  const placed = components.flatMap((c) => places.get(c.name) ?? [])
  const middle = (values: number[]) =>
    values.sort((a, b) => a - b)[values.length >> 1] ?? 0
  const x = middle(placed.map((l) => l.x))
  const y = middle(placed.map((l) => l.y))
  const distance = ({ name }: { name: string }) => {
    const place = places.get(name)
    return place ? Math.hypot(place.x - x, place.y - y) : Infinity
  }
  return components
    .map((component) => ({ component, far: distance(component) }))
    .sort((a, b) => (a.far === b.far ? 0 : a.far - b.far))
    .slice(0, FRAME_LIMIT)
    .map(({ component }) => component)
}

const WorkspaceCanvas = ({
  workspace,
  all,
}: {
  workspace: OpenWorkspace
  all: boolean
}) => {
  const components = useMemo(
    () => (all ? workspace.components : pickFrames(workspace)),
    [workspace, all],
  )
  const listener = useSavedSizes(workspace.layouts)
  // before the canvas adds its own listener
  useState(() => window.addEventListener('message', listener))
  useEffect(
    () => () => window.removeEventListener('message', listener),
    [listener],
  )
  const frameUrl = useCallback(
    (name: string) =>
      `${workspace.url}preview?componentName=${encodeURIComponent(name)}`,
    [workspace.url],
  )
  if (!workspace.components.length)
    return <Message>This workspace has no frames.</Message>
  return (
    <ReactFlowProvider>
      {/* without onLayoutsChange nothing is saved */}
      <Canvas
        components={components}
        savedLayouts={workspace.layouts}
        frameUrl={frameUrl}
        onFullscreen={(url) => window.open(url, '_blank')}
        className="h-full"
      />
    </ReactFlowProvider>
  )
}

const Workspace = ({ id }: { id: string }) => {
  const name = useWorkspaces().data?.find((w) => w.id === id)?.name
  const [status, setStatus] = useState('Starting')
  const [workspace, setWorkspace] = useState<OpenWorkspace>()
  const [all, setAll] = useState(false)
  useEffect(() => {
    let current = true
    host
      .openWorkspace(id, (text) => current && setStatus(text))
      .then((opened) => current && setWorkspace(opened))
      .catch(
        (error: Error) =>
          current && setStatus(`Could not open it\n${error.message}`),
      )
    return () => {
      current = false
      void host.closeWorkspace()
    }
  }, [id])
  return (
    <main className="flex h-full flex-col bg-[#282828] font-sans antialiased">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-[#373737] bg-[#222222] px-3 text-[13.5px]">
        <button
          onClick={() => setId(null)}
          className="rounded-[8px] px-2.5 py-1 text-[#B2B2B2] hover:bg-[#313131] hover:text-[#EBEBEB]"
        >
          ← Workspaces
        </button>
        <span className="text-[#E9E9E9]">{name}</span>
        {workspace && (
          <span className="text-[#9B9B9B]">
            {all || workspace.components.length <= FRAME_LIMIT
              ? `${workspace.components.length} frames`
              : `${FRAME_LIMIT} of ${workspace.components.length} frames`}
          </span>
        )}
        {workspace && !all && workspace.components.length > FRAME_LIMIT && (
          <button
            onClick={() => setAll(true)}
            className="rounded-[8px] px-2.5 py-1 text-[#B2B2B2] hover:bg-[#313131] hover:text-[#EBEBEB]"
          >
            Load all
          </button>
        )}
      </header>
      <div className="relative min-h-0 flex-1">
        {workspace ? (
          <WorkspaceCanvas workspace={workspace} all={all} />
        ) : (
          <Message>{status}</Message>
        )}
      </div>
    </main>
  )
}

const App = () => {
  const [id, update] = useState(getId)
  useEffect(() => {
    const onChange = () => update(getId())
    top.addEventListener('hashchange', onChange)
    return () => top.removeEventListener('hashchange', onChange)
  }, [])
  return (
    <div className="fixed inset-0">
      {id ? <Workspace key={id} id={id} /> : <List />}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <App />
  </QueryClientProvider>,
)
