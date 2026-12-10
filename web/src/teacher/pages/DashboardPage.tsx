import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { bookName, deleteStudentAssignment, errMessage, useAssignments, useContentIndex, useGroups, useTeacherBase, useUnitDashboard } from '../data'
import { fmtDateTime, fmtDuration, isPast } from '../format'
import { UnitSelect } from '../pickers'
import type { UnitDashboard, UnitStudentStatus } from '../types'
import { ConfirmDialog, Empty, inputCls, LoadError, Notice, PageHeader, Panel, Spinner, StackBar, TButton, UnitStatusPill, tdCls, thCls } from '../ui'
import { AssignDialog } from './AssignDialog'
import { WordGridView } from './WordGridView'
import { BookDataView, dataView, DataViewTabs } from './BookDataView'

/** 数据: 按册 (decisions.md #75) or 按单元 (spec 8.4). */
export function DashboardPage() {
  const [params] = useSearchParams()
  return dataView(params) === 'book' ? <BookDataView /> : <UnitDataView />
}

/** 数据 · 按单元: one unit (+ optional group) → students who were assigned it or have started it (spec 8.4). */
function UnitDataView() {
  const base = useTeacherBase()
  const [params, setParams] = useSearchParams()
  const idxQ = useContentIndex()
  const idx = idxQ.data
  const assignQ = useAssignments()
  const groups = useGroups().data?.items ?? []
  const groupId = params.get('group') || null
  // Wait for assignments + catalog before picking a default unit, so we don't fetch twice.
  const ready = !!(assignQ.data || assignQ.error) && !!(idx || idxQ.error)
  const unitId = params.get('unit') ?? (ready ? (assignQ.data?.items[0]?.unitId ?? idx?.units[0]?.unit.id ?? null) : null)
  const unit = idx?.units.find((u) => u.unit.id === unitId)
  const dashQ = useUnitDashboard(unitId, groupId)
  const dash = dashQ.data
  const [assigning, setAssigning] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (unitId && !next.get('unit')) next.set('unit', unitId)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }

  return (
    <>
      <DataViewTabs />
      <PageHeader
        title="数据"
        subtitle={dash ? `${dash.bookName ? `${dash.bookName} · ` : ''}数据更新于 ${fmtDateTime(dash.generatedAt)}` : '选择一个单元，查看被布置或已经开始学的学生'}
        actions={
          <>
            <label className="flex items-center gap-2 text-sm">
              <span className="whitespace-nowrap text-ink-soft">单元</span>
              <UnitSelect idx={idx} value={unitId ?? ''} onChange={(v) => setParam('unit', v)} className="!w-auto min-w-56" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="whitespace-nowrap text-ink-soft">分组</span>
              <select className={`${inputCls} !w-auto min-w-36`} value={groupId ?? ''} onChange={(e) => setParam('group', e.target.value || null)}>
                <option value="">全部学生</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          </>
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
      {idxQ.error && <LoadError message={`单元目录加载失败：${idxQ.error}`} />}
      {dashQ.error && !dash ? (
        <LoadError message={dashQ.error} />
      ) : !dash ? (
        ready && !unitId ? <Empty>教材里还没有单元。</Empty> : <Spinner />
      ) : (
        <div className="flex flex-col gap-6">
          <Panel
            title={`学习情况${unit ? ` · ${unit.unit.title}` : ''}`}
            actions={
              <TButton size="sm" onClick={() => setAssigning(true)}>
                布置这个单元…
              </TButton>
            }
          >
            {dash.students.length === 0 ? (
              <Empty>
                {groupId ? '这个分组里' : ''}还没有学生被布置或开始学这个单元。
                <button type="button" onClick={() => setAssigning(true)} className="ml-1 font-display text-ink underline">
                  去布置
                </button>
              </Empty>
            ) : (
              <CompletionTable dash={dash} onMessage={setFlash} />
            )}
          </Panel>

          <Panel title="单词掌握情况">
            {dash.wordGrid.rows.length === 0 ? (
              <Empty>没有可显示的单词数据。</Empty>
            ) : (
              <>
                <WordGridView grid={dash.wordGrid} />
                <p className="border-t-2 border-ink/10 px-5 py-3 text-xs text-ink-soft">
                  掌握比例 = 已掌握（含已毕业）÷ 全部；沉睡的词不计入。鼠标悬停或点按格子查看状态，点学生姓名查看学习详情（含下次复习时间）。
                </p>
              </>
            )}
          </Panel>
        </div>
      )}
      {assigning && unitId && (
        <AssignDialog
          initialUnitId={unitId}
          onClose={() => setAssigning(false)}
          onDone={(msg) => {
            setAssigning(false)
            setFlash(msg)
          }}
        />
      )}
      <p className="mt-6 text-xs text-ink-soft">
        想看某个学生学过的所有单元？在 <Link to={`${base}/students`} className="underline">学生</Link> 页点学生姓名。
      </p>
    </>
  )
}

