// Monaco rejects superseded work (suggest / inline completion requests) with a `Canceled` error that
// nobody awaits. It is not a failure: keep it out of the console and out of Nuxt's dev error overlay,
// which would otherwise take the focus away from the editor.
export default defineNuxtPlugin(() => {
  window.addEventListener(
    'unhandledrejection',
    (event) => {
      const reason = event.reason as { name?: string; message?: string } | undefined
      if (reason?.name === 'Canceled' && reason.message === 'Canceled') {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    },
    { capture: true },
  )
})
