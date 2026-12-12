import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  bookName,
  booksOf,
  createGroup,
  createStudent,
  CREDENTIAL_BATCH_TTL_MINUTES,
  deleteGroup,
  deleteStudent,
  errMessage,
  grantBooks,
  renameGroup,
  resetPassword,
  setStudentsBook,
  updateGroupMembers,
  updateStudent,
  useAction,
  useContentIndex,
  useGroups,
  useLatestBatch,
  useStudents,
  useTeacherBase,
} from '../data'
import { fmtRelative, fmtTime } from '../format'
import { BookChips, BookTags, GroupChips, GroupTags } from '../pickers'
import type { Credential, Group, Student } from '../types'
import { ConfirmDialog, Empty, Field, inputCls, LoadError, Modal, Notice, PageHeader, Panel, Spinner, TButton, TextInput, tdCls, thCls } from '../ui'
import { AssignDialog } from './AssignDialog'
import { ImportCsvDialog } from './ImportCsvDialog'
import { Icon } from '../../components/Icon'
import { ApiFailure } from '../../lib/api'

type PwMode = 'auto' | 'manual'

/**
 * 学生 (spec 8.2, decisions.md #66): the teacher's own students, optional groups as filter chips,
 * checkboxes with bulk actions (设为某册, 加入组 / 移出组, 布置单元).
 */
