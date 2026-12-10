import type { ReactElement } from 'react'

/**
 * Rounded line icons for interface controls.
 * Replaces emoji in the UI — product feedback: no emoji.
 */
export type IconName =
  | 'home' | 'skip' | 'review' | 'book' | 'pin' | 'map' | 'star' | 'bulb' | 'check' | 'arrow-right'
  | 'basket' | 'fire' | 'ear' | 'search' | 'mic' | 'stop' | 'headphones' | 'chat' | 'printer'
  | 'sparkle' | 'user' | 'logout' | 'think' | 'yes' | 'no' | 'play' | 'replay' | 'gift' | 'lock' | 'camera'

const P: Record<IconName, ReactElement> = {
  home: <><path d="M3.5 11 12 4l8.5 7" /><path d="M6 9.5V20h12V9.5" /><path d="M10 20v-5h4v5" /></>,
  skip: <><path d="M5 6l7 6-7 6z" /><path d="M13 6l7 6-7 6z" /></>,
  review: <><path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20 4v5h-5" /></>,
  book: <><path d="M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5V19c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z" /><path d="M12 6v13.5" /></>,
  pin: <><path d="M9 3h6l-1 6 3 3H7l3-3z" /><path d="M12 12v9" /></>,
  map: <><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" /><path d="M9 4v14M15 6v14" /></>,
  star: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z" fill="currentColor" />,
  bulb: <><path d="M9 17h6M10 20.5h4" /><path d="M8.5 14.5A6 6 0 1 1 15.5 14.5c-.8.7-1 1.4-1 2.5h-5c0-1.1-.2-1.8-1-2.5z" /></>,
  check: <path d="M4.5 12.5l4.5 4.5L19.5 6.5" />,
  'arrow-right': <><path d="M4 12h15" /><path d="M13 6l6 6-6 6" /></>,
  basket: <><path d="M3 10h18l-2 10H5z" /><path d="M8 10l3-6M16 10l-3-6" /><path d="M9 14v3M15 14v3M12 14v3" /></>,
  fire: <path d="M12 21c-4 0-6.5-2.6-6.5-6 0-3.5 3-5.5 3.5-9 2 1.3 3.2 3 3.4 5 .8-.8 1.3-2 1.4-3.2 2.3 1.6 4.7 4.2 4.7 7.2 0 3.4-2.5 6-6.5 6z" />,
  ear: <><path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-6 0" /><path d="M10 9.5a2 2 0 0 1 4 0c0 1.2-1.2 1.7-1.6 2.6" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5.5 5.5" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><path d="M12 17.5V21" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />,
  headphones: <><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3.5" y="14" width="4.5" height="6.5" rx="2" /><rect x="16" y="14" width="4.5" height="6.5" rx="2" /></>,
  chat: <path d="M4 5.5h16v10H10l-4.5 4v-4H4z" />,
  printer: <><path d="M7 9V3.5h10V9" /><rect x="3.5" y="9" width="17" height="8" rx="2" /><path d="M7 14h10v6.5H7z" /></>,
  sparkle: <path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z" fill="currentColor" />,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5.5 20v-2a6.5 6.5 0 0 1 13 0v2" /></>,
  logout: <><path d="M11 4H5v16h6m-1-8h10m-4-4 4 4-4 4" /></>,
  think: <><circle cx="12" cy="12" r="8.5" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.6" /><path d="M12 16.5v.2" /></>,
  yes: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14a4 4 0 0 0 7 0" /><path d="M9 9.5v.5M15 9.5v.5" /></>,
  no: <><circle cx="12" cy="12" r="8.5" /><path d="M9 15.5c1.8-1.2 4.2-1.2 6 0" /><path d="M9 9.5v.5M15 9.5v.5" /></>,
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" />,
  replay: <><path d="M4 12a8 8 0 1 0 2.6-5.9" /><path d="M4 4v5h5" /></>,
  gift: <><rect x="4" y="9" width="16" height="11" rx="1.5" /><path d="M3 9h18M12 9v11" /><path d="M12 9c-2-4-6-4-6-1.5S10 9 12 9c2 0 6-.5 6-1.5S14 5 12 9z" /></>,
  camera: <><path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>,
}

export function Icon({ name, size = 24, className = '', strokeWidth = 1.85 }: { name: IconName; size?: number; className?: string; strokeWidth?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`inline-block shrink-0 ${className}`}
      aria-hidden
    >
      {P[name]}
    </svg>
  )
}

/** Filled star used for rewards and the "correct" burst. */
export function StarShape({ size = 32, color = 'var(--sun)' }: { size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <path d="M12 2.5l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17l-5.6 2.9 1.1-6.3L2.9 9.2l6.3-.9z" fill={color} stroke="#9d702b" strokeWidth="1.15" strokeLinejoin="round" />
    </svg>
  )
}
