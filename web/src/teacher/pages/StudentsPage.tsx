import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  CREDENTIAL_BATCH_TTL_MINUTES,
  createStudent,
  deleteStudent,
  errMessage,
  resetPassword,
  updateStudent,
  useAction,
  useClassDetail,
  useLatestBatch,
  useTeacherBase,
} from '../data'
import { fmtRelative, fmtTime } from '../format'
import type { Credential, Student } from '../types'
import { ConfirmDialog, Empty, Field, LoadError, Modal, Notice, PageHeader, Panel, Spinner, TButton, TextInput, tdCls, thCls } from '../ui'
import { ImportCsvDialog } from './ImportCsvDialog'
import { Icon } from '../../components/Icon'
import { ApiFailure } from '../../lib/api'

type PwMode = 'auto' | 'manual'

export function StudentsPage() {
  const { classId = '' } = useParams()
  const base = useTeacherBase()
  const nav = useNavigate()
  const detailQ = useClassDetail(classId)
  const detail = detailQ.data
  const latest = useLatestBatch(classId).data
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [renaming, setRenaming] = useState<Student | null>(null)
  const [resetting, setResetting] = useState<Student | null>(null)
  const [deleting, setDeleting] = useState<Student | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  if (!detail) return detailQ.error ? <LoadError message={detailQ.error} /> : <Spinner />
  const { class: cls, students } = detail
  const sheetUrl = (batchId: string) => `${base}/classes/${classId}/credentials/${batchId}`

  return (
    <>
      <PageHeader
        title={cls.name}
        subtitle={
          <>
            班级码 <span className="font-word tracking-widest text-ink">{cls.classCode}</span> · {students.length} 名学生 · 学生用「学号 + 密码」登录
          </>
        }
        actions={
          <>
            <TButton
              title="只有新添加、导入或重置密码的学生才能打印账号信息"
              onClick={() => nav(latest ? sheetUrl(latest.batchId) : `${base}/classes/${classId}/credentials`)}
            >
              <span className="inline-flex items-center gap-1"><Icon name="printer" size={18} />账号信息表</span>
            </TButton>
            <TButton onClick={() => setImporting(true)}>导入 CSV</TButton>
            <TButton variant="primary" onClick={() => setAdding(true)}>
              ＋ 添加学生
            </TButton>
          </>
        }
      />

      {latest && (
        <Notice tone="success" className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <span>
            最近一批账号信息（{latest.items.length} 人，{fmtTime(latest.createdAt)} 生成）可在 {fmtTime(latest.expiresAt)} 前查看和打印，之后只能重置密码。
          </span>
          <Link to={sheetUrl(latest.batchId)} className="font-display font-semibold underline underline-offset-4">
            打印账号信息表 →
          </Link>
        </Notice>
      )}
      {detailQ.error && <Notice tone="warn" className="mb-4">刷新学生列表失败：{detailQ.error}</Notice>}
      {flash && (
        <Notice className="mb-4 flex items-center justify-between gap-2">
          <span>{flash}</span>
          <TButton variant="quiet" onClick={() => setFlash(null)}>
            知道了
          </TButton>
        </Notice>
      )}

      <Panel title="学生列表">
        {students.length === 0 ? (
          <Empty>
            还没有学生。可以 <button className="font-display text-ink underline" onClick={() => setAdding(true)}>手动添加</button> 或{' '}
            <button className="font-display text-ink underline" onClick={() => setImporting(true)}>导入 CSV</button>。
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b-2 border-ink/10">
                <tr>
                  <th className={thCls}>学号</th>
                  <th className={thCls}>显示名</th>
                  <th className={thCls}>最近活跃</th>
                  <th className={`${thCls} text-right`}>操作</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.id} className="border-b border-ink/5 last:border-0 hover:bg-bg/60">
                    <td className={`${tdCls} font-word`}>{s.studentNumber}</td>
                    <td className={tdCls}>
                      <Link to={`${base}/classes/${classId}/students/${s.id}`} className="font-display text-base hover:underline">
                        {s.displayName}
                      </Link>
                    </td>
                    <td className={`${tdCls} text-ink-soft`}>{fmtRelative(s.lastActiveAt)}</td>
                    <td className={`${tdCls} text-right`}>
                      <div className="flex justify-end gap-0.5">
                        <TButton variant="quiet" onClick={() => nav(`${base}/classes/${classId}/students/${s.id}`)}>
                          学习详情
                        </TButton>
                        <TButton variant="quiet" onClick={() => setRenaming(s)}>
                          改名
                        </TButton>
                        <TButton variant="quiet" onClick={() => setResetting(s)}>
                          重置密码
                        </TButton>
                        <TButton variant="quiet" className="hover:!text-[#c2410c]" onClick={() => setDeleting(s)}>
                          删除
                        </TButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {adding && <AddStudentDialog classId={classId} onClose={() => setAdding(false)} sheetUrl={sheetUrl} />}
      {importing && (
        <ImportCsvDialog
          classId={classId}
          onClose={() => setImporting(false)}
          onImported={(batchId) => {
            setImporting(false)
            nav(sheetUrl(batchId))
          }}
        />
      )}
      {renaming && (
        <RenameDialog
          student={renaming}
          onClose={() => setRenaming(null)}
          onDone={(name) => {
            setFlash(`已将 ${renaming.displayName} 改名为 ${name}。`)
            setRenaming(null)
          }}
        />
      )}
      {resetting && <ResetPasswordDialog student={resetting} onClose={() => setResetting(null)} sheetUrl={sheetUrl} />}
      <ConfirmDialog
        open={!!deleting}
        danger
        title="删除学生"
        confirmLabel="确认删除"
        message={
          deleting && (
            <>
              确定删除 <b>{deleting.displayName}</b>（学号 {deleting.studentNumber}）吗？
              <ul className="mt-2 list-disc pl-5 text-sm text-ink-soft">
                <li>该学生将无法登录，并从班级列表和数据看板中消失；</li>
                <li>作答记录和录音按规定保留；</li>
                <li>删除后，这个学号可以重新分配给其他学生。</li>
              </ul>
            </>
          )
        }
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const s = deleting
          setDeleting(null)
          if (!s) return
          deleteStudent(s).then(
            () => setFlash(`已删除 ${s.displayName}。`),
            (e: unknown) => setFlash(`删除失败：${errMessage(e)}`),
          )
        }}
      />
    </>
  )
}

