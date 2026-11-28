import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useAssignments, useClassDetail, useContentIndex, useDashboard, usePack, useTeacherBase } from '../data'
import { fmtDateTime, fmtDuration } from '../format'
import type { AssignmentCompletion } from '../types'
import { Empty, inputCls, PageHeader, Panel, Spinner, StackBar, UnitStatusPill, tdCls, thCls } from '../ui'
import { WordGridView } from './WordGridView'

export function DashboardPage() {
  const { classId = '' } = useParams()
  const base = useTeacherBase()
  const [params, setParams] = useSearchParams()
  const detail = useClassDetail(classId)
  const { data: idx } = useContentIndex()
  const assignments = useAssignments(classId).items
  const unitId = params.get('unit') ?? assignments[0]?.unitId ?? idx?.units[0]?.unit.id ?? null
  const { data: pack, error: packError } = usePack(unitId)
  const dash = useDashboard(classId, unitId, pack)

  if (!detail) return <Empty>找不到这个班级。</Empty>

  return (
    <>
      <PageHeader
        title="班级数据"
        subtitle={`${detail.class.name} · 数据更新于 ${fmtDateTime(dash.generatedAt)}`}
        actions={
          <label className="flex items-center gap-2 text-sm">
            <span className="whitespace-nowrap text-ink-soft">单元</span>
            <select className={`${inputCls} w-auto min-w-56`} value={unitId ?? ''} onChange={(e) => setParams({ unit: e.target.value }, { replace: true })}>
              {(idx?.units ?? []).map((u) => (
                <option key={u.unit.id} value={u.unit.id}>
                  {u.book.name} · {u.unit.title}
                </option>
              ))}
            </select>
          </label>
        }
      />

      <div className="flex flex-col gap-6">
        <Panel title="任务完成情况">
          {dash.assignments.length === 0 ? (
            <Empty>
              这个单元还没有布置给本班。
              <Link to={`${base}/classes/${classId}/assignments`} className="ml-1 font-display text-ink underline">
                去布置任务
              </Link>
            </Empty>
          ) : (
            dash.assignments.map((ac) => <CompletionTable key={ac.assignment.id} ac={ac} classId={classId} />)
          )}
        </Panel>

        <Panel title={`单词掌握情况${pack ? ` · ${pack.unit.title}` : ''}`}>
          {packError ? (
            <p className="px-5 py-8 text-center text-[#c2410c]">内容包加载失败：{packError}</p>
          ) : !pack || !dash.wordGrid ? (
            <Spinner />
          ) : (
            <>
              <WordGridView grid={dash.wordGrid} pack={pack} classId={classId} />
              <p className="border-t-2 border-ink/10 px-5 py-3 text-xs text-ink-soft">
                掌握比例 = 已掌握（含已毕业）÷ 全部；沉睡的词不计入。鼠标悬停或点按格子可以查看下次复习时间，点学生姓名查看学习详情。
              </p>
            </>
          )}
        </Panel>
      </div>
    </>
  )
}

function CompletionTable({ ac, classId }: { ac: AssignmentCompletion; classId: string }) {
  const base = useTeacherBase()
  const { assignment: a, students } = ac
  return (
    <div className="border-b-2 border-ink/10 last:border-0">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
        <div className="text-sm text-ink-soft">
          布置于 {fmtDateTime(a.createdAt)} · {a.dueAt ? `截止 ${fmtDateTime(a.dueAt)}` : '不设截止时间'}
        </div>
        <div className="flex min-w-60 flex-1 items-center gap-3">
          <StackBar
            className="max-w-72"
            parts={[
              { value: a.counts.completed, color: 'var(--status-mastered)', label: '已完成' },
              { value: a.counts.inProgress, color: 'var(--status-learning)', label: '进行中' },
              { value: a.counts.notStarted, color: 'var(--status-not-started)', label: '未开始' },
            ]}
          />
          <span className="whitespace-nowrap text-sm">
            <b className="font-display">{a.counts.completed}</b>/{a.counts.total} 已完成
          </span>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-sm">
          <thead className="border-y-2 border-ink/10 bg-bg/60">
            <tr>
              <th className={thCls}>学生</th>
              <th className={thCls}>状态</th>
              <th className={thCls}>开始时间</th>
              <th className={thCls}>完成时间</th>
              <th className={`${thCls} text-right`}>学习用时</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s) => (
              <tr key={s.studentId} className="border-b border-ink/5 last:border-0 hover:bg-bg/60">
                <td className={tdCls}>
                  <Link to={`${base}/classes/${classId}/students/${s.studentId}`} className="font-display text-base hover:underline">
                    {s.displayName}
                  </Link>
                  <span className="ml-2 font-word text-xs text-ink-soft">{s.studentNumber}</span>
                </td>
                <td className={tdCls}>
                  <UnitStatusPill status={s.status} />
                </td>
                <td className={`${tdCls} text-ink-soft`}>{fmtDateTime(s.startedAt)}</td>
                <td className={tdCls}>{fmtDateTime(s.completedAt)}</td>
                <td className={`${tdCls} text-right`}>{fmtDuration(s.timeSpentMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
