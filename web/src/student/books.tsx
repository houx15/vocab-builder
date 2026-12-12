import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { BookProgressBar } from '../components/BookProgress'
import { BookWordList } from '../components/BookWordList'
import { Icon } from '../components/Icon'
import { WordListPrintPage } from '../components/WordListPrint'
import { api, ApiFailure, call, type Schemas } from '../lib/api'
import { loadIndex } from '../lib/content'
import { useSession } from '../lib/session'
import type { ContentIndex } from '../gen/content.zod'
import { StudentShell } from './StudentShell'
import { hasTextbookPreview } from '../preview/available'
import './student.css'

/**
 * 我的书 (decisions.md #75): the books granted to the child. Switching the current book is
 * rare, so it lives here (from the side rail), not on the home page.
 */
export function MyBooksPage() {
  const nav = useNavigate()
  const home = useSession((s) => s.home)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => void useSession.getState().loadHome(), [])
  const books = home?.books ?? []

  const choose = async (bookId: string) => {
    setBusy(bookId)
    setError(null)
    try {
      await call(api.PUT('/me/current-book', { body: { bookId } }))
      await useSession.getState().loadHome()
    } catch (e) {
      setError(e instanceof ApiFailure ? e.message : '没有换成功，请再试一次。')
    } finally {
      setBusy(null)
    }
  }

  return (
    <StudentShell>
      <main className="dashboard">
        <header className="page-top">
          <h1>我的书</h1>
        </header>
        {error && (
          <p role="alert" className="entry-error">
            {error}
          </p>
        )}
        {!home && <p className="dashboard-empty" role="status">正在加载…</p>}
        <div className="book-list">
          {books.map((b) => {
            const current = b.bookId === home?.currentBookId
            return (
              <section key={b.bookId} className="dashboard-section book-card" data-book={b.bookId} aria-label={b.bookName}>
                <div className="dashboard-heading">
                  <span className="heading-icon">
                    <Icon name="book" size={22} />
                  </span>
                  <h2>
                    {b.bookName}
                    {current && <small>正在学</small>}
                  </h2>
                </div>
                <BookProgressBar counts={b.wordCounts} label={b.bookName} size="lg" onClick={() => nav(`/books/${b.bookId}/words`, { state: { from: '/books' } })} />
                <div className="book-actions">
                  {!current && (
                    <button type="button" className="btn bg-sun font-display" disabled={busy !== null} onClick={() => void choose(b.bookId)}>
                      {busy === b.bookId ? '正在换…' : '设为当前'}
                    </button>
                  )}
                  {hasTextbookPreview(b.bookId) && (
                    <Link className="btn bg-white font-display" to={`/books/${b.bookId}/preview`}>点读预习</Link>
                  )}
                  <Link className="btn bg-white font-display" to={`/books/${b.bookId}/words`} state={{ from: '/books' }}>
                    看单词表
                  </Link>
                  <Link className="btn bg-white font-display" to={`/print?book=${b.bookId}`}>
                    打印词表
                  </Link>
                </div>
              </section>
            )
          })}
        </div>
      </main>
    </StudentShell>
  )
}

/** The whole book's words with each word's status (what the progress bar opens). */
export function BookWordsPage() {
  const { bookId = '' } = useParams()
  const nav = useNavigate()
  const loc = useLocation()
  const [data, setData] = useState<Schemas['BookWordStates'] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const home = useSession((s) => s.home)
  const counts = home?.books.find((b) => b.bookId === bookId)?.wordCounts
  useEffect(() => {
    let live = true
    setData(null)
    setError(null)
    call(api.GET('/me/books/{bookId}/word-states', { params: { path: { bookId } } })).then(
      (d) => live && setData(d),
      (e: unknown) => live && setError(e instanceof ApiFailure && e.status === 403 ? '这本书还没有开通。' : e instanceof Error ? e.message : '加载失败'),
    )
    return () => {
      live = false
    }
  }, [bookId])
  const back = (loc.state as { from?: string } | null)?.from ?? '/home'
  return (
    <StudentShell>
      <main className="dashboard">
        <header className="page-top book-words-top">
          <button type="button" className="btn bg-white font-display" onClick={() => nav(back)}>
            ← 返回
          </button>
          <h1>{data?.bookName ?? '单词表'}</h1>
          <Link className="btn bg-white font-display" to={`/print?book=${bookId}`}>
            打印词表
          </Link>
        </header>
        {counts && (
          <section className="dashboard-section">
            <BookProgressBar counts={counts} label={data?.bookName} size="lg" />
          </section>
        )}
        {error && (
          <p role="alert" className="entry-error">
            {error}
          </p>
        )}
        {!data && !error && <p className="dashboard-empty" role="status">正在加载…</p>}
        {data && (
          <section className="dashboard-section">
            <BookWordList data={data} kid />
          </section>
        )}
      </main>
    </StudentShell>
  )
}

/** 打印词表 for the child: only granted books (the student's catalog only lists those). */
export function StudentPrintPage() {
  const loc = useLocation()
  const book = new URLSearchParams(loc.search).get('book')
  const [index, setIndex] = useState<ContentIndex | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    void loadIndex().then(setIndex, () => setError(true))
  }, [])
  const backLink = (
    <Link to="/books" className="font-display text-ink-soft hover:text-ink">
      ← 我的书
    </Link>
  )
  if (error)
    return (
      <main className="dashboard">
        {backLink}
        <p role="alert" className="entry-error">
          暂时无法加载，请稍后再试。
        </p>
      </main>
    )
  if (!index) return <p className="dashboard-empty p-8">正在加载…</p>
  return <WordListPrintPage index={index} initialBookId={book} backLink={backLink} />
}
