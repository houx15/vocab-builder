import type { Schemas } from '../lib/api'

export type StudentDay = Schemas['DailyStudent']
export type Daily = Schemas['DailyDashboard']
export const filters = { all: '全部学生', present: '已签到', todo: '未完成', done: '已完成', none: '未布置' }
export type Filter = keyof typeof filters

export function statusOf(s: StudentDay) {
  if (!s.tasks.length) return 'none'
  return s.tasks.every(t => t.done) ? 'done' : 'todo'
}

export function visibleStudents(students: StudentDay[], filter: Filter, search: string) {
  const term = search.trim().toLowerCase()
  return students.filter(s => (
    (filter === 'all' || (filter === 'present' ? !!s.checkedInAt : statusOf(s) === filter))
    && (s.displayName.toLowerCase().includes(term) || s.studentNumber.toLowerCase().includes(term))
  )).sort((a, b) => Number(!!b.checkedInAt) - Number(!!a.checkedInAt)
    || Number(statusOf(b) === 'todo') - Number(statusOf(a) === 'todo')
    || a.displayName.localeCompare(b.displayName, 'zh-CN'))
}

export function timeLabel(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat('zh-CN', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
}

// Only offer a short listening check once work is finished. The teacher
// confirms it explicitly and may always choose a different activity.
export function nextStep(s: StudentDay, quizSize: number) {
  if (s.reviewRemaining || s.relearnCount) return 'review'
  if (s.tasks.some(t => !t.done)) return 'continue'
  if (s.laterTasks.length) return 'later'
  if (s.tasks.some(t => t.kind === 'dictation')) return 'rest'
  const afterUnit = s.tasks.some(t => t.kind === 'unit')
  if (quizSize && s.dictationEligible >= 5 && (afterUnit || !s.recommendation)) return 'dictate'
  if (!afterUnit && s.recommendation) return 'unit'
  return 'rest'
}
