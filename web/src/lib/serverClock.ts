// Anchor deadlines to the API response, even on devices with an incorrect clock.
let offsetMs = 0
export function syncServerClock(date: string | null) {
  if (!date) return
  const stamp = Date.parse(date)
  if (Number.isFinite(stamp)) offsetMs = stamp - Date.now()
}
export const serverNow = () => new Date(Date.now() + offsetMs)
