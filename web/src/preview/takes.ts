import { useEffect, useMemo } from 'react'
import { useSession } from '../lib/session'

// Local replay cache only. The outbox owns accepted, fully replayed takes.
export function usePageTakes(scope: string) {
  const owner = useSession(s => s.student?.id)
  const { takes } = useMemo(() => ({ scope, owner, takes: new Map<string, Blob>() }), [scope, owner])
  useEffect(() => {
    const release = () => takes.clear()
    window.addEventListener('pagehide', release)
    return () => { window.removeEventListener('pagehide', release); release() }
  }, [takes])
  return takes
}
