import { useMemo, useState } from 'react'
import { bookName, createAssignment, useAction, useContentIndex, useGroups, useStudents, useUnitDashboard } from '../data'
import { todayInputValue } from '../format'
import { UnitSelect } from '../pickers'
import type { AssignmentCreateResult } from '../types'
import { Field, inputCls, Modal, Spinner, TButton } from '../ui'

/**
 * 布置单元 (spec 8.3, decisions.md #66): pick a unit, tick students (shortcuts: a whole group, everyone
 * whose 当前册 is the unit's book, everyone), optional due date. Students who already have the unit are
 * skipped by the server; the result reports both counts.
 */
export function AssignDialog({
  initialUnitId,
  initialStudentIds,
  onClose,
  onDone,
}: {
  initialUnitId?: string
  initialStudentIds?: string[]
  onClose: () => void
  onDone: (msg: string) => void
}) {
  const idxQ = useContentIndex()
  const idx = idxQ.data
  const students = useStudents().data?.items
  const groups = useGroups().data?.items ?? []
  const { busy, error, run } = useAction()
  const [unitPick, setUnitPick] = useState(initialUnitId ?? '')
  const unitId = unitPick || idx?.units[0]?.unit.id || ''
  const unit = idx?.units.find((u) => u.unit.id === unitId)
  const dash = useUnitDashboard(unitId || null).data
  const assigned = useMemo(() => new Set((dash?.unitId === unitId ? dash.students : []).filter((s) => s.assigned).map((s) => s.studentId)), [dash, unitId])
  const [sel, setSel] = useState<Set<string>>(() => new Set(initialStudentIds ?? []))
  const [due, setDue] = useState('')
  const firstBook = idx?.units[0]?.book.id

  const toggle = (id: string) => setSel((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])))
  const add = (ids: string[]) => setSel((s) => new Set([...s, ...ids]))

  const publish = async () => {
    if (!unit || sel.size === 0 || busy) return
    // Due date = end of the chosen local day.
    const dueAt = due ? new Date(`${due}T23:59:00`).toISOString() : null
    const r: AssignmentCreateResult | undefined = await run(() => createAssignment({ unitId: unit.unit.id, studentIds: [...sel], dueAt }))
    if (!r) return
    const msg = `已把「${unit.unit.title}」布置给 ${r.created} 名学生${r.skipped ? `，${r.skipped} 名之前已经布置过，已跳过` : ''}${r.granted ? `；${r.granted} 名学生同时开通了《${unit.book.name}》` : ''}。学生下次打开首页时就能看到。`
    onDone(msg)
  }

  const sameBook = (students ?? []).filter((s) => (s.currentBookId ?? firstBook) === unit?.book.id)
  // assigning a unit of a book the student doesn't have grants the book (decisions.md #75)
  const needGrant = (students ?? []).filter((s) => sel.has(s.id) && unit && !s.books.some((b) => b.bookId === unit.book.id))

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="布置单元"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={!unit || sel.size === 0 || busy} onClick={() => void publish()}>
            {busy ? '布置中…' : sel.size ? `布置给 ${sel.size} 名学生` : '请选择学生'}
          </TButton>
        </>
      }
    >
      {!idx || !students ? (
        idxQ.error ? <p className="text-[#c2410c]">单元目录加载失败：{idxQ.error}</p> : <Spinner />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="单元">{(id) => <UnitSelect id={id} idx={idx} value={unitId} onChange={setUnitPick} />}</Field>
            <Field label="截止日期（可选）" hint="截止时间为当天 23:59；不填则不设截止时间">
              {(id) => (
                <div className="flex gap-2">
                  <input id={id} type="date" min={todayInputValue()} className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
                  {due && (
                    <TButton variant="quiet" onClick={() => setDue('')}>
                      清除
                    </TButton>
                  )}
                </div>
              )}
            </Field>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold">学生</span>
              <span className="text-ink-soft">快速选择：</span>
              {groups.map((g) => (
                <TButton key={g.id} size="sm" onClick={() => add(students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id))}>
                  {g.name}
                </TButton>
              ))}
              {unit && (
                <TButton size="sm" onClick={() => add(sameBook.map((s) => s.id))} disabled={sameBook.length === 0}>
                  当前册是{unit.book.name}的（{sameBook.length}）
                </TButton>
              )}
              <TButton size="sm" onClick={() => add(students.map((s) => s.id))}>
                全选
              </TButton>
              {sel.size > 0 && (
                <TButton size="sm" variant="ghost" onClick={() => setSel(new Set())}>
                  清空
                </TButton>
              )}
            </div>
            {students.length === 0 ? (
              <p className="rounded-xl bg-bg px-4 py-6 text-center text-ink-soft">还没有学生，请先在学生页添加。</p>
            ) : (
              <ul className="grid max-h-[42vh] gap-1.5 overflow-y-auto rounded-xl border-2 border-ink/10 p-2 sm:grid-cols-2">
                {students.map((s) => {
                  const on = sel.has(s.id)
                  return (
                    <li key={s.id}>
                      <label className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5 ${on ? 'bg-sun/30' : 'hover:bg-ink/5'}`}>
                        <input type="checkbox" className="h-5 w-5 accent-[var(--ink)]" checked={on} onChange={() => toggle(s.id)} aria-label={s.displayName} />
                        <span className="min-w-0 flex-1">
                          <span className="font-display">{s.displayName}</span>
                          <span className="ml-2 font-word text-xs text-ink-soft">{s.studentNumber}</span>
                          <span className="block text-xs text-ink-soft">
                            当前册：{bookName(idx, s.currentBookId)}
                            {unit && !s.books.some((b) => b.bookId === unit.book.id) && <span className="ml-1 text-[#b45309]">· 未开通{unit.book.name}</span>}
                          </span>
                        </span>
                        {assigned.has(s.id) && <span className="shrink-0 rounded-full bg-grass/20 px-2 py-0.5 text-xs">已布置</span>}
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="mt-2 text-xs text-ink-soft">已经布置过这个单元的学生会自动跳过（原来的截止时间不变）。学生也可以自己学习开通的册里的任何单元。</p>
          </div>
          {needGrant.length > 0 && unit && (
            <p className="rounded-xl bg-sun/25 px-4 py-2 text-sm" role="status">
              其中 {needGrant.length} 人还没有开通《{unit.book.name}》，发布后会一起开通（开通后一直有效）：{needGrant.map((s) => s.displayName).join('、')}
            </p>
          )}
          {error && <p className="text-sm text-[#c2410c]">{error}</p>}
        </div>
      )}
    </Modal>
  )
}
