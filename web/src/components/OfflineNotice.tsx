import { useSyncExternalStore } from 'react'
import { StudyArt } from './StudyArt'

function subscribe(notify: () => void) {
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  return () => {
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
  }
}

export function OfflineNotice() {
  const offline = useSyncExternalStore(subscribe, () => !navigator.onLine, () => false)
  return (
    <div role="status" className={offline ? 'pointer-events-none fixed bottom-3 left-3 z-50 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-2xl border-2 border-ink/20 bg-[#F5ECFF] px-3 py-1 text-ink shadow-sm' : 'sr-only'}>
      {offline && <>
        <StudyArt kind="offline" size={44} />
        <p>网络断开了，联网后可以继续加载新内容。</p>
      </>}
    </div>
  )
}
