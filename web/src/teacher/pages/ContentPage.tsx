import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BookPicker, recommendBooksForStudents } from '../../components/BookPicker'
import {
  ActionButton,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { hasTextbookPreview } from '../../preview/available'
import { loadPreview, type PreviewUnit } from '../../preview/content'
import { matchingUnit, type Edition } from '../../preview/intro'
import { PreviewReader } from '../../preview/PreviewPage'
import { UnitWordList } from '../../student/SelfStudyPage'
import { UnitReadView } from '../../student/UnitReadPage'
import {
  booksOf,
  changeBookAccess,
  invalidate,
  useAction,
  useBookAccess,
  useContentIndex,
  useGroups,
  usePack,
  useStudents,
  useTeacherBase,
} from '../data'
import { RevokeClassBookModal } from '../RevokeClassBookModal'

/**
 * Exposed component references so tests verify teacher `教材` and pupil reading/word-list
 * screens stay the exact same components (not a separate likeness).
 */
export const TEACHER_TEXTBOOK_COMPONENTS = {
  PreviewReader,
  UnitReadView,
  UnitWordList,
} as const

/**
 * 教材 (`/teacher/content`):
 * Reuses the EXACT pupil components (`PreviewReader`, `UnitReadView`, `UnitWordList`)
 * in read-only teacher mode (`mode="teacher"`, zero writes, marks only `预览`).
 * Single unit chooser at the top (no duplicate `目录` inside reader).
 */
export function ContentPage() {
  const base = useTeacherBase()
  const [params, setParams] = useSearchParams()
  const idxQ = useContentIndex()
  const studentsQ = useStudents()
  const idx = idxQ.data
  const books = useMemo(() => booksOf(idx), [idx])
  const usedBookRec = useMemo(
    () => recommendBooksForStudents(studentsQ.data?.items ?? [], books),
    [studentsQ.data, books],
  )

  const unitParam = params.get('unit')
  const unitEntry = idx?.units.find((u) => u.unit.id === unitParam)
  const bookId =
    params.get('book') ?? unitEntry?.book.id ?? (usedBookRec.primaryBookId || books[0]?.id || null)
  const bookUnits = useMemo(
    () => (idx?.units ?? []).filter((u) => u.book.id === bookId).sort((a, b) => a.unit.order - b.unit.order),
    [idx, bookId],
  )
  const unitId = unitEntry && unitEntry.book.id === bookId ? unitEntry.unit.id : (bookUnits[0]?.unit.id ?? null)
  const packQ = usePack(unitId)

  const [authBook, setAuthBook] = useState<{ id: string; name: string } | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [previewState, setPreviewState] = useState<{ bookId: string; edition: Edition } | null>(null)

  const [previewError, setPreviewError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!bookId || !hasTextbookPreview(bookId)) return
    const ac = new AbortController()
    loadPreview(bookId, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted) setPreviewState({ bookId, edition: res })
      })
      .catch(() => {
        if (!ac.signal.aborted) setPreviewError(bookId)
      })
    return () => ac.abort()
  }, [bookId, retry])

  const previewEdition = bookId && previewState?.bookId === bookId ? previewState.edition : null

  const previewUnit: PreviewUnit | undefined = useMemo(() => {
    if (!bookId || !previewEdition || !packQ.data) return undefined
    return matchingUnit(previewEdition.book, bookId, packQ.data.unit.id, packQ.data.unit.title)
  }, [bookId, previewEdition, packQ.data])

  if (idxQ.error && !idx) return <ErrorState message={idxQ.error} />
  if (!idx) return <LoadingState label="正在加载教材目录…" />

  const currentBook = books.find((b) => b.id === bookId)

  return (
    <div className="mx-auto max-w-[1220px]">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] font-bold tracking-tight text-ink">教材</h1>
        <div className="flex flex-wrap items-center gap-2">
          {bookId && (
            <Link
              to={`${base}/print?book=${encodeURIComponent(bookId)}${unitId ? `&units=${encodeURIComponent(unitId)}` : ''}`}
              className="y-btn y-btn-secondary"
            >
              打印词表
            </Link>
          )}
          {currentBook && (
            <ActionButton
              variant="secondary"
              disabled={!studentsQ.fresh}
              onClick={() => setAuthBook({ id: currentBook.id, name: currentBook.name })}
            >
              <Icon name="lock-open" size={16} />
              授权给班级
            </ActionButton>
          )}
          {unitId && (
            <Link to={`${base}/assign?unit=${encodeURIComponent(unitId)}`} className="y-btn y-btn-primary">
              <Icon name="plus" size={16} />
              布置此单元
            </Link>
          )}
        </div>
      </header>

      {studentsQ.error && !authBook && (
        <div className="mb-3">
          <ErrorState message={`学生名单加载失败，${studentsQ.error}`} onRetry={() => invalidate('students:all')} />
        </div>
      )}

      {flash && (
        <div className="mb-4 flex items-center justify-between rounded-xl bg-[var(--brand-soft)] px-4 py-2.5 text-sm font-medium text-[var(--brand)]">
          <span>{flash}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-bold hover:underline">
            关闭
          </button>
        </div>
      )}

      {/* Book selector */}
      <div className="y-card mb-3 p-3.5">
        <BookPicker
          books={books}
          value={bookId ?? ''}
          onChange={(bid) => setParams({ book: bid }, { replace: true })}
          label="教材册别"
          preferredBookIds={usedBookRec.bookIds}
          preferredLabel="班级在用"
          preferredBadge="在用"
          collapsible
          defaultOpen={usedBookRec.bookIds.length === 0}
        />
      </div>

      {/* Single unit selector (the ONE way to choose a unit on 教材) */}
      {bookUnits.length > 0 && <select aria-label="选择单元" className="mb-3 h-10 w-full rounded-xl border border-[var(--line)] bg-card px-3 text-sm sm:hidden"
        value={unitId ?? ''} onChange={e => setParams({ book: bookId!, unit: e.target.value }, { replace: true })}>
        {bookUnits.map(u => <option key={u.unit.id} value={u.unit.id}>{u.unit.title} · {u.wordCount} 词</option>)}
      </select>}
      <div className="mb-5 hidden flex-wrap gap-2 sm:flex" role="tablist" aria-label="单元列表">
        {bookUnits.map((u) => {
          const active = u.unit.id === unitId
          return (
            <button
              key={u.unit.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setParams({ book: u.book.id, unit: u.unit.id }, { replace: true })}
              className={`inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors tabular-nums ${
                active
                  ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                  : 'border-transparent bg-[#ece7da] text-[var(--ink-soft)] hover:bg-[#e4decb] hover:text-ink'
              }`}
            >
              <span className="min-w-0 truncate font-word">{u.unit.title}</span>
              <span className="shrink-0 opacity-75">{u.wordCount} 词</span>
            </button>
          )
        })}
      </div>

      {!unitId ? (
        <div className="y-card p-6">
          <EmptyState icon="textbook" title="这一册还没有单元" />
        </div>
      ) : packQ.error && !packQ.data ? (
        <ErrorState message={packQ.error} />
      ) : bookId && previewError === bookId && !previewEdition ? (
        <ErrorState message="教材页加载失败" onRetry={() => { setPreviewError(''); setRetry(n => n + 1) }} />
      ) : !packQ.data || packQ.data.unit.id !== unitId || (bookId && hasTextbookPreview(bookId) && !previewEdition) ? (
        <LoadingState label="正在加载单元内容…" />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
          {/* Exact pupil reader component in teacher read-only mode */}
          <section className="y-card overflow-hidden p-4">
            {previewEdition && previewUnit ? (
              <PreviewReader
                key={`${bookId}:${previewUnit.id}`}
                mode="teacher"
                edition={previewEdition}
                unit={previewUnit}
              />
            ) : previewEdition ? (
              <EmptyState title="这节课暂无对应的点读内容" />
            ) : (
              <UnitReadView key={packQ.data.unit.id} mode="teacher" pack={packQ.data} />
            )}
          </section>

          {/* Exact pupil unit word list component */}
          <aside className="y-card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-[15.5px] font-bold text-ink tabular-nums">
                本单元词表（{packQ.data.words.length} 词）
              </h2>
            </div>
            <UnitWordList pack={packQ.data} />
          </aside>
        </div>
      )}

      {authBook && (
        <BookAccessDrawer
          bookId={authBook.id}
          bookName={authBook.name}
          onClose={() => setAuthBook(null)}
          onChanged={(msg) => setFlash(msg)}
        />
      )}
    </div>
  )
}

