import { serverNow } from '../lib/serverClock'
import type { ContentIndex } from '../gen/content.zod'
import type { ModuleKey } from '../components/DesignPrimitives'
import type { TaskRecipient, TaskUnitInput } from './types'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** Local YYYY-MM-DD in a given IANA timezone (defaults to Asia/Shanghai). */
export function dateInTz(d: Date, tz = 'Asia/Shanghai'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function addDays(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + delta))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export function fmtTodayHeading(tz = 'Asia/Shanghai'): string {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: tz, month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(now)
  const m = parts.find((p) => p.type === 'month')?.value ?? ''
  const d = parts.find((p) => p.type === 'day')?.value ?? ''
  const w = parts.find((p) => p.type === 'weekday')?.value ?? ''
  return `${m} 月 ${d} 日 ${w}`
}

/** DueAt from the server is an exclusive upper bound (next day 00:00 in tz). Convert back to inclusive deadline display. */
export function fmtDue(dueAt: string | null | undefined, tz = 'Asia/Shanghai'): { text: string; short: string; urgent: boolean; past: boolean } {
  if (!dueAt) return { text: '不限截止', short: '不限', urgent: false, past: false }
  const endMs = Date.parse(dueAt)
  // Exclusive midnight -> 1 minute prior gives the actual local deadline day
  const inclusive = new Date(endMs - 60_000)
  const now = serverNow()
  const todayYmd = dateInTz(now, tz)
  const dueYmd = dateInTz(inclusive, tz)
  const [ty, tm, td] = todayYmd.split('-').map(Number)
  const [dy, dm, dd] = dueYmd.split('-').map(Number)
  const diffDays = Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(ty, tm - 1, td)) / 86_400_000)
  const wd = WEEKDAYS[new Date(Date.UTC(dy, dm - 1, dd)).getUTCDay()]
  const md = `${dm}月${dd}日`
  if (endMs <= now.getTime()) return { text: `已截止（${md}）`, short: '已截止', urgent: true, past: true }
  if (diffDays === 0) return { text: `今天截止（${md}）`, short: '今天截止', urgent: true, past: false }
  if (diffDays === 1) return { text: `明天截止（${md} ${wd}）`, short: '明天截止', urgent: true, past: false }
  return { text: `${md} ${wd}截止（剩 ${diffDays} 天）`, short: `剩 ${diffDays} 天`, urgent: false, past: false }
}

export function unitLabel(idx: ContentIndex | null | undefined, unitId: string): { title: string; bookName: string; wordCount: number } {
  const found = idx?.units.find((u) => u.unit.id === unitId)
  if (!found) return { title: unitId, bookName: '', wordCount: 0 }
  return { title: found.unit.title, bookName: found.book.name, wordCount: found.wordCount }
}

export function taskHeading(idx: ContentIndex | null | undefined, units: TaskUnitInput[]): { title: string; sub: string } {
  if (!units.length) return { title: '学习任务', sub: '' }
  const metas = units.map(u => unitLabel(idx, u.unitId))
  const first = metas[0]
  const totalWords = metas.reduce((n, u) => n + u.wordCount, 0)
  const title = units.length === 1 ? first.title : `${first.title} 等 ${units.length} 个单元`
  const parts = [totalWords ? `${totalWords} 词` : '', [...new Set(metas.map(u => u.bookName).filter(Boolean))].join('、')].filter(Boolean)
  return { title, sub: parts.join(' · ') }
}

export function uniqueModules(units: TaskUnitInput[]): ModuleKey[] {
  const order: ModuleKey[] = ['read', 'learn', 'dictate']
  const present = new Set<string>()
  for (const u of units) for (const m of u.modules) present.add(m)
  return order.filter((m) => present.has(m))
}

/** Task API accuracies are percentages, including values between zero and one. */
export function fmtPct(percent: number | null | undefined): string {
  return percent == null || !Number.isFinite(percent) ? '—' : `${Math.round(percent)}%`
}

export function rankingLabel(threshold?: number): string {
  return threshold ? `单元正确率榜（满 ${threshold} 人完成单元小测后可见）` : '单元正确率榜'
}

export function fmtMinutes(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '—'
  if (ms < 60_000) return '<1 分'
  return `${Math.round(ms / 60_000)} 分`
}

export function hasAnyActivity(r: TaskRecipient): boolean {
  if (r.items.every(i => i.started != null) && r.items.length) return r.items.some(i => i.started)
  if (r.summary?.readings?.some(a => a.heard)) return true
  if (r.stats.accuracy != null) return true
  if ((r.summary?.seconds ?? 0) > 0 || (r.summary?.newWords?.length ?? 0) > 0 || (r.summary?.reviewed ?? 0) > 0 || (r.summary?.readUnits ?? 0) > 0 || (r.summary?.dictationTotal ?? 0) > 0) {
    return true
  }
  return r.items.some((i) => !!i.completedAt || i.done > 0 || !!i.quizDone || (i.pendingMark?.length ?? 0) > 0)
}

export function elapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (!minutes) return rest + ' 秒'
  return rest ? minutes + '分' + rest + '秒' : minutes + ' 分钟'
}
