import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { isAudioUnlocked, sfx, unlockAudio } from '../lib/audio'
import { assetUrl, clearIndexCache, loadIndex, loadPack, type Pack } from '../lib/content'
import { BookProgressBar } from '../components/BookProgress'
import { Icon, StarShape } from '../components/Icon'
import { Brand } from '../components/Brand'
import { StudentShell } from './StudentShell'
import './student.css'
import { DEMO_ID, loadDemoState, readProgress, type Assignment } from '../dictation/practice'
import { hasTextbookPreview } from '../preview/available'
import { loadPreview } from '../preview/content'
import { hasFinishedReading, readingState, taskSentences } from '../preview/readingProgress'
import { matchingUnit, type CatalogUnit } from '../preview/intro'
import { prefetchReview } from '../lib/prefetch'
import { collectionStore, progressStore, useSession } from '../lib/session'
import type { ContentIndex } from '../gen/content.zod'
import { Mascot } from '../components/Mascot'
import { chooseCompanion, chosenCompanion, companionName, COMPANIONS, useCompanion, type CompanionId } from '../lib/companion'
import { ExceptionBuddy } from '../components/StudyArt'
import { Button, StarBurst } from '../components/ui'
import { JoinedWord } from '../components/Block'
import { buildPlan } from '../learn/plan'
import { api, call, ApiFailure } from '../lib/api'

/* ------------------------------------------------------------------ guards */

export function RequireStudent({ children }: { children: ReactNode }) {
  const student = useSession((s) => s.student)
  const status = useSession((s) => s.status)
  const loc = useLocation()
  const missingHome = useSession((s) => !s.home && s.homeError)
  if (status === 'unknown')
    return (
      <div className="paper h-full flex items-center justify-center">
        <Mascot size={120} mood="think" />
      </div>
    )
  if (!student) return <Navigate to="/login" replace />
  if (!isAudioUnlocked() && loc.pathname !== '/start') return <Navigate to={`/start?next=${encodeURIComponent(loc.pathname + loc.search + loc.hash)}`} replace />
  if (missingHome && loc.pathname !== '/start') return (
    <StudentShell>
      <main className="dashboard">
        <p role="alert">暂时无法加载学习进度，请检查网络后重试。</p>
        <Button tone="grass" onClick={() => void useSession.getState().loadHome()}>重试</Button>
      </main>
    </StudentShell>
  )
  return <>{children}</>
}

/* ------------------------------------------------------------------ login */

export function LoginPage() {
  const nav = useNavigate()
  const login = useSession((s) => s.login)
  const [num, setNum] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!num.trim() || !pw.trim()) {
      setErr('请输入学号和密码哦～')
      return
    }
    setBusy(true)
    setErr('')
    try {
      await login(num.trim(), pw)
      nav('/start')
    } catch (e) {
      setErr(e instanceof ApiFailure ? e.message : '登录失败，请再试一次。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="entry-screen">
      <div className="entry-card">
        <div className="entry-art">
          <Brand />
          <img src="/art/reading-garden.webp" alt="" width={1080} height={551} fetchPriority="high" />
          <p>和伙伴一起学英语</p>
        </div>
        <form className="entry-form" onSubmit={(e) => { e.preventDefault(); void submit() }}>
          <h1 className="font-display">学生登录</h1>
          <p>用老师给你的学号和密码登录。</p>
          <label>
            <span>学号</span>
            <input autoCapitalize="none" spellCheck={false} autoComplete="username" value={num} onChange={(e) => setNum(e.target.value)} />
          </label>
          <label>
            <span>密码</span>
            <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </label>
          <AnimatePresence>{err && <motion.p role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="entry-error">{err}</motion.p>}</AnimatePresence>
          <Button type="submit" tone="grass" className="w-full" disabled={busy}>
            {busy ? '登录中…' : '登录'}
          </Button>
          <Link to="/teacher" className="entry-link">老师入口 <Icon name="arrow-right" size={17} /></Link>
        </form>
      </div>
    </main>
  )
}

/* ------------------------------------------------------------------ start */

