import type { ComponentProps } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

// A pushed pupil route records its parent in history state, which survives reload.
// A pasted URL has no such entry. Replace it instead of leaving the lesson behind.
export function usePupilBack(fallback = '/home') {
  const { state, search } = useLocation()
  const navigate = useNavigate()
  const from = state?.from
  const parent = from || new URLSearchParams(search).get('return')
  const to = typeof parent === 'string' && /^\/(?:home|books|unit|dictation)(?:[/?]|$)/.test(parent) ? parent : fallback
  const back = () => from === to ? navigate(-1) : navigate(to, { replace: true })
  return { back, to }
}

export function ReturnLink({ fallback, ...props }: Omit<ComponentProps<typeof Link>, 'to'> & { fallback?: string }) {
  const { back, to } = usePupilBack(fallback)
  return <Link {...props} to={to} replace onClick={event => {
    if (event.button || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    back()
  }} />
}
