import { useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { readStored, restoreSearch, scopeKey } from '../utils/deviceMemory'
import { localDateString } from '../utils/dateFormat'

// Reopens a list with the filter last chosen on this device. It puts the choice into the address before the
// page mounts, so the page reads it like any other link. An address that already asks for something wins.
export default function RememberedList ({ name, keys, children }) {
  const { user, impersonatedTenantId } = useAuth()
  const location = useLocation()
  const [pending, setPending] = useState(() => restoreSearch(location.search, readStored(scopeKey(user, name, impersonatedTenantId)), keys, localDateString()))

  if (pending && location.search !== pending) {
    return <Navigate to={{ pathname: location.pathname, search: pending }} state={location.state} replace />
  }
  if (pending) setPending('')
  return children
}
