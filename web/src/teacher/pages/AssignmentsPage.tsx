import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAssignments, useTeacherBase } from '../data'
import { fmtDate, fmtDateTime, isPast } from '../format'
import { Empty, LoadError, Notice, PageHeader, Panel, Spinner, StackBar, TButton } from '../ui'
import { AssignDialog } from './AssignDialog'
import { BookTestsPanel } from './BookTests'

/** 布置任务: units assigned to the teacher's students, summarised per unit (spec 8.3). */
export function AssignmentsPage() {
  const base = useTeacherBase()
  const listQ = useAssignments()
  const list = listQ.data?.items ?? []
  const [assigning, setAssigning] = useState<{ unitId?: string } | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  return (
    <>
      <PageHeader
        title="布置任务"
        subtitle="选一个单元，勾选要布置的学生。布置的单元会显示在学生首页最上方；学生也可以自己学习其他单元。"
        actions={
          <TButton variant="primary" onClick={() => setAssigning({})}>
            ＋ 布置单元
          </TButton>
        }
      />
      {flash && (
        <Notice tone="success" className="mb-4 flex items-center justify-between gap-2">
          <span>{flash}</span>
          <TButton variant="quiet" onClick={() => setFlash(null)}>
            知道了
          </TButton>
        </Notice>
      )}
      <Panel title="已布置的单元">
        {listQ.error && !listQ.data ? (
          <LoadError message={listQ.error} />
        ) : !listQ.data ? (
          <Spinner />
        ) : list.length === 0 ? (
          <Empty>还没有布置任务。也可以在「教材内容」里先看看单元内容再布置。</Empty>
        ) : (
          <ul>
            {list.map((a) => {
              const futureDue = a.dueDates.filter((d) => !isPast(d))
              const dueText =
                a.dueDates.length === 0
                  ? '不设截止时间'
                  : a.dueDates.length === 1
                    ? `截止 ${fmtDateTime(a.dueDates[0])}${isPast(a.dueDates[0]) ? '（已过期）' : ''}`
                    : `${a.dueDates.length} 个截止时间，${futureDue.length ? `最近 ${fmtDateTime(futureDue[0])}` : '都已过期'}`
              return (
                <li key={a.unitId} className="flex flex-wrap items-center gap-4 border-b border-ink/5 px-5 py-4 last:border-0">
                  <div className="min-w-48 flex-1">
                    <div className="font-display text-lg">{a.unitTitle ?? a.unitId}</div>
                    <div className="mt-0.5 text-sm text-ink-soft">
                      {a.bookName ? `${a.bookName} · ` : ''}
                      {a.counts.total} 名学生 · 布置于 {fmtDate(a.firstAssignedAt)}
                      {fmtDate(a.lastAssignedAt) !== fmtDate(a.firstAssignedAt) ? `–${fmtDate(a.lastAssignedAt)}` : ''} · {dueText}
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
                  <div className="flex gap-2">
                    <TButton size="sm" onClick={() => setAssigning({ unitId: a.unitId })}>
                      再布置给…
                    </TButton>
                    <Link to={`${base}/data?unit=${encodeURIComponent(a.unitId)}`} className="btn inline-flex items-center bg-white px-3 text-sm !border-2">
                      查看数据
                    </Link>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>
      <div className="mt-6">
        <BookTestsPanel />
      </div>
      {assigning && (
        <AssignDialog
          initialUnitId={assigning.unitId}
          onClose={() => setAssigning(null)}
          onDone={(msg) => {
            setAssigning(null)
            setFlash(msg)
          }}
        />
      )}
    </>
  )
}
