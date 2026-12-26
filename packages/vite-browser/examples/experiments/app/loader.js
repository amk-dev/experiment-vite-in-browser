// The screen before the canvas is there. It is part of index.html, so it shows
// before any of the interface is loaded.
const element = document.querySelector('#loader')
const status = element.querySelector('[role=status]')
const steps = [...element.querySelectorAll('[data-step]')]

/** Moves on to a step. The ones before it are done. */
export function showStep(name, detail = '') {
  const index = steps.findIndex((step) => step.dataset.step === name)
  steps.forEach((step, i) => {
    step.dataset.state = i < index ? 'done' : i === index ? 'now' : 'next'
    step.querySelector('[data-detail]').textContent = i === index ? detail : ''
  })
  // screen readers hear of each step, not of each package
  const label = steps[index].querySelector('[data-label]').textContent
  if (status.textContent !== label) status.textContent = label
}

/** `startOver` deletes the saved canvas, in case that is what fails. */
export function showError(message, startOver) {
  element.hidden = false
  element.dataset.failed = ''
  element.querySelector('[role=alert]').textContent = message
  const button = element.querySelector('[data-start-over]')
  button.hidden = !startOver
  button.onclick = startOver
}

export function hideLoader() {
  element.hidden = true
}

element.querySelector('[data-retry]').onclick = () => location.reload()
