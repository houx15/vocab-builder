import { useState } from 'react'
import { booksOf, grantBooks, useAction, useContentIndex, useGroups, useStudents } from '../data'
import { Modal, Spinner, TButton } from '../ui'

/**
 * 开通给学生 (decisions.md #75): grant one book to ticked students (shortcuts: a group, everyone).
 * Students who already have the book are shown as such and skipped. A grant is permanent once
 * the student starts learning in the book.
 */
export function GrantBooksDialog({ bookId, onClose, onDone }: { bookId: string; onClose: () => void; onDone: (msg: string) => void }) {
  const idx = useContentIndex().data
  const students = useStudents().data?.items
  const groups = useGroups().data?.items ?? []
  const { busy, error, run } = useAction()
  const [sel, setSel] = useState<Set<string>>(new Set())
  const book = booksOf(idx).find((b) => b.id === bookId)
  const has = (s: { books: { bookId: string }[] }) => s.books.some((b) => b.bookId === bookId)
  const eligible = (students ?? []).filter((s) => !has(s))
  const toggle = (id: string) => setSel((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])))
  const add = (ids: string[]) => setSel((s) => new Set([...s, ...ids.filter((id) => eligible.some((e) => e.id === id))]))

  const submit = async () => {
    if (sel.size === 0 || busy) return
    const r = await run(() => grantBooks([...sel], [bookId]))
    if (r) onDone(`已给 ${r.granted} 名学生开通《${book?.name ?? bookId}》${r.skipped ? `，${r.skipped} 名之前已经开通` : ''}。开通后一直有效。`)
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`开通《${book?.name ?? ''}》`}
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={sel.size === 0 || busy} onClick={() => void submit()}>
            {busy ? '开通中…' : sel.size ? `开通给 ${sel.size} 名学生` : '请选择学生'}
          </TButton>
        </>
      }
    >
      {!students ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-ink-soft">学生只能看到、学习开通的册。学生开始在这一册学习后，开通就一直有效，不能取消。</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-ink-soft">快速选择：</span>
            {groups.map((g) => (
              <TButton key={g.id} size="sm" onClick={() => add(students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id))}>
                {g.name}
              </TButton>
            ))}
            <TButton size="sm" onClick={() => add(eligible.map((s) => s.id))} disabled={eligible.length === 0}>
              全部未开通的（{eligible.length}）
            </TButton>
            {sel.size > 0 && (
              <TButton size="sm" variant="ghost" onClick={() => setSel(new Set())}>
                清空
              </TButton>
            )}
          </div>
          <ul className="grid max-h-[46vh] gap-1.5 overflow-y-auto rounded-xl border-2 border-ink/10 p-2 sm:grid-cols-2">
            {students.map((s) => {
              const already = has(s)
              const on = sel.has(s.id)
              return (
                <li key={s.id}>
                  <label className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-1.5 ${already ? 'opacity-60' : on ? 'cursor-pointer bg-sun/30' : 'cursor-pointer hover:bg-ink/5'}`}>
                    <input type="checkbox" className="h-5 w-5 accent-[var(--ink)]" checked={on || already} disabled={already} onChange={() => toggle(s.id)} aria-label={s.displayName} />
                    <span className="min-w-0 flex-1">
                      <span className="font-display">{s.displayName}</span>
                      <span className="ml-2 font-word text-xs text-ink-soft">{s.studentNumber}</span>
                    </span>
                    {already && <span className="shrink-0 rounded-full bg-grass/20 px-2 py-0.5 text-xs">已开通</span>}
                  </label>
                </li>
              )
            })}
          </ul>
          {error && <p className="text-sm text-[#c2410c]">{error}</p>}
        </div>
      )}
    </Modal>
  )
}
