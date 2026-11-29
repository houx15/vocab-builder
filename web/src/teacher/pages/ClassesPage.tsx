import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { createClass, TEXTBOOKS, useAction, useClassList, useTeacherBase } from '../data'
import { fmtDateFull } from '../format'
import type { ClassSummary } from '../types'
import { Field, inputCls, LoadError, Modal, PageHeader, Spinner, TButton, TextInput } from '../ui'

export function ClassesPage() {
  const base = useTeacherBase()
  const q = useClassList()
  const classes = q.data?.items ?? []
  const textbooks = TEXTBOOKS
  const tbName = (id: string) => textbooks.find((t) => t.id === id)?.name ?? id
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<ClassSummary | null>(null)
  const nav = useNavigate()

  return (
    <>
      <PageHeader
        title="班级列表"
        subtitle={q.data ? `共 ${classes.length} 个班级` : undefined}
        actions={
          <TButton variant="primary" onClick={() => setCreating(true)}>
            ＋ 创建班级
          </TButton>
        }
      />
      {q.error && <LoadError message={q.error} />}
      {!q.data && q.loading && <Spinner />}
      {q.data && classes.length === 0 && <p className="py-10 text-center text-ink-soft">还没有班级，点右上角「创建班级」开始。</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {classes.map((c) => (
          <Link
            key={c.id}
            to={`${base}/classes/${c.id}/students`}
            className="group rounded-[18px] border-2 border-ink bg-card p-5 shadow-[0_3px_0_rgba(43,42,76,0.12)] transition-colors hover:bg-bg-deep/50"
          >
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-display text-xl font-semibold">{c.name}</h2>
              <span className="rounded-lg border-2 border-ink/20 bg-bg px-2 py-0.5 font-word text-sm tracking-[0.2em]" title="班级码（仅用于老师识别班级）">
                {c.classCode}
              </span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-y-1 text-sm">
              <dt className="text-ink-soft">学生</dt>
              <dd className="font-display text-base">{c.studentCount} 人</dd>
              <dt className="text-ink-soft">教材</dt>
              <dd>{tbName(c.textbookId)}</dd>
              <dt className="text-ink-soft">创建于</dt>
              <dd>{fmtDateFull(c.createdAt)}</dd>
            </dl>
            <div className="mt-4 text-sm font-display text-ink-soft group-hover:text-ink">进入班级 →</div>
          </Link>
        ))}
      </div>

      <CreateClassDialog
        open={creating}
        textbooks={textbooks}
        onClose={() => setCreating(false)}
        onCreated={(c) => {
          setCreating(false)
          setCreated(c)
        }}
      />
      <Modal
        open={!!created}
        onClose={() => setCreated(null)}
        title="班级已创建"
        footer={
          <>
            <TButton onClick={() => setCreated(null)}>留在列表</TButton>
            <TButton variant="primary" onClick={() => created && nav(`${base}/classes/${created.id}/students`)}>
              去添加学生
            </TButton>
          </>
        }
      >
        {created && (
          <div className="text-center">
            <p className="text-ink-soft">{created.name} 的班级码</p>
            <p className="my-3 font-word text-4xl font-bold tracking-[0.3em]">{created.classCode}</p>
            <p className="text-xs text-ink-soft">班级码只用于在教师端识别班级，学生登录不需要它（学生用学号 + 密码登录）。</p>
          </div>
        )}
      </Modal>
    </>
  )
}

function CreateClassDialog({
  open,
  textbooks,
  onClose,
  onCreated,
}: {
  open: boolean
  textbooks: Array<{ id: string; name: string }>
  onClose: () => void
  onCreated: (c: ClassSummary) => void
}) {
  const [name, setName] = useState('')
  const [textbookId, setTextbookId] = useState(textbooks[0]?.id ?? '')
  const { busy, error, setError, run } = useAction()
  const submit = async () => {
    if (busy) return
    if (!name.trim()) return setError('请输入班级名称')
    if (name.trim().length > 64) return setError('班级名称不超过 64 个字符')
    const c = await run(() => createClass({ name: name.trim(), textbookId: textbookId || textbooks[0]?.id || 'tb1' }))
    if (!c) return
    setName('')
    onCreated(c)
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="创建班级"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
            {busy ? '创建中…' : '创建'}
          </TButton>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label="班级名称" error={error}>
          {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 三年级（4）班" />}
        </Field>
        <Field label="教材版本">
          {(id) => (
            <select id={id} className={inputCls} value={textbookId} onChange={(e) => setTextbookId(e.target.value)}>
              {textbooks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <p className="text-xs text-ink-soft">创建后系统会生成 6 位班级码（不含 0/O、1/I/L 等易混淆字符）。</p>
      </form>
    </Modal>
  )
}
