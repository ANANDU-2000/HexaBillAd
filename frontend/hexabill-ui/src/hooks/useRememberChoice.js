import { useCallback } from 'react'
import { useAuth } from './useAuth'
import { readStored, scopeKey, writeStored } from '../utils/deviceMemory'

// Call from a chip or tab click. Empty values forget that part of the choice.
export function useRememberChoice (name) {
  const { user, impersonatedTenantId } = useAuth()
  return useCallback((patch) => {
    const key = scopeKey(user, name, impersonatedTenantId)
    writeStored(key, { ...readStored(key), ...patch })
  }, [user, name, impersonatedTenantId])
}
