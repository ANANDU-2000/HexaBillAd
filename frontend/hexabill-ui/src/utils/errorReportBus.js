// Screens report problems through this, so they do not have to import the whole request layer.
// services/api.js plugs the real sender in when it loads.
let sink = null
const screenCrashes = new Set()

export function setErrorSink (fn) {
  sink = fn
}

export function reportClientError (details) {
  try {
    return sink ? sink(details) : false
  } catch {
    return false
  }
}

/** The crash screen calls this. The same problem also reaches the window handler, which must not file it again. */
export function claimScreenCrash (message) {
  screenCrashes.add(String(message))
  if (screenCrashes.size > 50) screenCrashes.delete(screenCrashes.values().next().value)
}

export function isScreenCrash (message) {
  return screenCrashes.has(String(message))
}