function BookAccessDrawer({
  bookId,
  bookName,
  onClose,
  onChanged,
}: {
  bookId: string
  bookName: string
  onClose: () => void
  onChanged: (msg: string) => void
}) {
  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const accessQ = useBookAccess()
  const act = useAction()
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(null)

  const groups = groupsQ.data?.items ?? []
  const students = studentsQ.data?.items ?? []
  const accessMap = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const s of accessQ.data?.students ?? []) {
      m.set(s.studentId, new Set(s.bookIds))
    }
    return m
  }, [accessQ.data])

  const grantClass = async (groupId: string, groupName: string) => {
    const res = await act.run(() => changeBookAccess({ groupId, bookIds: [bookId], action: 'grant' }))
    if (res) {
      onChanged(`已为「${groupName}」开通《${bookName}》`)
    }
  }

  return (
    <>
      <Drawer open onClose={onClose} title={`授权《${bookName}》给班级`}>
        {act.error && (
          <div role="alert" className="mb-3 rounded-xl bg-[var(--terra-soft)] px-3 py-2 text-xs text-[var(--terra-ink)]">
            {act.error}
          </div>
        )}
        {groupsQ.error || studentsQ.error || accessQ.error ? (
          <ErrorState
            message={`授权名单加载失败，${groupsQ.error || studentsQ.error || accessQ.error}`}
            onRetry={() => invalidate('students:all', 'groups', 'bookAccess')}
          />
        ) : !groupsQ.fresh || !studentsQ.fresh || !accessQ.fresh ? (
          <LoadingState label="正在加载授权状态…" />
        ) : groups.length === 0 ? (
          <EmptyState icon="students" title="还没有班级" />
        ) : (
          <ul className="divide-y divide-[#f0eadc]">
            {groups.map((g) => {
              const members = students.filter((s) => s.groupIds.includes(g.id))
              const grantedCount = members.filter((s) => accessMap.get(s.id)?.has(bookId)).length
              const allGranted = members.length > 0 && grantedCount === members.length
              return (
                <li key={g.id} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-ink">{g.name}</div>
                    <div className="text-xs text-[var(--ink-soft)] tabular-nums">
                      已开通 {grantedCount} / {members.length} 人
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {allGranted ? (
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        disabled={act.busy}
                        onClick={() => setRevoking({ id: g.id, name: g.name })}
                      >
                        收回授权
                      </ActionButton>
                    ) : (
                      <ActionButton
                        variant="primary"
                        size="sm"
                        disabled={act.busy || members.length === 0}
                        onClick={() => void grantClass(g.id, g.name)}
                      >
                        全班开通
                      </ActionButton>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Drawer>
      {revoking && (
        <RevokeClassBookModal
          groupId={revoking.id}
          groupName={revoking.name}
          bookId={bookId}
          bookName={bookName}
          onClose={() => setRevoking(null)}
          onDone={(msg) => {
            setRevoking(null)
            onChanged(msg)
          }}
        />
      )}
    </>
  )
}
