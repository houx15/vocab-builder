import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { api, call, type Schemas } from '../../lib/api'
import { errMessage, useAction, useGroups, useStudents, useTeacherBase } from '../data'
import { paceLabel, scoreText, type Dictation } from '../dictation'
import { fmtDate, fmtDateTime, todayInputValue } from '../format'
import { Empty, Field, inputCls, LoadError, Modal, Notice, PageHeader, Panel, Spinner, TButton, TextInput } from '../ui'

const statusLabels = {
  submitted: { label: '待复核', color: 'bg-sun/65' },
  assigned: { label: '待交卷', color: 'bg-sky/30' },
  published: { label: '已发布', color: 'bg-grass/15' },
}

export function DictationListPage() {
  const base = useTeacherBase()
  const [items, setItems] = useState<Dictation[]>()
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [filter, setFilter] = useState<Dictation['status'] | 'all'>('all')

  useEffect(() => {
    let cancelled = false
    call(api.GET('/dictations')).then(
      (list) => { if (!cancelled) setItems(list.items) },
      (e) => { if (!cancelled) setError(errMessage(e)) },
    )
    return () => { cancelled = true }
  }, [version])

  const refresh = () => {
    setVersion((v) => v + 1)
    setError('')
    setItems(undefined)
  }

  const visible = items?.filter((d) => filter === 'all' || d.status === filter)
  return (
    <div className="[overflow-wrap:anywhere]">
      <PageHeader
        title="听写"
        subtitle="为每个学生挑选学过的词。学生交卷后，对照照片复核，再发布结果。"
        actions={
          <>
            <TButton variant="quiet" onClick={refresh} disabled={!items && !error}><Icon name="replay" size={16} />刷新</TButton>
            <TButton variant="primary" onClick={() => { setOpen(true); setMessage('') }}>布置听写</TButton>
          </>
        }
      />
      {message && <div role="status" className="mb-4"><Notice tone="success">{message}</Notice></div>}
      {error ? <LoadError message={error} onRetry={refresh} /> : !items ? <Spinner /> : !items.length ? (
        <Panel>
          <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
            <span className="mb-2 rounded-full bg-grass/10 p-4"><Icon name="headphones" size={34} /></span>
            <h2 className="font-display text-xl">还没有布置听写。</h2>
            <p className="text-sm text-ink-soft">点击「布置听写」，选择学生，先预览各自的词表。</p>
          </div>
        </Panel>
      ) : (
        <>
          <div role="group" aria-label="按状态筛选" className="mb-3 flex flex-wrap gap-2">
            {(['all', 'submitted', 'assigned', 'published'] as const).map((status) => (
              <button key={status} type="button" aria-pressed={filter === status} onClick={() => setFilter(status)}
                className="min-h-11 cursor-pointer rounded-xl border border-ink/15 bg-card px-3 font-display text-sm aria-pressed:border-grass aria-pressed:bg-grass aria-pressed:text-white">
                {status === 'all' ? '全部' : statusLabels[status].label}
                <span className="ml-2 tabular-nums">{status === 'all' ? items.length : items.filter((d) => d.status === status).length}</span>
              </button>
            ))}
          </div>
          <Panel>
            {!visible?.length ? <Empty>这里还没有听写记录。</Empty> : (
              <ul className="divide-y divide-ink/10">
                {visible.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                    <div className="min-w-0 flex-1 basis-56">
                      <h2 className="font-display text-lg">{d.title}</h2>
                      <p className="text-sm">{d.displayName} <span className="ml-1 font-word text-xs text-ink-soft">{d.studentNumber}</span></p>
                      <p className="mt-1 text-xs text-ink-soft">{fmtDateTime(d.createdAt)} 布置 · {d.words.length} 个词 · 速度{paceLabel[d.pace]}{d.dueAt && ` · 截止 ${fmtDateTime(d.dueAt)}`}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="text-sm sm:text-right">
                        <span className={`inline-block rounded-full px-3 py-1 font-display ${statusLabels[d.status].color}`}>{statusLabels[d.status].label}</span>
                        {d.status === 'published' && <p className="mt-1 font-display">{scoreText(d.verdicts)}</p>}
                        {d.status === 'submitted' && <span className="ml-2 text-ink-soft">{d.photoCount ? `${d.photoCount} 张照片` : '照片已过期'}</span>}
                      </div>
                      <Link to={`${base}/dictation/review/${d.id}`} className={`btn inline-flex items-center px-4 text-sm ${d.status === 'submitted' ? 'bg-grass text-white' : 'bg-white'}`}>
                        {d.status === 'submitted' && d.photoCount > 0 ? '去复核' : d.status === 'published' ? '查看结果' : '查看词表'}
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
      {open && <DictationAssignDialog onClose={() => setOpen(false)} onDone={(n) => {
        setOpen(false)
        setMessage(`已给 ${n} 名学生布置听写。`)
        setFilter('all')
        refresh()
      }} />}
    </div>
  )
}

export function DictationAssignDialog({ onClose, onDone, studentId, size }: {
  onClose: () => void; onDone: (n: number) => void; studentId?: string; size?: number
}) {
  const base = useTeacherBase()
  const studentsQ = useStudents()
  const students = studentsQ.data?.items
  const groups = useGroups().data?.items ?? []
  const [selected, setSelected] = useState<string[]>(studentId ? [studentId] : [])
  const [title, setTitle] = useState(() => fmtDate(new Date().toISOString()) + ' 听写')
  const [count, setCount] = useState(String(size ?? 20))
  const [due, setDue] = useState('')
  const [pace, setPace] = useState<Dictation['pace']>('normal')
  const [shuffle, setShuffle] = useState(true)
  const [preview, setPreview] = useState<Dictation[]>()
  const { busy, run, error, setError } = useAction()
  const empty = preview?.filter((d) => !d.words.length) ?? []

  const submit = async () => {
    if (busy) return
    if (!title.trim()) return setError('请填写听写标题。')
    if (!Number.isInteger(+count) || +count < 1 || +count > 50) return setError('每人最多几个词需要填 1 到 50 之间的整数。')
    if (selected.length > 100) return setError('每次最多选择 100 名学生，请分批布置。')
    const deadline = due ? new Date(`${due}T23:59:00`) : null
    if (deadline && !(deadline.getTime() > Date.now())) return setError('截止日期不能早于今天。')
    const body: Schemas['DictationCreate'] = {
      title: title.trim(), count: +count, pace, shuffle, studentIds: selected,
      dueAt: deadline?.toISOString(), preview: !preview,
    }
    const list = await run(() => call(api.POST('/dictations', { body })))
    if (!list) return
    if (!preview) setPreview(list.items)
    else onDone(list.items.length)
  }

  return (
    <Modal open wide title={preview ? '预览词表' : '布置听写'} onClose={() => { if (!busy) onClose() }}
      footer={
        <>
          {error && <p role="alert" className="w-full text-sm text-[#a33511]">{error}</p>}
          <TButton disabled={busy} onClick={() => { if (preview) { setPreview(undefined); setError(null) } else onClose() }}>
            {preview ? '返回修改' : '取消'}
          </TButton>
          <TButton variant="primary" disabled={!selected.length || busy || !!empty.length} onClick={() => void submit()}>
            {preview ? busy ? '布置中…' : `布置给 ${selected.length} 名学生` : busy ? '生成中…' : '预览词表'}
          </TButton>
        </>
      }
    >
      {preview ? (
        <div className="space-y-3 [overflow-wrap:anywhere]">
          <h3 className="font-display text-xl">{title}</h3>
          <p className="text-sm text-ink-soft">速度{paceLabel[pace]} · {due ? `截止 ${due} 23:59` : '不设截止日期'}{shuffle && ' · 布置时打乱顺序'}</p>
          {empty.length > 0 && <Notice tone="warn">有 {empty.length} 名学生目前没有可听写的词，可能还没开始学习，或最近已听写正确。请返回修改，取消勾选这些学生。</Notice>}
          {preview.map((d) => (
            <section key={d.studentId} className="rounded-xl border border-ink/15 p-3">
              <h4 className="mb-2 font-display">{d.displayName} <span className="text-xs text-ink-soft">{d.studentNumber}</span> · {d.words.length} 个词</h4>
              {d.words.length ? (
                <ol className="flex flex-wrap gap-2">
                  {d.words.map((w, i) => <li key={i} className="rounded-lg bg-grass/10 px-2.5 py-1"><span className="font-word">{w.text}</span> <span className="text-xs text-ink-soft">{w.zh}</span></li>)}
                </ol>
              ) : <p className="text-sm text-[#a33511]">还没有可听写的词</p>}
            </section>
          ))}
        </div>
      ) : !students ? studentsQ.error ? <LoadError message={studentsQ.error} /> : <Spinner /> : !students.length ? (
        <Empty>还没有学生。<Link to={`${base}/students`} className="underline">去添加学生</Link></Empty>
      ) : (
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="听写标题">{(id) => <TextInput id={id} maxLength={64} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
            <Field label="截止日期（可选）" hint="截止到所选日期的 23:59">{(id) => <input id={id} className={`${inputCls} min-w-0`} type="date" min={todayInputValue()} value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
            <Field label="每人最多几个词" hint="在当前教材所有已开通的册中，挑选学过的词。最近 7 天听写正确的词会跳过，词数不足时按实际数量布置。">
              {(id) => <input id={id} className={inputCls} type="number" min={1} max={50} value={count} onChange={(e) => setCount(e.target.value)} />}
            </Field>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="速度">{(id) => (
                <select id={id} className={inputCls} value={pace} onChange={(e) => setPace(e.target.value as Dictation['pace'])}>
                  <option value="slow">慢（15 秒）</option>
                  <option value="normal">中（10 秒）</option>
                  <option value="fast">快（6 秒）</option>
                </select>
              )}</Field>
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />打乱顺序</label>
            </div>
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <strong>已选 {selected.length} 名学生</strong>
              {groups.map((g) => (
                <TButton key={g.id} size="sm" disabled={!g.memberCount} className="max-w-full !whitespace-normal [overflow-wrap:anywhere]" onClick={() => setSelected([...new Set([...selected, ...students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id)])])}>{g.name}</TButton>
              ))}
              <TButton size="sm" onClick={() => setSelected(students.map((s) => s.id))}>全选</TButton>
              <TButton variant="quiet" disabled={!selected.length} onClick={() => setSelected([])}>清空</TButton>
            </div>
            <ul className="grid max-h-[32vh] gap-1.5 overflow-y-auto rounded-xl border border-ink/15 p-2 sm:grid-cols-2">
              {students.map((s) => (
                <li key={s.id}>
                  <label className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 ${selected.includes(s.id) ? 'bg-sun/30' : 'hover:bg-ink/5'}`}>
                    <input type="checkbox" className="h-5 w-5 shrink-0 accent-[var(--ink)]" aria-label={s.displayName}
                      checked={selected.includes(s.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, s.id] : selected.filter((id) => id !== s.id))} />
                    <span className="[overflow-wrap:anywhere]">{s.displayName} <span className="font-word text-xs text-ink-soft">{s.studentNumber}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </fieldset>
      )}
    </Modal>
  )
}
