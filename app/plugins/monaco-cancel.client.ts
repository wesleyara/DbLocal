// Monaco rejects superseded work (suggest / inline completion requests, a model disposed while a
// worker answers) with a `Canceled` error that nobody awaits, and sometimes rethrows it from a timer.
// It is not a failure: keep it out of the console and out of Nuxt's dev error overlay, which would
// otherwise cover the page and take the focus away from the editor.
const isCanceled = (reason: unknown): boolean => {
  const err = reason as { name?: string; message?: string } | null | undefined
  return err?.name === 'Canceled' && err.message === 'Canceled'
}

export default defineNuxtPlugin(() => {
  window.addEventListener(
    'unhandledrejection',
    (event) => {
      if (!isCanceled(event.reason)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true },
  )
  window.addEventListener(
    'error',
    (event) => {
      if (!isCanceled(event.error)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true },
  )
})
