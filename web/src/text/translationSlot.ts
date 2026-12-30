import { createContext } from 'react'

// A standalone text keeps its button inline. In a lesson the toolbar owns the space.
export const TranslationSlot = createContext<HTMLElement | null>(null)