export function StartPage() {
  const nav = useNavigate()
  const loc = useLocation()
  const student = useSession((s) => s.student)
  const params = new URLSearchParams(loc.search)
  const target = params.get('next') ?? ''
  const next = /^\/(?![/\\])/.test(target) ? target : '/home'
  const [picking, setPicking] = useState(() => params.get('pick') === '1' || !chosenCompanion(student?.id))
  const companion = useCompanion()
  if (!student) return <Navigate to="/login" replace />
  if (picking)
    return (
      <CompanionPicker
        initial={chosenCompanion(student.id)}
        onDone={(id) => {
          unlockAudio()
          chooseCompanion(student.id, id)
          sfx('win')
          nav(next, { replace: true })
        }}
      />
    )
  return (
    <main className="entry-screen">
      <section className="welcome-card">
        <div className="welcome-art"><Mascot size={204} mood="wave" /></div>
        <h1 className="font-display">{student.displayName}，你好！</h1>
        <p>{companionName(companion)}准备好和你一起学单词了。</p>
        <Button
          tone="grass"
          className="inline-flex items-center gap-3"
          onClick={() => {
            unlockAudio()
            sfx('win')
            nav(next, { replace: true })
          }}
        >
          开始 <Icon name="arrow-right" size={22} />
        </Button>
        <button type="button" className="entry-link" onClick={() => setPicking(true)}>换一个伙伴</button>
      </section>
    </main>
  )
}

/** First visit (or 换伙伴): the child picks which companion learns with them. */
function CompanionPicker({ initial, onDone }: { initial: CompanionId | null; onDone: (id: CompanionId) => void }) {
  const [sel, setSel] = useState<CompanionId | null>(initial)
  return (
    <main className="entry-screen">
      <section className="picker">
        <Brand />
        <h1 className="font-display">选一个伙伴，陪你一起学！</h1>
        <fieldset className="picker-grid">
          <legend className="sr-only">选择伙伴</legend>
          {COMPANIONS.map((c) => (
            <label key={c.id} data-companion={c.id}>
              <input type="radio" name="companion" value={c.id} checked={sel === c.id} onChange={() => { sfx('tap'); setSel(c.id) }} />
              <span className="picker-option">
                <span className="picker-art">
                  <Mascot companion={c.id} mood={sel === c.id ? 'happy' : 'idle'} size={168} />
                </span>
                <strong>{c.name}</strong>
                <span>{c.blurb}</span>
                <span className="picker-check"><Icon name="check" size={18} /></span>
              </span>
            </label>
          ))}
        </fieldset>
        <Button tone="grass" className="px-10" disabled={!sel} onClick={() => sel && onDone(sel)}>
          {sel ? `就选${companionName(sel)}，出发！` : '点一个伙伴'}
        </Button>
      </section>
    </main>
  )
}

/* ------------------------------------------------------------------ home */