export function StudentsPage() {
  const base = useTeacherBase()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const groupId = params.get('group') || null
  const groupsQ = useGroups()
  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])
  const group = groups.find((g) => g.id === groupId) ?? null
  const allQ = useStudents()
  const listQ = useStudents(groupId)
  const idx = useContentIndex().data
  const latest = useLatestBatch().data
  const latestCount = useMemo(() => {
    if (!latest || !allQ.data) return 0
    const active = new Set(allQ.data.items.map((s) => s.id))
    return latest.items.filter((c) => active.has(c.studentId)).length
  }, [latest, allQ.data])
  const students = listQ.data?.items
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [renaming, setRenaming] = useState<Student | null>(null)
  const [resetting, setResetting] = useState<Student | null>(null)
  const [deleting, setDeleting] = useState<Student | null>(null)
  const [eraseAll, setEraseAll] = useState(false)
  const [groupDialog, setGroupDialog] = useState<{ group: Group | null } | null>(null)
  const [deletingGroup, setDeletingGroup] = useState<Group | null>(null)
  const [assigning, setAssigning] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const sheetUrl = (batchId: string) => `${base}/credentials/${batchId}`

  // selection only ever contains visible students
  const visible = new Set((students ?? []).map((s) => s.id))
  const selected = [...sel].filter((id) => visible.has(id))
  const allChecked = !!students?.length && selected.length === students.length
  const toggle = (id: string) => setSel((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])))
  const pickGroup = (id: string | null) => {
    setSel(new Set())
    setParams(id ? { group: id } : {}, { replace: true })
  }
  const bulk = (label: string, fn: () => Promise<unknown>) =>
    fn().then(
      () => setFlash(label),
      (e: unknown) => setFlash(`操作失败：${errMessage(e)}`),
    )

  return (
    <>
      <PageHeader
        title="学生"
        subtitle={<>{allQ.data ? `共 ${allQ.data.items.length} 名学生 · ` : ''}学生用「学号 + 密码」登录</>}
        actions={
          <>
            <TButton title="只有新添加、导入或重置密码的学生才能打印账号信息" onClick={() => nav(latest ? sheetUrl(latest.batchId) : `${base}/credentials`)}>
              <span className="inline-flex items-center gap-1">
                <Icon name="printer" size={18} />
                账号信息表
              </span>
            </TButton>
            <TButton onClick={() => setImporting(true)}>导入 CSV</TButton>
            <TButton variant="primary" onClick={() => setAdding(true)}>
              ＋ 添加学生
            </TButton>
          </>
        }
      />

      {latest && latestCount > 0 && (
        <Notice tone="success" className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <span>
            最近一批账号信息（{latestCount} 人，{fmtTime(latest.createdAt)} 生成）可在 {fmtTime(latest.expiresAt)} 前查看和打印，之后只能重置密码。
          </span>
          <Link to={sheetUrl(latest.batchId)} className="font-display font-semibold underline underline-offset-4">
            打印账号信息表 →
          </Link>
        </Notice>
      )}
      {listQ.error && listQ.data && <Notice tone="warn" className="mb-4">刷新学生列表失败：{listQ.error}</Notice>}
      {flash && (
        <Notice className="mb-4 flex items-center justify-between gap-2">
          <span>{flash}</span>
          <TButton variant="quiet" onClick={() => setFlash(null)}>
            知道了
          </TButton>
        </Notice>
      )}

      {/* group filter chips */}
      <div className="mb-4 flex flex-wrap items-center gap-2" role="toolbar" aria-label="分组">
        <GroupChip active={!groupId} onClick={() => pickGroup(null)} label="全部" count={allQ.data?.items.length} />
        {groups.map((g) => (
          <GroupChip key={g.id} active={groupId === g.id} onClick={() => pickGroup(g.id)} label={g.name} count={g.memberCount} />
        ))}
        <TButton variant="quiet" onClick={() => setGroupDialog({ group: null })}>
          ＋ 新建分组
        </TButton>
        {group && (
          <>
            <span className="mx-1 h-6 w-px bg-ink/15" />
            <TButton variant="quiet" onClick={() => setGroupDialog({ group })}>
              重命名分组
            </TButton>
            <TButton variant="quiet" className="hover:!text-[#c2410c]" onClick={() => setDeletingGroup(group)}>
              删除分组
            </TButton>
          </>
        )}
      </div>

      {selected.length > 0 && (
        <BulkBar
          count={selected.length}
          groups={groups}
          currentGroup={group}
          books={booksOf(idx)}
          onClear={() => setSel(new Set())}
          onSetBook={(bookId) =>
            setStudentsBook(selected, bookId).then(
              (r) => setFlash(`已把 ${r.updated} 名学生的当前册设为${bookName(idx, bookId)}${r.granted ? `（其中 ${r.granted} 人同时开通了这一册）` : ''}。`),
              (e: unknown) => setFlash(`操作失败：${errMessage(e)}`),
            )
          }
          onGrant={(bookId) =>
            grantBooks(selected, [bookId]).then(
              (r) => setFlash(`已给 ${r.granted} 名学生开通《${bookName(idx, bookId)}》${r.skipped ? `，${r.skipped} 名之前已经开通` : ''}。开通后一直有效。`),
              (e: unknown) => setFlash(`操作失败：${errMessage(e)}`),
            )
          }
          onAddToGroup={(g) => bulk(`已把 ${selected.length} 名学生加入「${g.name}」。`, () => updateGroupMembers(g.id, { add: selected }))}
          onRemoveFromGroup={(g) =>
            bulk(`已把 ${selected.length} 名学生移出「${g.name}」。`, () => updateGroupMembers(g.id, { remove: selected }).then(() => setSel(new Set())))
          }
          onAssign={() => setAssigning(true)}
        />
      )}

      <Panel title={group ? `分组：${group.name}` : '学生列表'}>
        {!students ? (
          listQ.error ? <LoadError message={listQ.error} /> : <Spinner />
        ) : students.length === 0 ? (
          group ? (
            <Empty>这个分组还没有学生。在「全部」里勾选学生，再点「加入组」。</Empty>
          ) : (
            <Empty>
              还没有学生。可以 <button className="font-display text-ink underline" onClick={() => setAdding(true)}>手动添加</button> 或{' '}
              <button className="font-display text-ink underline" onClick={() => setImporting(true)}>导入 CSV</button>。
            </Empty>
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-sm max-xl:[&_td]:px-2 max-xl:[&_th]:px-2">
              <thead className="border-b-2 border-ink/10">
                <tr>
                  <th className={`${thCls} w-10`}>
                    <input
                      type="checkbox"
                      aria-label="全选"
                      className="h-5 w-5 accent-[var(--ink)]"
                      checked={allChecked}
                      onChange={() => setSel(allChecked ? new Set() : new Set(students.map((s) => s.id)))}
                    />
                  </th>
                  <th className={thCls}>姓名</th>
                  <th className={thCls}>学号</th>
                  <th className={thCls} title="黄色 = 当前册">已开通的册</th>
                  <th className={thCls}>分组</th>
                  <th className={thCls}>最近活跃</th>
                  <th className={`${thCls} text-right`}>操作</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.id} className={`border-b border-ink/5 last:border-0 ${sel.has(s.id) ? 'bg-sun/15' : 'hover:bg-bg/60'}`}>
                    <td className={tdCls}>
                      <input type="checkbox" aria-label={`选择 ${s.displayName}`} className="h-5 w-5 accent-[var(--ink)]" checked={sel.has(s.id)} onChange={() => toggle(s.id)} />
                    </td>
                    <td className={`${tdCls} [overflow-wrap:anywhere]`}>
                      <Link to={`${base}/students/${s.id}`} className="font-display text-base hover:underline">
                        {s.displayName}
                      </Link>
                    </td>
                    <td className={`${tdCls} max-w-48 break-all font-word`}>{s.studentNumber}</td>
                    <td className={tdCls}>
                      <BookTags idx={idx} ids={s.books.map((b) => b.bookId)} current={effectiveBookOf(idx, s)} />
                    </td>
                    <td className={tdCls}>
                      <GroupTags groups={groups} ids={s.groupIds} />
                    </td>
                    <td className={`${tdCls} text-ink-soft`}>{fmtRelative(s.lastActiveAt)}</td>
                    <td className={`${tdCls} text-right`}>
                      <div className="flex justify-end gap-0.5">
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

      {adding && <AddStudentDialog defaultGroupIds={groupId ? [groupId] : []} onClose={() => setAdding(false)} sheetUrl={sheetUrl} />}
      {importing && (
        <ImportCsvDialog
          defaultGroupIds={groupId ? [groupId] : []}
          onClose={() => setImporting(false)}
          onImported={(batchId) => {
            setImporting(false)
            nav(sheetUrl(batchId))
          }}
        />
      )}
      {assigning && (
        <AssignDialog
          initialStudentIds={selected}
          onClose={() => setAssigning(false)}
          onDone={(msg) => {
            setAssigning(false)
            setFlash(msg)
          }}
        />
      )}
      {groupDialog && (
        <GroupNameDialog
          group={groupDialog.group}
          onClose={() => setGroupDialog(null)}
          onDone={(g, created) => {
            setGroupDialog(null)
            if (created) pickGroup(g.id)
            setFlash(created ? `已新建分组「${g.name}」。在「全部」里勾选学生，再点「加入组」。` : `分组已改名为「${g.name}」。`)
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
        open={!!deletingGroup}
        danger
        title="删除分组"
        confirmLabel="删除分组"
        message={deletingGroup && <>删除分组「{deletingGroup.name}」？组里的 {deletingGroup.memberCount} 名学生不会被删除，只是不再属于这个分组。</>}
        onCancel={() => setDeletingGroup(null)}
        onConfirm={() => {
          const g = deletingGroup
          setDeletingGroup(null)
          if (!g) return
          pickGroup(null)
          bulk(`已删除分组「${g.name}」。`, () => deleteGroup(g.id))
        }}
      />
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
                <li>该学生将无法登录，并从学生列表和数据页中消失；</li>
                <li>{eraseAll ? '全部学习数据和录音将被永久删除；' : '作答记录和录音按规定保留；'}</li>
                <li>删除后，这个学号可以重新分配给其他学生。</li>
              </ul>
              <label className="mt-3 flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 h-4 w-4" checked={eraseAll} onChange={(e) => setEraseAll(e.target.checked)} />
                <span>
                  同时彻底删除这个学生的全部学习数据和录音
                  <span className="block text-ink-soft">家长要求删除孩子的数据时使用。删除后无法恢复。</span>
                </span>
              </label>
            </>
          )
        }
        onCancel={() => {
          setDeleting(null)
          setEraseAll(false)
        }}
        onConfirm={() => {
          const s = deleting
          const erase = eraseAll
          setDeleting(null)
          setEraseAll(false)
          if (!s) return
          deleteStudent(s, erase).then(
            () => setFlash(erase ? `已彻底删除 ${s.displayName} 和全部学习数据。` : `已删除 ${s.displayName}。`),
            (e: unknown) => setFlash(`删除失败：${errMessage(e)}`),
          )
        }}
      />
    </>
  )
}

function GroupChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-11 rounded-full border-2 px-4 font-display ${active ? 'border-ink bg-sun' : 'border-ink/20 bg-white text-ink-soft hover:border-ink/40'}`}
    >
      {label}
      {count !== undefined && <span className="ml-1.5 text-xs opacity-70">{count}</span>}
    </button>
  )
}

function BulkBar({
  count,
  groups,
  currentGroup,
  books,
  onClear,
  onSetBook,
  onGrant,
  onAddToGroup,
  onRemoveFromGroup,
  onAssign,
}: {
  count: number
  groups: Group[]
  currentGroup: Group | null
  books: { id: string; name: string }[]
  onClear: () => void
  onSetBook: (bookId: string) => void
  onGrant: (bookId: string) => void
  onAddToGroup: (g: Group) => void
  onRemoveFromGroup: (g: Group) => void
  onAssign: () => void
}) {
  const sm = `${inputCls} !h-10 !w-auto text-sm`
  return (
    <div className="sticky top-2 z-20 mb-4 flex flex-wrap items-center gap-2 rounded-2xl border-2 border-ink bg-card px-4 py-2 shadow-[var(--shadow-pop)]" role="toolbar" aria-label="批量操作">
      <span className="font-display">已选 {count} 人</span>
      <select aria-label="开通册" className={sm} value="" onChange={(e) => e.target.value && onGrant(e.target.value)}>
        <option value="">开通…册</option>
        {books.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <select aria-label="设为某册" className={sm} value="" onChange={(e) => e.target.value && onSetBook(e.target.value)}>
        <option value="">设为…册</option>
        {books.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      {groups.length > 0 && (
        <select
          aria-label="加入组"
          className={sm}
          value=""
          onChange={(e) => {
            const g = groups.find((x) => x.id === e.target.value)
            if (g) onAddToGroup(g)
          }}
        >
          <option value="">加入组…</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      )}
      {currentGroup ? (
        <TButton size="sm" onClick={() => onRemoveFromGroup(currentGroup)}>
          移出本组
        </TButton>
      ) : (
        groups.length > 0 && (
          <select
            aria-label="移出组"
            className={sm}
            value=""
            onChange={(e) => {
              const g = groups.find((x) => x.id === e.target.value)
              if (g) onRemoveFromGroup(g)
            }}
          >
            <option value="">移出组…</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )
      )}
      <TButton size="sm" variant="primary" onClick={onAssign}>
        布置单元…
      </TButton>
      <TButton variant="quiet" className="ml-auto" onClick={onClear}>
        取消选择
      </TButton>
    </div>
  )
}

function GroupNameDialog({ group, onClose, onDone }: { group: Group | null; onClose: () => void; onDone: (g: Group, created: boolean) => void }) {
  const [name, setName] = useState(group?.name ?? '')
  const { busy, error, setError, run } = useAction()
  const submit = async () => {
    if (busy) return
    if (!name.trim()) return setError('请填写分组名称')
    const r = await run(() => (group ? renameGroup(group.id, name.trim()) : createGroup(name.trim())))
    if (r) onDone(r, !group)
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={group ? '重命名分组' : '新建分组'}
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
            {group ? '保存' : '新建'}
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
        <Field label="分组名称" hint="例如：周六小组、三年级、冲刺班。一个学生可以同时在几个分组里。" error={error}>
          {(id) => <TextInput id={id} value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="例如 周六小组" />}
        </Field>
      </form>
    </Modal>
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
    <div className="rounded-2xl border-2 border-dashed border-ink/40 bg-bg p-4 text-center [overflow-wrap:anywhere]">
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

/** The 册 chosen for the previous added student (teachers often add several of the same grade). */
let lastBooks: string[] = []

/** The book a student's home opens on: the 当前册 if granted, else the first granted book in textbook order. */
function effectiveBookOf(idx: ReturnType<typeof useContentIndex>['data'], s: Student): string | null {
  const ids = s.books.map((b) => b.bookId)
  if (s.currentBookId && ids.includes(s.currentBookId)) return s.currentBookId
  return booksOf(idx).find((b) => ids.includes(b.id))?.id ?? null
}

function AddStudentDialog({
  defaultGroupIds,
  onClose,
  sheetUrl,
}: {
  defaultGroupIds: string[]
  onClose: () => void
  sheetUrl: (id: string) => string
}) {
  const idx = useContentIndex().data
  const groups = useGroups().data?.items ?? []
  const [bookIds, setBookIds] = useState<string[]>(lastBooks)
  const [groupIds, setGroupIds] = useState<string[]>(defaultGroupIds)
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
    // As in CSV import, the server defaults an empty selection to the first book (spec 8.2).
    const ordered = booksOf(idx).filter((b) => bookIds.includes(b.id)).map((b) => b.id)
    const r = await run(() =>
      createStudent({ studentNumber: sn.trim(), displayName: name.trim(), password: mode === 'manual' ? pw : undefined, bookIds: ordered, currentBookId: ordered[0], groupIds }).catch((e: unknown) => {
        const body = e instanceof ApiFailure ? e.body : undefined
        const fields = (body?.fieldErrors ?? []).map((f) => f.field).join(' ')
        const field = body?.code === 'student_number_taken' || /student_?number/i.test(fields) ? 'sn' : /display_?name/i.test(fields) ? 'name' : 'pw'
        setErr({ field, msg: errMessage(e) })
        throw e
      }),
    )
    if (r) {
      lastBooks = bookIds
      setResult({ credential: r.credential, batchId: r.credentialBatchId })
    }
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
          <Field label="学号" hint="在整个系统里唯一，学生用它登录（字母、数字、- 和 _）" error={err?.field === 'sn' ? err.msg : null}>
            {(id) => <TextInput id={id} value={sn} onChange={(e) => setSn(e.target.value)} placeholder="例如 20260209" className="font-word" />}
          </Field>
          <Field label="显示名" error={err?.field === 'name' ? err.msg : null}>
            {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 王小明" />}
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">开通的册</span>
            <BookChips idx={idx} value={bookIds} onChange={setBookIds} />
            <span className="text-xs text-ink-soft">学生只能学习开通的册。首页默认打开所选的第一册。未选择时自动开通教材的第一册。</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">分组（可选）</span>
            <GroupChips groups={groups} value={groupIds} onChange={setGroupIds} />
          </div>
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
    const r = await run(() => updateStudent(student, { displayName: name.trim() }))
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
