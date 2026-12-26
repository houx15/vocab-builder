import { ReturnLink, usePupilBack } from './pupilBack'
import { useEffect, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { BookProgressBar } from '../components/BookProgress'
import { BookWordList } from '../components/BookWordList'
import { WordListPrintPage } from '../components/WordListPrint'
import type { ContentIndex } from '../gen/content.zod'
import { api, ApiFailure, call, type Schemas } from '../lib/api'
import { loadIndex } from '../lib/content'
import { useSession } from '../lib/session'
import { StudentShell } from './StudentShell'
import './student.css'

/** The whole book's words with each word's status. */
export function BookWordsPage() {
  const { bookId = '' } = useParams()
  const { back } = usePupilBack('/books')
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
      (e: unknown) =>
        live &&
        setError(e instanceof ApiFailure && e.status === 403 ? '这本书还没有开通。' : e instanceof Error ? e.message : '加载失败'),
    )
    return () => {
      live = false
    }
  }, [bookId])
  return (
    <StudentShell>
      <main className="dashboard">
        <header className="page-top book-words-top">
          <button type="button" className="btn bg-white font-display" onClick={back}>
            ← 返回
          </button>
          <h1>{data?.bookName ?? '单词表'}</h1>
          <Link className="btn bg-white font-display" state={{ from: `/books/${bookId}/words` }} to={`/print?book=${bookId}`}>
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
        {!data && !error && (
          <p className="dashboard-empty" role="status">
            正在加载…
          </p>
        )}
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
    <ReturnLink fallback="/books" className="font-display text-ink-soft hover:text-ink">
      ← 返回
    </ReturnLink>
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
