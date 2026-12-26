// A frame has a placeholder (see app.css) until its component is on screen.
const setRendered = (frame) => frame.setAttribute('data-rendered', '')
const isFrame = (element) => element.matches?.('iframe.iframe-content')

// Before the canvas listens. It goes by the name of a component, so the same one
// elsewhere (expanded, or checked by an agent) would change its frame's size.
window.addEventListener('message', (event) => {
  const { type } = event.data ?? {}
  if (type !== 'component-size' && type !== 'component-failed') return
  const frame = [...document.querySelectorAll('iframe.iframe-content')].find(
    ({ contentWindow }) => contentWindow === event.source,
  )
  if (frame) setRendered(frame)
  else {
    event.stopImmediatePropagation()
    // null when the frame is gone already
    event.source?.frameElement?.dispatchEvent(new Event('rendered'))
  }
})

// a frame that never says so may still have something to show, like an error
document.addEventListener(
  'load',
  ({ target }) => {
    if (isFrame(target)) setTimeout(setRendered, 4000, target)
  },
  true,
)