/** Stars for a finished unit reflect how many of its words are mastered now (not just "completed"). */
function starsFor(c: { total: number; mastered: number; graduated: number } | undefined): number {
  if (!c || c.total === 0) return 1
  const r = (c.mastered + c.graduated) / c.total
  return r >= 0.9 ? 3 : r >= 0.6 ? 2 : 1
}

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} 颗星`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < n ? '' : 'opacity-25 grayscale'}>
          <StarShape size={18} />
        </span>
      ))}
    </span>
  )
}

/** Progress (0..1) per unit; loads the packs of `unitIds` (the visible book + assigned units). */
function useUnitCards(unitIds: string[]) {
  const cfg = useSession((s) => s.config)
  const home = useSession((s) => s.home)
  const [packs, setPacks] = useState<Record<string, Pack>>({})
  const key = unitIds.join(',')
  useEffect(() => {
    for (const id of key ? key.split(',') : []) {
      void loadPack(id).then((p) => setPacks((x) => (x[id] ? x : { ...x, [id]: p }))).catch(() => undefined)
    }
  }, [key])
  const progressOf = (unitId: string) => {
    if (home?.units.some((u) => u.unitId === unitId && u.status === 'completed')) return 1
    const pack = packs[unitId]
    const saved = progressStore.load(unitId)
    if (!pack || !saved) return 0
    return Math.max(0, Math.min(1, saved.stepIndex / Math.max(1, buildPlan(pack, cfg).length - 1)))
  }
  return { progressOf, packs }
}

/** Preview is optional. A missing, slow, inaccessible or mismatched book never blocks learning. */
function useIntro(student: string, unit?: CatalogUnit) {
  const [intro, setIntro] = useState<{ student: string; unit: CatalogUnit; ids: string[] }>()
  useEffect(() => {
    if (!unit || !hasTextbookPreview(unit.book.id)) return
    const controller = new AbortController()
    void loadPreview(unit.book.id, controller.signal).then((edition) => {
      if (controller.signal.aborted) return
      const lesson = matchingUnit(edition.book, unit.book.id, unit.unit.id, unit.unit.title)
      if (!lesson) return
      const ids = taskSentences(lesson).map(s => s.id)
      if (ids.length) setIntro({ student, unit, ids })
    }).catch(() => { /* fall back to the regular unit link */ })
    return () => controller.abort()
  }, [student, unit])
  const reading = useSession(s => s.home?.units.find(u => u.unitId === unit?.unit.id)?.position?.reading)
  if (!intro || intro.student !== student || intro.unit !== unit) return null
  const status = readingState(student, unit.unit.id, intro.ids, reading)
  return status.complete ? null : { unit, resume: status.done.size > 0 }
}

export function HomePage() {
  const student = useSession((s) => s.student)!
  const navigate = useNavigate()
  const [index, setIndex] = useState<ContentIndex | null>(null)
  const [catalogError, setCatalogError] = useState(false)
  const [retry, setRetry] = useState(0)
  const home = useSession((s) => s.home)
  useEffect(() => void useSession.getState().loadHome(), [])
  const grantedKey = home?.books.map((b) => b.bookId).sort().join(',')
  useEffect(() => {
    let active = true
    async function loadCatalog() {
      let catalog = await loadIndex()
      if (!active) return
      // Grants can change since the catalog was cached. Refresh once per change
      // before choosing a lesson, so a stale book never becomes the recommendation.
      const catalogKey = booksOf(catalog).map((b) => b.id).sort().join(',')
      if (grantedKey !== undefined && catalogKey !== grantedKey) {
        clearIndexCache()
        catalog = await loadIndex()
      }
      if (active) {
        setIndex(catalog)
        setCatalogError(false)
      }
    }
    void loadCatalog().catch(() => { if (active) setCatalogError(true) })
    return () => { active = false }
  }, [grantedKey, retry])
  // words due for review: fetch their packs, audio and pictures in the background (decisions.md #67)
  const dueCount = home?.review.dueCount ?? 0
  const relearnCount = home?.relearnCount ?? 0
  useEffect(() => {
    if (dueCount > 0 || relearnCount > 0) void prefetchReview()
  }, [dueCount, relearnCount])
  // 单元地图 opens on the student's current book; every granted book stays reachable
  const books = booksOf(index)
  const [bookPick, setBookPick] = useState<string | null>(null)
  const bookId = (bookPick && books.some((b) => b.id === bookPick) ? bookPick : null) ?? (books.some((b) => b.id === home?.currentBookId) ? home!.currentBookId : books[0]?.id)
  const bookIdx = books.findIndex((b) => b.id === bookId)
  const book = books[bookIdx]
  const bookOptions = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = bookOptions.current
    const selected = row?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (!row || !selected) return
    const reveal = () => {
      const bounds = row.getBoundingClientRect()
      const item = selected.getBoundingClientRect()
      if (item.left < bounds.left || item.right > bounds.right) {
        row.scrollLeft += item.left - bounds.left - 4
      }
    }
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [bookId])
  const bookUnits = index?.units.filter((u) => u.book.id === bookId) ?? []
  const { progressOf, packs } = useUnitCards([...new Set([...bookUnits.map((u) => u.unit.id), ...(home?.assignments ?? []).map((a) => a.unitId)])])
  // Server time keeps assignment deadlines consistent across devices.
  const now = Date.parse(home?.serverTime ?? '')
  const assignments = (home?.assignments ?? []).flatMap((assignment) => {
    const unit = index?.units.find((entry) => entry.unit.id === assignment.unitId)
    const overdue = !!assignment.dueAt && assignment.progressStatus !== 'completed' && new Date(assignment.dueAt).getTime() < now
    const dueLabel = assignment.dueAt ? `${overdue ? '已经过了截止时间' : '截止'} ${formatDue(assignment.dueAt)}` : '没有截止时间'
    return unit ? [{ ...assignment, unit, dueLabel, overdue }] : []
  })
  const review = home?.review
  const reviewCount = review?.remainingCount ?? 0
  const minutes = review?.estimatedMinutes ?? 0

  const hasReview = reviewCount > 0 || relearnCount > 0
  const { items: dictations, failed, loading, retry: retryDictations } = useDictations(student.id)
  const waiting = dictations?.filter((d) => d.status === 'assigned') ?? []
  const submitted = dictations?.filter((d) => d.status === 'submitted') ?? []
  const marked = dictations?.filter((d) => d.status === 'published') ?? []
  const currentBook = home?.books.find((b) => b.bookId === home.currentBookId)
  const tests = home?.bookTests ?? []
  const openTests = tests.filter((t) => t.status !== 'completed')
  const doneTests = tests.filter((t) => t.status === 'completed').slice(0, 3)
  const nextUnit = assignments.find((a) => a.progressStatus !== 'completed')?.unit
    ?? bookUnits.find((u) => progressOf(u.unit.id) < 1)
    ?? bookUnits[0]
  const nextProgress = nextUnit ? progressOf(nextUnit.unit.id) : 0
  const unitState = nextUnit && home?.units.find((u) => u.unitId === nextUnit.unit.id)
  const started = !!nextUnit && (nextProgress > 0 || !!progressStore.load(nextUnit.unit.id)
    || (unitState?.status === 'in_progress' && !unitState.position?.reading) || (!!unitState?.wordCounts && unitState.wordCounts.notStarted < unitState.wordCounts.total))
  const readingDone = hasFinishedReading(unitState?.position?.reading)
  const nextLabel = nextProgress >= 1 ? '再学一遍' : started ? '继续学习' : readingDone ? '学单词' : '开始学习'

  const homework = assignments.filter((a) => a.progressStatus !== 'completed').length + openTests.length + waiting.length
  const homeError = useSession((s) => s.homeError)
  const caughtUp = !hasReview && !homework && home && !homeError && !failed && dictations
    && assignments.length === home.assignments.length
    && (assignments.length + tests.length + dictations.length > 0 || review?.allDone)
  const unfinished = waiting.find((d) => readProgress(student.id, d.id, d).stage !== 'start')
  const resume = unfinished && readProgress(student.id, unfinished.id, unfinished)
  const firstTest = openTests.find((t) => t.status === 'in_progress') ?? openTests[0]
  const intro = useIntro(student.id, home?.previewFirst !== false && !started && !hasReview && !firstTest && !waiting.length && dictations && nextUnit
    && home?.books.some((b) => b.bookId === nextUnit.book.id) ? nextUnit : undefined)
  const companion = useCompanion()
  // Resume work on paper first. Review takes priority over starting new assignments.
  const action = unfinished && resume ? {
    to: `/dictation/${unfinished.id}`,
    label: resume.stage === 'photos' ? '拍照交作业' : '继续听写',
    prompt: resume.stage === 'photos' ? '听写完成啦，拍下写好的纸。' : `上次听到第 ${resume.pos + 1} 个，共 ${unfinished.words.length} 个词。`,
  } : hasReview ? {
    to: '/review', label: reviewCount ? '先复习一下' : '再学一次',
    prompt: reviewCount ? `先温习 ${reviewCount} 个单词，大约 ${Math.max(1, minutes)} 分钟。` : `还有 ${relearnCount} 个词，和${companionName(companion)}一起再练练。`,
  } : waiting.length ? {
    to: `/dictation/${waiting[0].id}`, label: '去做听写', prompt: `准备好纸笔，听写 ${waiting[0].words.length} 个词。`,
  } : firstTest ? {
    to: `/test/${firstTest.id}`, label: firstTest.status === 'in_progress' ? '继续测试' : '去做测试',
    prompt: `${firstTest.bookName}的毕业测试，共 ${firstTest.wordCount} 个词。`,
  } : intro ? {
    to: `/books/${intro.unit.book.id}/preview?unit=${encodeURIComponent(intro.unit.unit.id)}`,
    label: intro.resume ? '继续点读' : '开始点读', prompt: intro.unit.unit.title,
  } : nextUnit ? {
    to: `/unit/${nextUnit.unit.id}`, label: nextLabel, prompt: readingDone && !started ? `${nextUnit.unit.title} · 点读已完成` : `这次和${companionName(companion)}一起学 ${nextUnit.wordCount} 个单词。`,
  } : null
  const unitPath = (id: string) => intro?.unit.unit.id === id && action ? action.to : '/unit/' + id
  const [refreshingHome, setRefreshingHome] = useState(false)
  const refreshHomework = () => {
    retryDictations()
    setRefreshingHome(true)
    void useSession.getState().loadHome().finally(() => setRefreshingHome(false))
  }
  // Keep new assignments within reach on phones, even when the hero recommends review.
  const showTasksFirst = homework > 0 || submitted.length > 0
  const practice = loadDemoState()
  return (
    <StudentShell>
      <main className="dashboard">
        <header className="page-top">
          <h1>学习首页</h1>
        </header>
        <section className="garden-hero" aria-labelledby="garden-greeting">
          <div className="garden-copy">
            <h2 id="garden-greeting" className="font-display">{student.displayName}，你好！</h2>
            <p>{caughtUp
              ? (submitted.length ? '听写已交给老师，任务都完成啦！还想学的话，可以自己预习。' : '任务都完成啦！可以休息一下，也可以自己多学一点。')
              : action?.prompt ?? '和伙伴一起，学会新的英语单词。'}</p>
            {action && <div className="garden-actions">
              <Link className="btn garden-action" to={action.to}>{action.label} <Icon name="arrow-right" size={21} /></Link>
            </div>}
          </div>
          <img className="garden-image" src="/art/reading-garden.webp" alt="" width={1080} height={551} fetchPriority="high" />
        </section>

        <div className="dashboard-grid" data-tasks-first={showTasksFirst || undefined}>
          <section className="dashboard-section" aria-labelledby="units-heading">
            <div className="dashboard-heading">
              <span className="heading-icon"><Icon name="map" size={22} /></span>
              <h2 id="units-heading">单元地图{book && <small>{book.name}</small>}</h2>
            </div>
            {currentBook && book?.id === currentBook.bookId && (
              <button type="button" className="home-book-progress" data-testid="home-book-progress"
                onClick={() => navigate(`/books/${currentBook.bookId}/words`, { state: { from: '/home' } })}>
                <span className="progress-title">已掌握的单词<span>查看单词表 <Icon name="arrow-right" size={16} /></span></span>
                <BookProgressBar counts={currentBook.wordCounts} label={currentBook.bookName} />
              </button>
            )}
            {books.length > 1 && (
              <div className="book-switch">
                <button type="button" aria-label="上一册" disabled={bookIdx <= 0} onClick={() => setBookPick(books[bookIdx - 1].id)}>‹</button>
                <div className="book-options" ref={bookOptions} role="group" aria-label="选择册">
                  {books.map((b) => (
                    <button key={b.id} type="button" aria-pressed={b.id === bookId} onClick={() => setBookPick(b.id)}>{b.name}</button>
                  ))}
                </div>
                <button type="button" aria-label="下一册" disabled={bookIdx < 0 || bookIdx >= books.length - 1} onClick={() => setBookPick(books[bookIdx + 1].id)}>›</button>
              </div>
            )}
            {catalogError && <p className="dashboard-empty" role="alert">暂时无法加载单元。<button type="button" className="entry-link" onClick={() => { setCatalogError(false); setRetry((n) => n + 1) }}>重试</button></p>}
            {!index && !catalogError && <p className="dashboard-empty" role="status">正在加载单元…</p>}
            {index && bookUnits.length === 0 && <p className="dashboard-empty">这一册还没有单元。</p>}
            <div className="unit-list">
              {bookUnits.map((u, i) => {
                const id = u.unit.id
                const pct = progressOf(id)
                const pack = packs[id]
                const art = pack?.words.find((w) => w.image)?.image ?? pack?.unit.sticker
                const state = home?.units.find((x) => x.unitId === id)
                const n = starsFor(state?.wordCounts)
                return (
                  <Link key={id} to={unitPath(id)} className="unit-card" data-tone={i % 3}>
                    <span className="unit-illustration">
                      {art ? <img src={assetUrl(art)} alt="" width={80} height={80} loading="lazy" /> : <Icon name="book" size={30} />}
                    </span>
                    <span className="min-w-0">
                      <span className="unit-title font-display">{u.unit.title}</span>
                      <span className="unit-meta">{hasFinishedReading(state?.position?.reading) && pct === 0 && '点读已完成 · '}{u.wordCount} 个词 {pct >= 1 ? <Stars n={n} /> : pct > 0 && `· 学习中 ${Math.round(pct * 100)}%`}</span>
                      {pct > 0 && pct < 1 && <span className="unit-progress" aria-hidden="true"><span style={{ width: `${pct * 100}%` }} /></span>}
                    </span>
                    <span className="unit-arrow"><Icon name="arrow-right" size={21} /></span>
                  </Link>
                )
              })}
            </div>
          </section>

          <div className="dashboard-aside">
            <section className="dashboard-section review-panel" aria-labelledby="review-heading">
              <div className="dashboard-heading">
                <span className="heading-icon"><Icon name="review" size={22} /></span>
                <h2 id="review-heading">今日复习</h2>
              </div>
              <div className="review-summary">
                <div>
                  <strong>{!home ? '正在加载' : reviewCount > 0 ? `${reviewCount} 个词待复习` : relearnCount > 0 ? `${relearnCount} 个词要再学一次` : review?.allDone ? '今天的复习完成啦！' : '今天不用复习'}</strong>
                  {reviewCount > 0 && <p>大约 {Math.max(1, minutes)} 分钟{relearnCount > 0 && ` · ${relearnCount} 个词要再学一次`}</p>}
                  {home && !hasReview && <p>可以去学习新单元啦。</p>}
                </div>
                <Mascot size={88} mood={hasReview ? 'think' : 'happy'} />
              </div>
              {hasReview && <Link className="btn review-action" to="/review">开始复习 <Icon name="arrow-right" size={19} /></Link>}
            </section>
            <section className="dashboard-section homework-panel" aria-labelledby="assignments-heading">
              <div className="dashboard-heading">
                <span className="heading-icon assignment-icon"><Icon name="pin" size={21} /></span>
                <h2 id="assignments-heading">老师布置的</h2>
                <button type="button" className="refresh-homework" aria-label="刷新作业"
                  disabled={loading || refreshingHome} onClick={refreshHomework}>
                  {loading || refreshingHome ? '刷新中' : '刷新'}
                </button>
              </div>
              {home && homeError && <p role="alert" className="dashboard-empty">单元和测试可能有更新，请再刷新一次。</p>}
              {failed ? <p role="alert" className="dashboard-empty">听写作业暂时没加载好。<button type="button" className="entry-link" onClick={retryDictations}>重试</button></p>
                : !dictations && <p role="status" className="dashboard-empty">正在查看听写作业…</p>}
              {home && !homeError && index && dictations && !failed && !assignments.length && !tests.length && !dictations.length &&
                <p className="dashboard-empty">老师还没有布置作业。</p>}
              {waiting.map((d) => <DictationCard key={d.id} item={d} now={now} />)}
              {openTests.map((t) => {
                const overdue = !!t.dueAt && new Date(t.dueAt).getTime() < now
                return (
                  <Link key={t.id} to={`/test/${t.id}`} className="assignment-card test-card" data-test-id={t.id}>
                    <span>
                      <strong>毕业测试：{t.bookName}</strong>
                      <small className={overdue ? 'entry-error' : ''}>
                        {t.wordCount} 个词 · {t.dueAt ? `${overdue ? '已经过了截止时间' : '截止'} ${formatDue(t.dueAt)}` : '没有截止时间'} · {t.status === 'in_progress' ? `写到第 ${t.position} 个` : '未开始'}
                      </small>
                    </span>
                    <Icon name="arrow-right" size={18} />
                  </Link>
                )
              })}
              {assignments.map((a) => {
                const pct = Math.round(progressOf(a.unitId) * 100)
                const read = hasFinishedReading(home?.units.find(u => u.unitId === a.unitId)?.position?.reading)
                return (
                  <Link key={a.id} to={unitPath(a.unitId)} className="assignment-card">
                    <span>
                      <strong>{a.unit.unit.title}</strong>
                      <small className={a.overdue ? 'entry-error' : ''}>{a.dueLabel} · {a.progressStatus === 'completed' ? '已完成' : pct > 0 ? `进行中 ${Math.min(99,pct)}%` : intro?.unit.unit.id === a.unitId ? (intro.resume ? '继续点读' : '开始点读') : read ? '点读已完成' : '未开始'}</small>
                    </span>
                    <Icon name="arrow-right" size={18} />
                  </Link>
                )
              })}
              {submitted.map((d) => <DictationCard key={d.id} item={d} now={now} />)}
              {marked.slice(0, 2).map((d) => <DictationCard key={d.id} item={d} now={now} />)}
              {marked.length > 2 && <details>
                <summary className="history-toggle">以前的听写（{marked.length - 2}）</summary>
                {marked.slice(2).map((d) => <DictationCard key={d.id} item={d} now={now} />)}
              </details>}
              {doneTests.map((t) => (
                <Link key={t.id} to={`/test/${t.id}`} className="assignment-card test-card done" data-test-id={t.id}>
                  <span>
                    <strong>毕业测试：{t.bookName}</strong>
                    <small>已完成 · {t.percent ?? 0}%</small>
                  </span>
                  <Icon name="arrow-right" size={18} />
                </Link>
              ))}
            </section>
            <Link to={`/dictation/${DEMO_ID}`} className="practice-link">
              <span className="heading-icon"><Icon name="headphones" size={22} /></span>
              <span>
                <strong>自己练听写</strong>
                <small>{practice.stage === 'listen' ? `听写中 · 第 ${practice.pos + 1} 个` : practice.stage === 'result' ? '查看答案' : '自己对答案'} · 不交给老师</small>
              </span>
              <Icon name="arrow-right" size={18} />
            </Link>
          </div>
        </div>
      </main>
    </StudentShell>
  )
}

/** Refresh on return from another tab and after reconnection. Keep any visible work on failure. */
function useDictations(studentId: string) {
  const [data, setData] = useState<{ owner: string; items?: Assignment[]; failed: boolean }>()
  const [loading, setLoading] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let version = 0
    const load = () => {
      setLoading(true)
      const request = ++version
      void call(api.GET('/me/dictations')).then(
        ({ items }) => { if (version === request) setData({ owner: studentId, items, failed: false }) },
        () => {
          if (version === request) setData((last) => ({
            owner: studentId, items: last?.owner === studentId ? last.items : undefined, failed: true,
          }))
        },
      ).finally(() => { if (version === request) setLoading(false) })
    }
    load()
    // The teacher can check a child in and assign work while this tablet is
    // already on the home page. Refresh both kinds of assignments together.
    const refreshAll = () => {
      if (document.hidden || !navigator.onLine) return
      load()
      void useSession.getState().loadHome()
    }
    const timer = window.setInterval(refreshAll, 30_000)
    window.addEventListener('online', refreshAll)
    window.addEventListener('focus', refreshAll)
    return () => {
      version++
      window.clearInterval(timer)
      window.removeEventListener('online', refreshAll)
      window.removeEventListener('focus', refreshAll)
    }
  }, [studentId, refresh])
  const mine = data?.owner === studentId ? data : undefined
  return { items: mine?.items, failed: mine?.failed, loading, retry: () => setRefresh((n) => n + 1) }
}

function DictationCard({ item, now }: { item: Assignment; now: number }) {
  const saved = readProgress(item.studentId, item.id, item)
  const label = item.status === 'published' ? '查看听写结果' : item.status === 'submitted' ? '已交给老师，等结果'
    : saved.stage === 'photos' ? '拍照交作业' : saved.stage === 'listen' ? `继续第 ${saved.pos + 1} 个` : '开始听写'
  const due = item.status === 'assigned' && item.dueAt
  return (
    <Link to={`/dictation/${item.id}`} className="assignment-card" data-dictation={item.status}>
      <span>
        <strong>{item.title}</strong>
        <small>听写 · {item.words.length} 个词{due && ` · ${Date.parse(due) < now ? '已过截止时间' : '截止'} ${formatDue(due)}`}</small>
        <span className="homework-status">{label}</span>
      </span>
      <Icon name="arrow-right" size={18} />
    </Link>
  )
}

/** Books of the catalog in order (units are already sorted by book). */
function booksOf(index: ContentIndex | null): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = []
  for (const u of index?.units ?? []) if (!out.some((b) => b.id === u.book.id)) out.push({ id: u.book.id, name: u.book.name })
  return out
}

function formatDue(iso: string): string {
  const d = new Date(iso)
  const wk = '日一二三四五六'[d.getDay()]
  return `${d.getMonth() + 1}月${d.getDate()}日（周${wk}）`
}

/* ------------------------------------------------------------------ unit complete */

export function UnitCompletePage() {
  const { unitId = '' } = useParams()
  const nav = useNavigate()
  const [pack, setPack] = useState<Pack | null>(null)
  const home = useSession((s) => s.home)
  const completed = home?.units.some((u) => u.unitId === unitId && u.status === 'completed')
    || collectionStore.load().stickers.includes(unitId)
  useEffect(() => {
    if (!completed) return
    let active = true
    void loadPack(unitId).then((p) => { if (active) setPack(p) }).catch(() => undefined)
    sfx('win')
    return () => { active = false }
  }, [unitId, completed])
  if (!completed) return home ? <Navigate to="/home" replace /> : <p role="status">正在加载学习进度…</p>
  return (
    <main className="entry-screen">
      <section className="welcome-card relative overflow-hidden">
        <StarBurst show count={18} />
        <div className="welcome-art"><Mascot size={186} mood="celebrate" /></div>
        <h1 className="font-display">单元完成！</h1>
        <p className="text-lg">{pack?.unit.title}</p>
        <div className="flex gap-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <motion.span key={i} initial={{ opacity: 0, scale: .7 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.25 + i * 0.16, type: 'spring' }}>
              <StarShape size={43} />
            </motion.span>
          ))}
        </div>
        {pack && (
          <div className="my-5 w-full rounded-2xl bg-bg-deep px-5 py-3 flex items-center gap-3 text-left">
            <StickerArt pack={pack} size={72} />
            <div>
              <p className="text-sm text-ink-soft">获得贴纸</p>
              <p className="font-display">{pack.unit.title.replace(/^Unit \d+\s*/, '')}</p>
            </div>
          </div>
        )}
        <div className="flex flex-wrap justify-center gap-3 mt-3">
          <Button tone="white" onClick={() => nav('/collection')}>看收集册</Button>
          <Button tone="grass" onClick={() => nav('/home')}>回到首页</Button>
        </div>
      </section>
    </main>
  )
}

/* ------------------------------------------------------------------ collection */

function StickerArt({ pack, size }: { pack: Pack; size: number }) {
  if (pack.unit.sticker) {
    return <img src={assetUrl(pack.unit.sticker)} alt="" width={size} height={size} className="inline-block" draggable={false} />
  }
  const w = pack.words.find((x) => x.image)
  return (
    <div className="rounded-full bg-white border-[3px] border-[var(--line)] shadow-[var(--shadow-pop)] p-2 inline-flex" style={{ width: size, height: size }}>
      {w?.image && <img src={assetUrl(w.image)} alt="" className="w-full h-full" draggable={false} />}
    </div>
  )
}

export function CollectionPage() {
  const home = useSession((s) => s.home)
  const [packs, setPacks] = useState<Pack[]>([])
  const [mastered, setMastered] = useState<Set<string>>(() => new Set(collectionStore.load().exceptionWords))
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  // Keep already loaded stickers visible if another pack or its mastery data is unavailable.
  useEffect(() => {
    let active = true
    const fail = () => { if (active) setFailed(true) }
    void loadIndex().then(async (idx) => {
      if (!active) return
      await Promise.all(idx.units.flatMap(({ unit }) => [
        loadPack(unit.id).then((pack) => {
          if (active) setPacks((ps) => ps.some((x) => x.unit.id === unit.id) ? ps : [...ps, pack].sort((x, y) => x.unit.order - y.unit.order))
        }).catch(fail),
        call(api.GET('/me/word-states', { params: { query: { unitId: unit.id } } })).then((r) => {
          if (active) setMastered((m) => new Set([...m, ...r.items.filter((w) => w.hasMasteredOnce).map((w) => w.wordId)]))
        }).catch(fail),
      ]))
    }).catch(fail).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [retry])
  const completedUnits = new Set([...collectionStore.load().stickers, ...(home?.units.filter((u) => u.status === 'completed').map((u) => u.unitId) ?? [])])
  const collected = { exceptionWords: [...mastered] }
  const exceptionWords = packs.flatMap((p) => p.words.filter((w) => w.isException))
  return (
    <StudentShell>
      <main className="dashboard">
        <header className="page-top"><h1>我的收集册</h1></header>
        {failed && <p role="alert" className="entry-error">收集册有些内容没加载成功。 <button type="button" className="entry-link" onClick={() => { setLoading(true); setFailed(false); setRetry((n) => n + 1) }}>重试</button></p>}
        {loading && <p role="status" className="dashboard-empty">正在加载收集册…</p>}
        <div className="collection-sections">
          <section className="sticker p-6">
            <h2 className="font-display text-2xl mb-4">贴纸（完成单元获得）</h2>
            <div className="flex gap-4 flex-wrap">
              {packs.map((p) => (
                <div key={p.unit.id} title={p.unit.title} className={`w-[120px] h-[120px] rounded-3xl flex items-center justify-center ${completedUnits.has(p.unit.id) ? '' : 'grayscale opacity-30'}`}>
                  <StickerArt pack={p} size={110} />
                </div>
              ))}
              {!loading && !failed && !packs.length && <p className="text-ink-soft">完成单元后，贴纸会出现在这里。</p>}
            </div>
          </section>
          <section className="sticker p-6">
            <h2 className="font-display text-2xl mb-1">特别词角色</h2>
            <p className="text-ink-soft mb-4">不按规则读的词，第一次记住后就会变成小伙伴！</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              {exceptionWords.map((w) => {
                const got = collected.exceptionWords.includes(w.id)
                return (
                  <motion.div key={w.id} whileHover={{ rotate: got ? -3 : 0 }} className={`rounded-3xl border border-[var(--line)] p-3 sm:p-5 flex flex-col items-center gap-2 ${got ? 'bg-[#FFF3C4]' : 'bg-white/60'}`}>
                    <ExceptionBuddy word={w.text} collected={got} />
                    {got ? <JoinedWord word={w} size="sm" /> : null}
                    <span className="text-ink-soft">{got ? w.zh : '还没收集'}</span>
                  </motion.div>
                )
              })}
            </div>
            <p className="text-sm text-ink-soft mt-4">在拼写环节一次拼对特别词即可收集。</p>
          </section>
        </div>
      </main>
    </StudentShell>
  )
}
