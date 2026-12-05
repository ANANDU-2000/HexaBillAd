// UI-STATES: which state a list area shows. One rule for every list page:
// a failed load is never presented as "no data", and a refresh never blanks rows the user can already see.

/**
 * @param {{ loading?: boolean, error?: unknown, hasLoaded?: boolean, count?: number }} s
 *   loading   – a request is in flight
 *   error     – the latest request failed (truthy)
 *   hasLoaded – at least one request succeeded for the current filters
 *   count     – rows currently held
 * @returns {'initial'|'error'|'empty'|'rows'|'refreshing'}
 */
export function listViewState ({ loading = false, error = null, hasLoaded = false, count = 0 } = {}) {
  if (error) return count > 0 && hasLoaded ? 'rows' : 'error' // stale rows stay visible; the error shows above them
  if (count > 0) return loading ? 'refreshing' : 'rows'
  if (loading || !hasLoaded) return 'initial'
  return 'empty'
}

/** True when an inline error banner should sit above rows that are still shown (refresh failed). */
export const showStaleError = ({ error = null, hasLoaded = false, count = 0 } = {}) => !!error && hasLoaded && count > 0
