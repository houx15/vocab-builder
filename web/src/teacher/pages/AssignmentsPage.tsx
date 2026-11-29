import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { createAssignment, useAction, useAssignments, useClassDetail, useContentIndex, useTeacherBase } from '../data'
import { fmtDate, fmtDateTime, isPast, todayInputValue } from '../format'
import { Empty, Field, inputCls, LoadError, Modal, Notice, PageHeader, Panel, Spinner, StackBar, TButton } from '../ui'

export function AssignmentsPage() {
  const { classId = '' } = useParams()
  const base = useTeacherBase()
  const detailQ = useClassDetail(classId)
  const detail = detailQ.data
  const listQ = useAssignments(classId)
  const list = listQ.data?.items ?? []
  const [creating, setCreating] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  if (!detail) return detailQ.error ? <LoadError message={detailQ.error} /> : <Spinner />

  return (
    <>
      <PageHeader
        title="任务"
        subtitle={`${detail.class.name} · 布置的单元会显示在学生首页；学生也可以自己选择其他单元学习`}
        actions={
          <TButton variant="primary" onClick={() => setCreating(true)}>
            ＋ 布置任务
          </TButton>
        }
      />
      {flash && (
        <Notice tone="success" className="mb-4">
          {flash}
        </Notice>
      )}
      <Panel title="任务列表">
        {listQ.error && !listQ.data ? (
          <LoadError message={listQ.error} />
        ) : !listQ.data ? (
          <Spinner />
        ) : list.length === 0 ? (
          <Empty>还没有布置任务。</Empty>
        ) : (
          <ul>
            {list.map((a) => {
              const overdue = isPast(a.dueAt)
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-4 border-b border-ink/5 px-5 py-4 last:border-0">
                  <div className="min-w-48 flex-1">
                    <div className="font-display text-lg">{a.unitTitle ?? a.unitId}</div>
                    <div className="mt-0.5 text-sm text-ink-soft">
                      布置于 {fmtDate(a.createdAt)} · {a.dueAt ? <span className={overdue ? 'text-[#c2410c]' : ''}>截止 {fmtDateTime(a.dueAt)}{overdue ? '（已过期）' : ''}</span> : '不设截止时间'}
                    </div>
                  </div>
                  <div className="w-full sm:w-64">
                    <StackBar
                      parts={[
                        { value: a.counts.completed, color: 'var(--status-mastered)', label: '已完成' },
                        { value: a.counts.inProgress, color: 'var(--status-learning)', label: '进行中' },
                        { value: a.counts.notStarted, color: 'var(--status-not-started)', label: '未开始' },
                      ]}
                    />
                    <div className="mt-1.5 flex justify-between text-xs text-ink-soft">
                      <span>已完成 {a.counts.completed}</span>
                      <span>进行中 {a.counts.inProgress}</span>
                      <span>未开始 {a.counts.notStarted}</span>
                    </div>
                  </div>
                  <Link to={`${base}/classes/${classId}/data?unit=${encodeURIComponent(a.unitId)}`} className="btn inline-flex items-center bg-white px-4 text-sm">
                    查看数据
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
      {creating && (
        <CreateAssignmentDialog
          classId={classId}
          assignedUnitIds={new Set(list.map((a) => a.unitId))}
          onClose={() => setCreating(false)}
          onDone={(title) => {
            setCreating(false)
            setFlash(`已布置「${title}」。学生下次打开首页时就能看到。`)
          }}
        />
      )}
    </>
  )
}

function CreateAssignmentDialog({
  classId,
  assignedUnitIds,
  onClose,
  onDone,
}: {
  classId: string
  assignedUnitIds: ReadonlySet<string>
  onClose: () => void
  onDone: (unitTitle: string) => void
}) {
  const { data: idx, error } = useContentIndex(classId)
  const { busy, error: saveError, run } = useAction()
  const [unitId, setUnitId] = useState('')
  const [due, setDue] = useState('')
  const units = idx?.units ?? []
  const selected = units.find((u) => u.unit.id === unitId) ?? units.find((u) => !assignedUnitIds.has(u.unit.id))
  const books = [...new Map(units.map((u) => [u.book.id, u.book.name])).entries()]
  const minDate = todayInputValue()

  const publish = async () => {
    if (!selected || busy) return
    // Due date = end of the chosen local day.
    const dueAt = due ? new Date(`${due}T23:59:00`).toISOString() : null
    const r = await run(() => createAssignment(classId, { unitId: selected.unit.id, dueAt }))
    if (r) onDone(r.unitTitle ?? selected.unit.title)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="布置单元任务"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={!selected || busy} onClick={() => void publish()}>
            {busy ? '发布中…' : '发布'}
          </TButton>
        </>
      }
    >
      {!idx ? (
        error ? <p className="text-[#c2410c]">单元目录加载失败：{error}</p> : <Spinner />
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="单元">
            {(id) => (
              <select id={id} className={inputCls} value={selected?.unit.id ?? ''} onChange={(e) => setUnitId(e.target.value)}>
                {books.map(([bookId, bookName]) => (
                  <optgroup key={bookId} label={bookName}>
                    {units
                      .filter((u) => u.book.id === bookId)
                      .sort((a, b) => a.unit.order - b.unit.order)
                      .map((u) => (
                        <option key={u.unit.id} value={u.unit.id} disabled={assignedUnitIds.has(u.unit.id)}>
                          {u.unit.title}（{u.wordCount} 词）{assignedUnitIds.has(u.unit.id) ? ' · 已布置' : ''}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            )}
          </Field>
          {!selected && <Notice tone="warn">本教材的单元都已经布置给这个班了。</Notice>}
          <Field label="截止日期（可选）" hint="截止时间为当天 23:59；不填则不设截止时间">
            {(id) => (
              <div className="flex gap-2">
                <input id={id} type="date" min={minDate} className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
                {due && (
                  <TButton variant="quiet" onClick={() => setDue('')}>
                    清除
                  </TButton>
                )}
              </div>
            )}
          </Field>
          {saveError && <p className="text-sm text-[#c2410c]">{saveError}</p>}
          <p className="text-xs text-ink-soft">教材：{idx.textbook.name}</p>
        </div>
      )}
    </Modal>
  )
}
