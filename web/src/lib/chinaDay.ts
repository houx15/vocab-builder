import { useEffect, useState } from 'react'
import { dateInTz } from '../teacher/taskFormat'

const CHINA_TZ = 'Asia/Shanghai'
const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export function chinaTodayYmd(now: Date = new Date()): string {
  return dateInTz(now, CHINA_TZ)
}

/**
 * Exact milliseconds until the next 00:00:00 in Asia/Shanghai (UTC+8, no DST),
 * plus a 500 ms buffer so Date.now() is safely inside the new day when the timer fires.
 */
export function msUntilNextChinaMidnight(now: Date = new Date()): number {
  const chinaMs = now.getTime() + CHINA_OFFSET_MS
  const intoDay = ((chinaMs % DAY_MS) + DAY_MS) % DAY_MS
  return DAY_MS - intoDay + 500
}

/**
 * Tracks the current YYYY-MM-DD in China time and automatically updates if the
 * page stays open across midnight or wakes up from sleep on a new day.
 */
export function useChinaToday(): string {
  const [today, setToday] = useState(() => chinaTodayYmd())

  useEffect(() => {
    let timer = 0
    const sync = () => {
      const next = chinaTodayYmd()
      setToday((cur) => (cur === next ? cur : next))
      window.clearTimeout(timer)
      timer = window.setTimeout(sync, msUntilNextChinaMidnight())
    }
    timer = window.setTimeout(sync, msUntilNextChinaMidnight())
    const onWake = () => {
      if (document.visibilityState === 'visible') sync()
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', sync)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', sync)
    }
  }, [])

  return today
}