function CompletionTable({ dash, onMessage }: { dash: UnitDashboard; onMessage: (m: string) => void }) {
  const base = useTeacherBase()
  const idx = useContentIndex().data
  const c = dash.counts
  const [removing, setRemoving] = useState<UnitStudentStatus | null>(null)
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
        <div className="flex min-w-60 flex-1 items-center gap-3">
          <StackBar
            className="max-w-72"
            parts={[
              { value: c.completed, color: 'var(--status-mastered)', label: '已完成' },
              { value: c.inProgress, color: 'var(--status-learning)', label: '进行中' },
              { value: c.notStarted, color: 'var(--status-not-started)', label: '未开始' },
            ]}
          />
          <span className="whitespace-nowrap text-sm">
            <b className="font-display">{c.completed}</b>/{c.total} 已完成 · 进行中 {c.inProgress} · 未开始 {c.notStarted}
          </span>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="border-y-2 border-ink/10 bg-bg/60">
            <tr>
              <th className={thCls}>学生</th>
              <th className={thCls}>当前册</th>
              <th className={thCls}>任务</th>
              <th className={thCls}>状态</th>
              <th className={thCls}>开始时间</th>
              <th className={thCls}>完成时间</th>
              <th className={`${thCls} text-right`}>学习用时</th>
              <th className={thCls} />
            </tr>
          </thead>
          <tbody>
            {dash.students.map((s) => (
              <tr key={s.studentId} className="border-b border-ink/5 last:border-0 hover:bg-bg/60">
                <td className={tdCls}>
                  <Link to={`${base}/students/${s.studentId}`} className="font-display text-base hover:underline">
                    {s.displayName}
                  </Link>
                  <span className="ml-2 font-word text-xs text-ink-soft">{s.studentNumber}</span>
                </td>
                <td className={`${tdCls} text-ink-soft`}>{bookName(idx, s.currentBookId)}</td>
                <td className={tdCls}>
                  {s.assigned ? (
                    <span className={s.dueAt && isPast(s.dueAt) && s.status !== 'completed' ? 'text-[#c2410c]' : ''}>{s.dueAt ? `截止 ${fmtDateTime(s.dueAt)}` : '已布置'}</span>
                  ) : (
                    <span className="text-ink-soft">自己学的</span>
                  )}
                </td>
                <td className={tdCls}>
                  <UnitStatusPill status={s.status} />
                </td>
                <td className={`${tdCls} text-ink-soft`}>{fmtDateTime(s.startedAt)}</td>
                <td className={tdCls}>{fmtDateTime(s.completedAt)}</td>
                <td className={`${tdCls} text-right`}>{fmtDuration(s.timeSpentMs)}</td>
                <td className={`${tdCls} text-right`}>
                  {s.assigned && (
                    <TButton variant="quiet" className="hover:!text-[#c2410c]" onClick={() => setRemoving(s)}>
                      取消布置
                    </TButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={!!removing}
        title="取消布置"
        confirmLabel="取消布置"
        danger
        message={removing && <>不再把这个单元布置给 <b>{removing.displayName}</b>？学习进度和作答记录不受影响。</>}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const s = removing
          setRemoving(null)
          if (!s) return
          deleteStudentAssignment(s.studentId, dash.unitId).then(
            () => onMessage(`已取消给 ${s.displayName} 布置的这个单元。`),
            (e: unknown) => onMessage(`取消失败：${errMessage(e)}`),
          )
        }}
      />
    </div>
  )
}
