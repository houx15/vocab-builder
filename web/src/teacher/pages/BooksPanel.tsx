import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookProgressBar } from '../../components/BookProgress'
import { BookWordList } from '../../components/BookWordList'
import { booksOf, errMessage, grantBooks, useContentIndex, useGroups, useStudentBookWords, useTeacherBase } from '../data'
import { fmtDate } from '../format'
import { RevokeClassBookModal } from '../RevokeClassBookModal'
import type { Student, StudentBookDetail, StudentBookTestSummary } from '../types'
import { LoadError, Modal, Notice, Panel, Spinner, TButton } from '../ui'

export const GRANT_SOURCE: Record<StudentBookDetail['source'], string> = {
  teacher: '老师开通',
  assignment: '布置单元时开通',
  migration: '系统迁移时开通',
}

/** A student's book word list (what a progress bar opens), with a print link. */
export function BookWordsDialog({ studentId, studentName, bookId, onClose }: { studentId: string; studentName: string; bookId: string; onClose: () => void }) {
  const base = useTeacherBase()
  const q = useStudentBookWords(studentId, bookId)
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`${studentName} · ${q.data?.bookName ?? ''} 单词表`}
      footer={
        <>
          <Link to={`${base}/print?book=${encodeURIComponent(bookId)}`} className="btn inline-flex items-center bg-white px-4 text-sm !border-2">
            打印词表
          </Link>
          <TButton variant="primary" onClick={onClose}>
            关闭
          </TButton>
        </>
      }
    >
      {q.data ? <BookWordList data={q.data} /> : q.error ? <LoadError message={q.error} /> : <Spinner />}
    </Modal>
  )
}

/**
 * 已开通的册 (decisions.md #75): the student's books with their progress bar, when and how they
 * were granted, the latest graduation test, unified source-aware revocation, and granting more.
 */
export function BooksPanel({ student, books, tests, currentBookId }: { student: Student; books: StudentBookDetail[]; tests: StudentBookTestSummary[]; currentBookId: string | null }) {
  const idx = useContentIndex().data
  const groupsQ = useGroups()
  const groupNameMap = useMemo(() => new Map((groupsQ.data?.items ?? []).map((g) => [g.id, g.name])), [groupsQ.data])
  const [wordsOf, setWordsOf] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<StudentBookDetail | null>(null)
  const [flash, setFlash] = useState<{ tone: 'success' | 'warn'; msg: string } | null>(null)
  const granted = new Set(books.map((b) => b.bookId))
  const more = booksOf(idx).filter((b) => !granted.has(b.id))
  const latestTest = (bookId: string) => tests.find((t) => t.bookId === bookId && t.status === 'completed')
  const openTest = (bookId: string) => tests.find((t) => t.bookId === bookId && t.status !== 'completed')

  const grant = (bookId: string) =>
    grantBooks([student.id], [bookId]).then(
      () => setFlash({ tone: 'success', msg: `已开通《${booksOf(idx).find((b) => b.id === bookId)?.name ?? bookId}》，开通后一直有效。` }),
      (e: unknown) => setFlash({ tone: 'warn', msg: errMessage(e) }),
    )

  return (
    <Panel
      title="已开通的册"
      actions={
        more.length > 0 && (
          <select
            aria-label="开通更多册"
            className="h-10 rounded-xl border-2 border-ink/15 bg-white px-3 text-sm"
            value=""
            onChange={(e) => e.target.value && void grant(e.target.value)}
          >
            <option value="">＋ 开通更多册…</option>
            {more.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )
      }
    >
      {flash && (
        <Notice tone={flash.tone} className="mx-5 mt-4">
          {flash.msg}
        </Notice>
      )}
      <ul>
        {books.map((b) => {
          const done = latestTest(b.bookId)
          const open = openTest(b.bookId)
          return (
            <li key={b.bookId} className="border-b border-ink/5 px-5 py-4 last:border-0" data-book={b.bookId}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-display text-lg">{b.bookName}</span>
                {b.bookId === currentBookId && <span className="rounded-full bg-sun/60 px-2 py-0.5 text-xs font-semibold">当前册</span>}
                <span className="text-xs text-ink-soft">
                  {fmtDate(b.grantedAt)} {GRANT_SOURCE[b.source]}
                  {b.grantedByName ? ` · ${b.grantedByName}` : ''}
                </span>
                <span className="ml-auto">
                  {b.undoable ? (
                    <TButton variant="quiet" onClick={() => setRevoking(b)}>
                      取消开通
                    </TButton>
                  ) : (
                    <span className="text-xs text-ink-soft">
                      一直有效（{books.length === 1 ? '唯一的一册' : '已在这一册学习过或有这一册的任务'}）
                    </span>
                  )}
                </span>
              </div>
              <div className="mt-2">
                <BookProgressBar counts={b.wordCounts} label={b.bookName} onClick={() => setWordsOf(b.bookId)} />
              </div>
              {(done || open) && (
                <div className="mt-1.5 text-sm text-ink-soft">
                  {done && (
                    <span>
                      毕业测试 <b className="text-ink">{done.percent}%</b>（{fmtDate(done.completedAt)}）
                    </span>
                  )}
                  {open && <span className={done ? 'ml-3' : ''}>毕业测试{open.status === 'in_progress' ? `进行中 ${open.position}/${open.wordCount}` : '未开始'}</span>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {wordsOf && <BookWordsDialog studentId={student.id} studentName={student.displayName} bookId={wordsOf} onClose={() => setWordsOf(null)} />}
      {/* Gate 2: unified source-aware revocation modal (no direct DELETE bypass) */}
      {revoking && (
        <RevokeClassBookModal
          studentIds={[student.id]}
          scopeLabel={student.displayName}
          bookId={revoking.bookId}
          bookName={revoking.bookName}
          groupNames={groupNameMap}
          onClose={() => setRevoking(null)}
          onDone={(msg) => {
            setRevoking(null)
            setFlash({ tone: 'success', msg })
          }}
        />
      )}
    </Panel>
  )
}
