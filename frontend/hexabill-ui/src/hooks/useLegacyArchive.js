import { useEffect, useState } from 'react'
import api from '../services/api'
import { EMPTY_ARCHIVE, normalizeArchiveInfo } from '../utils/legacyArchive'

// One request per signed-in session/tenant; pages share the answer.
let cache = { key: null, promise: null }

function sessionKey () {
  if (typeof localStorage === 'undefined') return 'server'
  const host = typeof window !== 'undefined' ? window.location.hostname : ''
  return `${host}|${localStorage.getItem('token') || ''}`
}

export function loadLegacyArchive () {
  const key = sessionKey()
  if (cache.key !== key || !cache.promise) {
    cache = {
      key,
      promise: api
        .get('/legacy/archive-info', { silent: true })
        .then((res) => normalizeArchiveInfo(res?.data))
        .catch(() => ({ ...EMPTY_ARCHIVE })),
    }
  }
  return cache.promise
}

/** { archive, loading } for the signed-in tenant's imported history archive. */
export function useLegacyArchive () {
  const [state, setState] = useState({ archive: EMPTY_ARCHIVE, loading: true })
  useEffect(() => {
    let alive = true
    loadLegacyArchive().then((archive) => { if (alive) setState({ archive, loading: false }) })
    return () => { alive = false }
  }, [])
  return state
}

export default useLegacyArchive