// ---------------------------------------------------------------- password helpers

function PasswordChoice({ mode, setMode, value, setValue }: { mode: PwMode; setMode: (m: PwMode) => void; value: string; setValue: (v: string) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm font-semibold">密码</legend>
      <div className="flex gap-2">
        {(['auto', 'manual'] as const).map((m) => (
          <label
            key={m}
            className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 px-3 font-display ${mode === m ? 'border-ink bg-sun' : 'border-ink/20 bg-white text-ink-soft'}`}
          >
            <input type="radio" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
            {m === 'auto' ? '自动生成' : '手动填写'}
          </label>
        ))}
      </div>
      {mode === 'manual' ? (
        <>
          <TextInput aria-label="密码" value={value} onChange={(e) => setValue(e.target.value.toLowerCase())} placeholder="4–64 位" className="font-word" />
          <p className="text-xs text-ink-soft">密码统一用小写字母，孩子登录时不用分大小写。</p>
        </>
      ) : (
        <p className="text-xs text-ink-soft">系统生成 4–6 位易读的字母数字组合（不含 l/1、o/0 等易混字符）。</p>
      )}
    </fieldset>
  )
}

function CredentialResult({ credential, note }: { credential: Credential; note?: string }) {
  return (
    <div className="rounded-2xl border-2 border-dashed border-ink/40 bg-bg p-4 text-center">
      <div className="font-display text-lg">{credential.displayName}</div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
        <div>
          <div className="text-ink-soft">学号</div>
          <div className="font-word text-xl font-bold">{credential.studentNumber}</div>
        </div>
        <div>
          <div className="text-ink-soft">密码{credential.generated ? '（自动生成）' : ''}</div>
          <div className="font-word text-xl font-bold tracking-wider">{credential.password}</div>
        </div>
      </div>
      <p className="mt-3 text-xs text-ink-soft">{note ?? `密码只在 ${CREDENTIAL_BATCH_TTL_MINUTES} 分钟内可以查看和打印，请及时告诉学生或打印卡片。`}</p>
    </div>
  )
}

// ---------------------------------------------------------------- dialogs

function AddStudentDialog({ classId, onClose, sheetUrl }: { classId: string; onClose: () => void; sheetUrl: (id: string) => string }) {
  const nav = useNavigate()
  const { busy, run } = useAction()
  const [sn, setSn] = useState('')
  const [name, setName] = useState('')
  const [mode, setMode] = useState<PwMode>('auto')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<{ field: 'sn' | 'name' | 'pw'; msg: string } | null>(null)
  const [result, setResult] = useState<{ credential: Credential; batchId: string } | null>(null)

  const submit = async () => {
    if (busy) return
    if (!sn.trim()) return setErr({ field: 'sn', msg: '请填写学号' })
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(sn.trim())) return setErr({ field: 'sn', msg: '学号只能包含字母、数字、- 和 _（不能有空格，最多 32 位）' })
    if (!name.trim()) return setErr({ field: 'name', msg: '请填写显示名' })
    if (mode === 'manual' && pw.length < 4) return setErr({ field: 'pw', msg: '密码至少 4 位' })
    setErr(null)
    const r = await run(() =>
      createStudent(classId, { studentNumber: sn.trim(), displayName: name.trim(), password: mode === 'manual' ? pw : undefined }).catch((e: unknown) => {
        const body = e instanceof ApiFailure ? e.body : undefined
        const fields = (body?.fieldErrors ?? []).map((f) => f.field).join(' ')
        const field = body?.code === 'student_number_taken' || /student_?number/i.test(fields) ? 'sn' : /display_?name/i.test(fields) ? 'name' : 'pw'
        setErr({ field, msg: errMessage(e) })
        throw e
      }),
    )
    if (r) setResult({ credential: r.credential, batchId: r.credentialBatchId })
  }
  const again = () => {
    setSn('')
    setName('')
    setPw('')
    setResult(null)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={result ? '学生已添加' : '添加学生'}
      footer={
        result ? (
          <>
            <TButton onClick={again}>继续添加</TButton>
            <TButton onClick={() => nav(sheetUrl(result.batchId))}><span className="inline-flex items-center gap-1"><Icon name="printer" size={18} />打印卡片</span></TButton>
            <TButton variant="primary" onClick={onClose}>
              完成
            </TButton>
          </>
        ) : (
          <>
            <TButton onClick={onClose}>取消</TButton>
            <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
              {busy ? '添加中…' : '添加'}
            </TButton>
          </>
        )
      }
    >
      {result ? (
        <CredentialResult credential={result.credential} />
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <Field label="学号" hint="全校唯一，学生用它登录（字母、数字、- 和 _）" error={err?.field === 'sn' ? err.msg : null}>
            {(id) => <TextInput id={id} value={sn} onChange={(e) => setSn(e.target.value)} placeholder="例如 20260209" className="font-word" />}
          </Field>
          <Field label="显示名" error={err?.field === 'name' ? err.msg : null}>
            {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 王小明" />}
          </Field>
          <PasswordChoice mode={mode} setMode={setMode} value={pw} setValue={setPw} />
          {err?.field === 'pw' && <p className="text-sm text-[#c2410c]">{err.msg}</p>}
          <button type="submit" hidden />
        </form>
      )}
    </Modal>
  )
}

function RenameDialog({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState(student.displayName)
  const { busy, error: err, setError: setErr, run } = useAction()
  const submit = async () => {
    if (busy) return
    if (!name.trim()) return setErr('请填写显示名')
    const r = await run(() => updateStudent(student, name.trim()))
    if (r) onDone(r.displayName)
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="修改显示名"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
            保存
          </TButton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label={`学号 ${student.studentNumber} 的显示名`} error={err}>
          {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </form>
    </Modal>
  )
}

function ResetPasswordDialog({ student, onClose, sheetUrl }: { student: Student; onClose: () => void; sheetUrl: (id: string) => string }) {
  const nav = useNavigate()
  const [mode, setMode] = useState<PwMode>('auto')
  const [pw, setPw] = useState('')
  const { busy, error: err, setError: setErr, run } = useAction()
  const [result, setResult] = useState<{ credential: Credential; batchId: string } | null>(null)
  const submit = async () => {
    if (busy) return
    if (mode === 'manual' && pw.length < 4) return setErr('密码至少 4 位')
    const r = await run(() => resetPassword(student, mode === 'manual' ? pw : undefined))
    if (r) setResult({ credential: r.credential, batchId: r.credentialBatchId })
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={result ? '密码已重置' : `重置 ${student.displayName} 的密码`}
      footer={
        result ? (
          <>
            <TButton onClick={() => nav(sheetUrl(result.batchId))}><span className="inline-flex items-center gap-1"><Icon name="printer" size={18} />打印卡片</span></TButton>
            <TButton variant="primary" onClick={onClose}>
              完成
            </TButton>
          </>
        ) : (
          <>
            <TButton onClick={onClose}>取消</TButton>
            <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
              重置密码
            </TButton>
          </>
        )
      }
    >
      {result ? (
        <CredentialResult credential={result.credential} />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-ink-soft">重置后旧密码立即失效，该学生在所有设备上都需要用新密码重新登录。</p>
          <PasswordChoice mode={mode} setMode={setMode} value={pw} setValue={setPw} />
          {err && <p className="text-sm text-[#c2410c]">{err}</p>}
        </div>
      )}
    </Modal>
  )
}
