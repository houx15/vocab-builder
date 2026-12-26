import type { ReactElement } from 'react'

/**
 * Unified single-family rounded line icons (1.85 px stroke, subtle soft fills on primary glyphs).
 * Shared across teacher and pupil surfaces. No emoji anywhere.
 */
export type IconName =
  | 'home' | 'skip' | 'review' | 'book' | 'pin' | 'map' | 'star' | 'bulb' | 'check' | 'arrow-right' | 'arrow-left'
  | 'basket' | 'fire' | 'ear' | 'search' | 'mic' | 'stop' | 'headphones' | 'chat' | 'printer'
  | 'sparkle' | 'user' | 'logout' | 'think' | 'yes' | 'no' | 'play' | 'replay' | 'gift' | 'lock' | 'camera'
  | 'overview' | 'assign' | 'textbook' | 'students' | 'tasks' | 'selfstudy' | 'growth' | 'bank' | 'album'
  | 'mod-read' | 'mod-learn' | 'mod-dictate'
  | 'check-circle' | 'prog-circle' | 'empty-circle' | 'alert-dot' | 'photo-check'
  | 'leaf' | 'calendar' | 'share' | 'plus' | 'key' | 'speaker' | 'laurel' | 'trend-up' | 'upload' | 'clock' | 'lock-open'
  | 'bolt' | 'grad' | 'water' | 'close' | 'help'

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
  'arrow-right': <><path d="M5.5 12h13" /><path d="M13.5 7l5 5-5 5" /></>,
  'arrow-left': <><path d="M18.5 12h-13" /><path d="M10.5 7l-5 5 5 5" /></>,
  basket: <><path d="M3 10h18l-2 10H5z" /><path d="M8 10l3-6M16 10l-3-6" /><path d="M9 14v3M15 14v3M12 14v3" /></>,
  fire: <path d="M12 21c-4 0-6.5-2.6-6.5-6 0-3.5 3-5.5 3.5-9 2 1.3 3.2 3 3.4 5 .8-.8 1.3-2 1.4-3.2 2.3 1.6 4.7 4.2 4.7 7.2 0 3.4-2.5 6-6.5 6z" />,
  ear: <><path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-6 0" /><path d="M10 9.5a2 2 0 0 1 4 0c0 1.2-1.2 1.7-1.6 2.6" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><path d="M12 17.5V21" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />,
  headphones: <><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3.5" y="14" width="4.5" height="6.5" rx="2" /><rect x="16" y="14" width="4.5" height="6.5" rx="2" /></>,
  chat: <path d="M4 5.5h16v10H10l-4.5 4v-4H4z" />,
  printer: <><path d="M7 8V4.5h10V8" /><rect x="4.5" y="8" width="15" height="7.5" rx="2" fill="currentColor" fillOpacity=".1" /><path d="M7.5 13.5h9v6h-9v-6Z" fill="#fffdf8" /></>,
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

  // Unified redesign navigation & module icons
  overview: <><path d="M4 19h16" /><rect x="5.5" y="12" width="3.5" height="7" rx="1.2" fill="currentColor" fillOpacity=".14" /><rect x="10.25" y="8" width="3.5" height="11" rx="1.2" fill="currentColor" fillOpacity=".14" /><rect x="15" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" fillOpacity=".22" /></>,
  assign: <><rect x="5" y="4.5" width="14" height="16" rx="3" fill="currentColor" fillOpacity=".1" /><path d="M9 4.5a3 3 0 0 1 6 0" /><path d="M8.5 11.5h7M8.5 15.5h4.5" /><path d="M15.5 14.5l2 2 3-3.5" /></>,
  textbook: <><path d="M12 6.5C9.5 5 6.5 4.8 4 5.5v13c2.5-.7 5.5-.5 8 1 2.5-1.5 5.5-1.7 8-1v-13c-2.5-.7-5.5-.5-8 1Z" fill="currentColor" fillOpacity=".1" /><path d="M12 6.5v13" /></>,
  students: <><circle cx="9.5" cy="8.5" r="3" fill="currentColor" fillOpacity=".12" /><path d="M4.5 18.5c.6-3 2.5-4.5 5-4.5s4.4 1.5 5 4.5" /><circle cx="16.5" cy="9.5" r="2.2" /><path d="M16.5 14c2 0 3.3 1.1 3.8 3.5" /></>,
  tasks: <><path d="M6.5 4.5h11a2 2 0 0 1 2 2v13l-7.5-3.5L4.5 19.5v-13a2 2 0 0 1 2-2Z" fill="currentColor" fillOpacity=".12" /><path d="M9.5 10.5l1.8 1.8 3.5-3.8" /></>,
  selfstudy: <><circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity=".1" /><path d="M14.8 9.2l-1.5 4.3-4.1 1.3 1.5-4.3 4.1-1.3Z" fill="currentColor" fillOpacity=".22" /></>,
  growth: <><path d="M5 19.5h14" /><path d="M12 19.5v-8.5" /><path d="M12 13.5c-4.5 0-7-2.8-7-6.5 4.2 0 7 2.2 7 6.5Z" fill="currentColor" fillOpacity=".18" /><path d="M12 11c0-4 2.8-6.5 7-6.5 0 3.7-2.5 6.5-7 6.5Z" fill="currentColor" fillOpacity=".28" /></>,
  bank: <><rect x="4" y="6" width="16" height="13.5" rx="3" fill="currentColor" fillOpacity=".12" /><path d="M4 10.5h16" /><path d="M9.5 14.5h5" /><path d="M8.5 6V4.5a3.5 3.5 0 0 1 7 0V6" /></>,
  album: <><rect x="4.5" y="5" width="15" height="14" rx="2.8" fill="currentColor" fillOpacity=".1" /><circle cx="9.2" cy="10" r="1.4" fill="currentColor" stroke="none" /><path d="M5.5 16.5l4-3.8 2.8 2.6 2.2-2.1 4 3.3" /></>,
  bolt: <path d="M13 3.5L6.5 13h5l-1 7.5L17.5 11h-5l.5-7.5Z" fill="currentColor" fillOpacity=".2" />,
  grad: <><path d="M3.5 9.5L12 5l8.5 4.5L12 14 3.5 9.5Z" fill="currentColor" fillOpacity=".16" /><path d="M6.5 11.5v4.2c0 1.4 2.5 2.8 5.5 2.8s5.5-1.4 5.5-2.8v-4.2" /></>,
  water: <path d="M12 4.5s5.5 6 5.5 9.8a5.5 5.5 0 1 1-11 0c0-3.8 5.5-9.8 5.5-9.8Z" fill="currentColor" fillOpacity=".2" />,
  close: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  help: <><circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity=".08" /><path d="M9.6 9.4a2.4 2.4 0 1 1 3.4 2.2c-.7.3-1 .8-1 1.6" /><circle cx="12" cy="16.2" r=".9" fill="currentColor" stroke="none" /></>,
  'mod-read': <><path d="M12 7.5C9.8 6.2 7.2 6 5 6.6v11c2.2-.6 4.8-.4 7 .9 2.2-1.3 4.8-1.5 7-.9v-11c-2.2-.6-4.8-.4-7 .9Z" fill="currentColor" fillOpacity=".12" /><path d="M12 7.5v11" /><path d="M16.5 3.5c1.5.8 2.5 2 3 3.5" /></>,
  'mod-learn': <><rect x="4.5" y="6" width="12.5" height="14" rx="2.5" fill="currentColor" fillOpacity=".12" /><path d="M8.5 6V4.8A1.8 1.8 0 0 1 10.3 3h7.4a1.8 1.8 0 0 1 1.8 1.8v11.4a1.8 1.8 0 0 1-1.8 1.8H17" /><path d="M8 11.5h5.5M8 15h3.5" /></>,
  'mod-dictate': <><path d="M5 13v-1a7 7 0 0 1 14 0v1" /><rect x="4" y="13" width="3.5" height="5.5" rx="1.6" fill="currentColor" fillOpacity=".16" /><rect x="16.5" y="13" width="3.5" height="5.5" rx="1.6" fill="currentColor" fillOpacity=".16" /><path d="M10.5 18.5h3" /></>,
  'check-circle': <><circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity=".16" /><path d="M8.5 12.2l2.3 2.3 4.7-4.8" /></>,
  'prog-circle': <><circle cx="12" cy="12" r="8.5" strokeOpacity=".35" /><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" /><circle cx="12" cy="12" r="2.2" fill="currentColor" /></>,
  'empty-circle': <circle cx="12" cy="12" r="8" strokeDasharray="3 3" strokeOpacity=".6" />,
  'alert-dot': <><circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity=".15" /><path d="M12 8.2v4.6" /><circle cx="12" cy="15.8" r="1.1" fill="currentColor" stroke="none" /></>,
  'photo-check': <><rect x="4" y="5.5" width="16" height="13" rx="2.5" fill="currentColor" fillOpacity=".12" /><circle cx="12" cy="12" r="3" /><circle cx="16.5" cy="8.5" r="1" fill="currentColor" stroke="none" /></>,
  leaf: <><path d="M19.5 4.5C12 4.5 6.5 8.5 6 16.5c8-.5 13.5-5 13.5-12Z" fill="currentColor" fillOpacity=".22" /><path d="M5 19.5c2.5-3 6-6.5 10.5-9.5" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="2.8" fill="currentColor" fillOpacity=".08" /><path d="M4 10h16M8.5 3.5v3.5M15.5 3.5v3.5" /></>,
  share: <><path d="M12 4.5v10M8.2 8.2L12 4.5l3.8 3.7" /><path d="M5 14.5v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" /></>,
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  key: <><circle cx="8.5" cy="12" r="3.5" fill="currentColor" fillOpacity=".12" /><path d="M12 12h8M17.5 12v3M14.8 12v2.2" /></>,
  speaker: <><path d="M5.5 10v4h3.2l4.3 3.5V6.5L8.7 10H5.5Z" fill="currentColor" fillOpacity=".16" /><path d="M16 9.5a3.5 3.5 0 0 1 0 5M18.3 7.5a6.5 6.5 0 0 1 0 9" /></>,
  laurel: <><path d="M12 19v-3M8.5 19h7" /><path d="M7 5.5h10v4a5 5 0 0 1-10 0v-4Z" fill="currentColor" fillOpacity=".15" /><path d="M7 7H4.8a1.5 1.5 0 0 0 0 3H7M17 7h2.2a1.5 1.5 0 0 1 0 3H17" /></>,
  'trend-up': <><path d="M4.5 16.5l5-5 3.5 3.5 6.5-7" /><path d="M15 8h4.5v4.5" /></>,
  upload: <><path d="M12 15.5v-10M8.2 9.2L12 5.5l3.8 3.7" /><path d="M5 15.5v2.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.5" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  'lock-open': <><rect x="5" y="10.5" width="14" height="9.5" rx="2.5" fill="currentColor" fillOpacity=".12" /><path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 6.7-1.3" /></>,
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
