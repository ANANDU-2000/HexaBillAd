import axios from 'axios'

/**
 * True for a request the app aborted itself (AbortController signal, axios cancel token, superseded request).
 * Never true for a server response or a network failure. Such requests must not raise an error toast (UX-02).
 */
export function isCancelledRequest (error) {
  if (!error || error.response) return false
  return axios.isCancel(error) || error.code === 'ERR_CANCELED' || error.name === 'CanceledError' || error.name === 'AbortError'
}
