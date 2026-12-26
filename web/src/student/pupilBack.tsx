import type { ComponentProps } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

const ALLOWED_PUPIL_PATH = /^\/(?:home|books|growth|collection|unit|dictation)(?:\/|$)/

/**
 * Normalize and validate a pupil return path so traversal tricks (`..`, `%2e%2e`, backslashes,
 * protocol-relative `//`, or external schemes) can never escape pupil routes.
 */
export function safePupilReturn(raw: unknown, fallback = '/home'): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return fallback
  if (/%2e/i.test(trimmed)) return fallback
  try {
    const url = new URL(trimmed, 'https://local')
    if (url.origin !== 'https://local') return fallback
    let decoded = url.pathname
    for (let i = 0; i < 3; i++) {
      if (/%2e/i.test(decoded) || decoded.includes('\\')) return fallback
      if (decoded.split('/').some((seg) => seg === '.' || seg === '..')) return fallback
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      decoded = next
    }
    if (decoded.split('/').some((seg) => seg === '.' || seg === '..')) return fallback
    if (!ALLOWED_PUPIL_PATH.test(url.pathname)) return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}

// A pushed pupil route records its parent in history state, which survives reload.
// A pasted URL has no such entry. Replace it instead of leaving the lesson behind.
export function usePupilBack(fallback = '/home') {
  const { state, search } = useLocation()
  const navigate = useNavigate()
  const from = typeof state?.from === 'string' ? safePupilReturn(state.from, '') : ''
  const rawParent = from || new URLSearchParams(search).get('return')
  const to = safePupilReturn(rawParent, fallback)
  const back = () => (from && from === to ? navigate(-1) : navigate(to, { replace: true }))
  return { back, to }
}

export function ReturnLink({ fallback, ...props }: Omit<ComponentProps<typeof Link>, 'to'> & { fallback?: string }) {
  const { back, to } = usePupilBack(fallback)
  return (
    <Link
      {...props}
      to={to}
      replace
      onClick={(event) => {
        if (event.button || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        back()
      }}
    />
  )
}
