// The canvas listens for its keys on the document, and can't tell that somebody
// types in the tree or the editor: both are in a shadow root. Backspace there
// would delete the selected frame.
document.body.addEventListener('keydown', (event) => {
  const isViewing = document.querySelector('[data-file-viewer]')
  const isInFiles = event.target.closest?.('[data-files]')
  if (!isViewing && !isInFiles) return
  // folds the side panel, as everywhere
  const isFold = event.key === 'b' && (event.metaKey || event.ctrlKey)
  if (!isFold) event.stopPropagation()
})
