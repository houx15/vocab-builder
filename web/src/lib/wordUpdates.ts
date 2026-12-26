import type { Schemas } from './api'

export const wordListeners = new Set<(states: Schemas['WordState'][]) => void>()
export function onWordStates(fn: Parameters<typeof wordListeners.add>[0]) {
  wordListeners.add(fn)
  return () => wordListeners.delete(fn)
}
