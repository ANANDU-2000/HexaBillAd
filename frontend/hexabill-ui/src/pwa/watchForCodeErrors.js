import { reportClientError, isScreenCrash } from '../utils/errorReportBus.js'

/** Errors that no screen caught: thrown in an event handler or timer, or a promise nobody handled. */
export function watchForCodeErrors (target = window, later = (fn) => setTimeout(fn, 800)) {
  const file = (reason) => {
    // Failed requests are already filed with their page and server message.
    if (!reason || reason.isAxiosError || reason.config) return
    // A screen crash also reaches here first; wait a moment so the crash screen can claim it.
    later(() => {
      if (isScreenCrash(reason.message)) return
      reportClientError({ kind: 'code', message: `${reason.name || 'Error'}: ${reason.message || String(reason)}`, stack: reason.stack })
    })
  }
  target.addEventListener('error', (event) => file(event.error || (event.message ? { message: event.message } : null)))
  target.addEventListener('unhandledrejection', (event) => file(event.reason))
}
