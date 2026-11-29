import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { isAudioUnlocked, sfx, unlockAudio } from '../lib/audio'
import { assetUrl, loadIndex, loadPack, type Pack } from '../lib/content'
import { Icon, StarShape } from '../components/Icon'
import { collectionStore, progressStore, useSession } from '../lib/session'
import type { ContentIndex } from '../gen/content.zod'
import { Mascot } from '../components/Mascot'
import { chooseCompanion, chosenCompanion, companionName, COMPANIONS, useCompanion, type CompanionId } from '../lib/companion'
import { ExceptionBuddy, StudyArt } from '../components/StudyArt'
import { Button, Pill, StarBurst } from '../components/ui'
import { JoinedWord } from '../components/Block'
import { buildPlan } from '../learn/plan'
import { api, call, ApiFailure } from '../lib/api'

/* ------------------------------------------------------------------ guards */

export function RequireStudent({ children }: { children: ReactNode }) {
  const student = useSession((s) => s.student)
  const status = useSession((s) => s.status)
  const loc = useLocation()
  if (status === 'unknown')
    return (
      <div className="paper h-full flex items-center justify-center">
        <Mascot size={120} mood="think" />
      </div>
    )
  if (!student) return <Navigate to="/login" replace />
  if (!isAudioUnlocked() && loc.pathname !== '/start') return <Navigate to={`/start?next=${encodeURIComponent(loc.pathname)}`} replace />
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
  const field = 'w-full h-[68px] rounded-3xl border-[3px] border-[var(--line)] bg-white px-6 text-3xl font-word outline-none focus:ring-4 focus:ring-sun'
  return (
    <div className="paper min-h-full flex items-center justify-center p-4">
      <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="sticker w-full max-w-[520px] p-8 flex flex-col items-center gap-5">
        <Mascot size={120} mood="wave" />
        <h1 className="font-display text-4xl">芽芽单词</h1>
        <label className="w-full">
          <span className="text-xl text-ink-soft">学号</span>
          <input className={field} inputMode="numeric" autoComplete="username" value={num} onChange={(e) => setNum(e.target.value)} />
        </label>
        <label className="w-full">
          <span className="text-xl text-ink-soft">密码</span>
          <input className={field} type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
        </label>
        <AnimatePresence>{err && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-xl text-coral">{err}</motion.p>}</AnimatePresence>
        <Button tone="grass" size="lg" className="w-full" onClick={() => void submit()} disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </Button>
        <Link to="/teacher" className="text-ink-soft underline text-lg py-2">
          老师入口 →
        </Link>
      </motion.div>
    </div>
  )
}

/* ------------------------------------------------------------------ start */

export function StartPage() {
  const nav = useNavigate()
  const loc = useLocation()
  const student = useSession((s) => s.student)
  const params = new URLSearchParams(loc.search)
  const next = params.get('next') || '/home'
  const [picking, setPicking] = useState(() => params.get('pick') === '1' || !chosenCompanion(student?.id))
  const companion = useCompanion()
  if (!student) return <Navigate to="/login" replace />
  if (picking)
    return (
      <CompanionPicker
        initial={chosenCompanion(student.id)}
        onDone={(id) => {
          chooseCompanion(student.id, id)
          sfx('win')
          setPicking(false)
        }}
      />
    )
  return (
    <div className="paper min-h-full flex flex-col items-center justify-center gap-8 p-4">
      <Mascot size={200} mood="wave" />
      <motion.h1 initial={{ scale: 0.8 }} animate={{ scale: 1 }} className="font-display text-5xl text-center">
        {student.displayName}，你好！
      </motion.h1>
      <motion.div animate={{ scale: [1, 1.06, 1] }} transition={{ repeat: Infinity, duration: 1.6 }}>
        <button
          type="button"
          className="btn bg-sun text-5xl px-20 py-8"
          onClick={() => {
            unlockAudio()
            sfx('win')
            nav(next, { replace: true })
          }}
        >
          开始 ▶
        </button>
      </motion.div>
      <button type="button" className="text-ink-soft text-lg underline underline-offset-4" onClick={() => setPicking(true)}>
        换一个伙伴（现在是{companionName(companion)}）
      </button>
    </div>
  )
}

/** First visit (or 换伙伴): the child picks which companion learns with them. */
function CompanionPicker({ initial, onDone }: { initial: CompanionId | null; onDone: (id: CompanionId) => void }) {
  const [sel, setSel] = useState<CompanionId | null>(initial)
  return (
    <div className="paper min-h-full flex flex-col items-center justify-center gap-6 sm:gap-8 p-4">
      <h1 className="font-display text-4xl sm:text-5xl text-center">选一个伙伴，陪你一起学！</h1>
      <div className="grid grid-cols-3 gap-3 sm:gap-6 w-full max-w-[860px]" role="radiogroup" aria-label="选择伙伴">
        {COMPANIONS.map((c) => {
          const on = sel === c.id
          return (
            <motion.button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-companion={c.id}
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                sfx('tap')
                setSel(c.id)
              }}
              className={`sticker flex flex-col items-center gap-1 sm:gap-2 px-2 py-4 sm:p-6 transition-colors ${on ? 'bg-[#FFF3D6] ring-4 ring-sun' : 'bg-white'}`}
            >
              <span className="w-full aspect-square flex items-center justify-center">
                <Mascot companion={c.id} mood={on ? 'happy' : 'idle'} size={180} className="max-w-full max-h-full" />
              </span>
              <span className="font-display text-2xl sm:text-3xl">{c.name}</span>
              <span className="text-ink-soft text-sm sm:text-base">{c.blurb}</span>
            </motion.button>
          )
        })}
      </div>
      <Button size="lg" className="px-14" disabled={!sel} onClick={() => sel && onDone(sel)}>
        {sel ? `就选${companionName(sel)}！` : '点一个伙伴'}
      </Button>
    </div>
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
function useUnitProgress(unitIds: string[]) {
  const cfg = useSession((s) => s.config)
  const home = useSession((s) => s.home)
  const [packs, setPacks] = useState<Record<string, Pack>>({})
  const key = unitIds.join(',')
  useEffect(() => {
    for (const id of key ? key.split(',') : []) void loadPack(id).then((p) => setPacks((x) => (x[id] ? x : { ...x, [id]: p })))
  }, [key])
  return (unitId: string) => {
    const p = packs[unitId]
    if (!p) return 0
    const done = home?.units.find((u) => u.unitId === unitId)?.status === 'completed'
    if (done) return 1
    const saved = progressStore.load(unitId)
    return saved ? saved.stepIndex / (buildPlan(p, cfg).length - 1) : 0
  }
}

export function HomePage() {
  const nav = useNavigate()
  const student = useSession((s) => s.student)!
  const logout = useSession((s) => s.logout)
  const [index, setIndex] = useState<ContentIndex | null>(null)
  useEffect(() => void loadIndex().then(setIndex), [])
  const home = useSession((s) => s.home)
  useEffect(() => void useSession.getState().loadHome(), [])
  // 单元地图 opens on the student's current book (set by the teacher); every book stays reachable
  const books = booksOf(index)
  const [bookPick, setBookPick] = useState<string | null>(null)
  const bookId = (bookPick && books.some((b) => b.id === bookPick) ? bookPick : null) ?? (books.some((b) => b.id === home?.currentBookId) ? home!.currentBookId : books[0]?.id)
  const bookIdx = books.findIndex((b) => b.id === bookId)
  const book = books[bookIdx]
  const bookUnits = index?.units.filter((u) => u.book.id === bookId) ?? []
  const progressOf = useUnitProgress([...new Set([...bookUnits.map((u) => u.unit.id), ...(home?.assignments ?? []).map((a) => a.unitId)])])
  const assignments = (home?.assignments ?? []).flatMap((assignment) => {
    const unit = index?.units.find((entry) => entry.unit.id === assignment.unitId)
    // server time, so a wrong tablet clock can't hide (or invent) an overdue task
    const now = home?.serverTime ? new Date(home.serverTime).getTime() : Date.now()
    const overdue = !!assignment.dueAt && assignment.progressStatus !== 'completed' && new Date(assignment.dueAt).getTime() < now
    const dueLabel = assignment.dueAt ? `${overdue ? '已经过了截止时间' : '截止'} ${formatDue(assignment.dueAt)}` : '没有截止时间'
    return unit ? [{ ...assignment, unit, dueLabel, overdue }] : []
  })
  const review = home?.review
  const reviewCount = review?.remainingCount ?? 0
  const minutes = review?.estimatedMinutes ?? 0
  const relearnCount = home?.relearnCount ?? 0

  return (
    <div className="paper min-h-full">
      <header className="flex items-center gap-4 px-6 py-4">
        <button type="button" aria-label="换一个伙伴" title="换一个伙伴" onClick={() => nav('/start?pick=1&next=/home')}>
          <Mascot size={72} />
        </button>
        <div className="flex-1">
          <h1 className="font-display text-3xl">{student.displayName}，今天也加油！</h1>
          <p className="text-ink-soft">学号 {student.studentNumber}</p>
        </div>
        <Link to="/collection" className="btn bg-white text-xl px-5 py-3 flex items-center gap-2">
          <Icon name="book" size={24} /> 收集册
        </Link>
        <button type="button" className="btn bg-white text-lg px-4 py-3" onClick={() => void logout().then(() => nav('/login'))}>
          退出
        </button>
      </header>

      <main className="px-6 pb-10 grid gap-6 max-w-[1100px] mx-auto lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col gap-6">
          {/* review card (spec 7.6) */}
          {reviewCount > 0 || relearnCount > 0 ? (
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => nav('/review')}
              className="sticker text-left p-6 bg-[#E9F7FF] flex items-center gap-5"
            >
              <div className="w-[72px] h-[72px] rounded-2xl bg-sky/30 flex items-center justify-center text-ink"><Icon name="review" size={44} /></div>
              <div className="flex-1">
                {reviewCount > 0 ? (
                  <>
                    <p className="font-display text-2xl">今天要复习 {reviewCount} 个词</p>
                    <p className="text-ink-soft text-lg">
                      大约 {Math.max(1, minutes)} 分钟{relearnCount > 0 ? `，还有 ${relearnCount} 个词要再学一次` : ''}
                    </p>
                  </>
                ) : (
                  <p className="font-display text-2xl">有 {relearnCount} 个词要再学一次</p>
                )}
              </div>
              <span className="btn bg-sky px-5 py-2 text-xl">开始</span>
            </motion.button>
          ) : (
            <div className="sticker p-6 bg-[#E9F7FF] flex items-center gap-5">
              <img src="/art/review-done.png" alt="" width={84} height={84} draggable={false} />
              <div>
                <p className="font-display text-2xl">{review?.allDone ? '今天的复习完成啦！' : '今天没有要复习的词'}</p>
                <p className="text-ink-soft text-lg">去学习新单元吧</p>
              </div>
            </div>
          )}

          {/* assignments */}
          <div className="sticker p-6">
            <h2 className="font-display text-2xl mb-3 flex items-center gap-2"><Icon name="pin" size={26} className="text-coral" />老师布置的</h2>
            {index && assignments.length === 0 && (
              <div className="flex items-center gap-3 text-ink-soft">
                <StudyArt kind="assignments" size={76} />
                <p>老师还没有布置任务</p>
              </div>
            )}
            {assignments.map((a) => {
                const pct = Math.round(progressOf(a.unitId) * 100)
                return (
                  <button key={a.id} type="button" onClick={() => nav(`/unit/${a.unitId}`)} className="w-full text-left rounded-2xl bg-bg-deep p-4 flex items-center gap-4 min-h-[72px]">
                    <div className="flex-1">
                      <p className="font-display text-xl">{a.unit.unit.title}</p>
                      <p className={a.overdue ? 'text-[#c2410c] font-semibold' : 'text-ink-soft'}>{a.dueLabel}</p>
                    </div>
                    <Pill className="bg-white">{pct >= 100 ? <><StarShape size={18} />已完成</> : pct > 0 ? `进行中 ${pct}%` : '未开始'}</Pill>
                  </button>
                )
              })}
          </div>
        </div>

        {/* unit map */}
        <div className="sticker p-6">
          <h2 className="font-display text-2xl mb-4 flex items-center gap-2"><Icon name="map" size={26} className="text-teal" />单元地图{book ? ` · ${book.name}` : ''}</h2>
          {books.length > 1 && (
            <div className="flex items-center gap-2 mb-5" role="tablist" aria-label="选择册">
              <button type="button" aria-label="上一册" disabled={bookIdx <= 0} onClick={() => setBookPick(books[bookIdx - 1].id)} className="btn bg-white text-xl w-[56px] h-[56px] !p-0 shrink-0 disabled:opacity-30">
                ‹
              </button>
              <div className="flex-1 flex gap-2 overflow-x-auto">
                {books.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    role="tab"
                    aria-selected={b.id === bookId}
                    onClick={() => setBookPick(b.id)}
                    className={`shrink-0 rounded-2xl border-[3px] px-4 min-h-[56px] font-display text-lg ${b.id === bookId ? 'border-[var(--line)] bg-sun' : 'border-transparent bg-bg-deep text-ink-soft'}`}
                  >
                    {b.name}
                  </button>
                ))}
              </div>
              <button type="button" aria-label="下一册" disabled={bookIdx < 0 || bookIdx >= books.length - 1} onClick={() => setBookPick(books[bookIdx + 1].id)} className="btn bg-white text-xl w-[56px] h-[56px] !p-0 shrink-0 disabled:opacity-30">
                ›
              </button>
            </div>
          )}
          <div className="relative flex flex-col gap-5">
            {bookUnits.map((u, i) => {
              const pct = progressOf(u.unit.id)
              return (
                <motion.button
                  key={u.unit.id}
                  type="button"
                  initial={{ x: -20, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  transition={{ delay: i * 0.05 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => nav(`/unit/${u.unit.id}`)}
                  className={`flex items-center gap-4 ${i % 2 ? 'ml-16' : ''}`}
                >
                  <UnitBubble pct={pct} label={String(u.unit.order)} />
                  <div className="text-left">
                    <p className="font-display text-xl">{u.unit.title}</p>
                    <p className="text-ink-soft flex items-center gap-1">{u.wordCount} 个词 · {pct >= 1 ? <Stars n={starsFor(home?.units.find((x) => x.unitId === u.unit.id)?.wordCounts)} /> : pct > 0 ? '学习中' : '去学习'}</p>
                  </div>
                </motion.button>
              )
            })}
          </div>
        </div>
      </main>
    </div>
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

function UnitBubble({ pct, label }: { pct: number; label: string }) {
  const r = 34
  const c = 2 * Math.PI * r
  return (
    <svg width="84" height="84" viewBox="0 0 84 84" className="shrink-0">
      <circle cx="42" cy="42" r={r} fill="#fff" stroke="var(--line)" strokeWidth="3" />
      <circle cx="42" cy="42" r={r} fill="none" stroke="var(--grass)" strokeWidth="8" strokeDasharray={`${c * pct} ${c}`} transform="rotate(-90 42 42)" strokeLinecap="round" />
      {pct >= 1 ? (
        <path transform="translate(24 23) scale(1.5)" d="M12 2.5l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17l-5.6 2.9 1.1-6.3L2.9 9.2l6.3-.9z" fill="var(--sun)" stroke="var(--line)" strokeWidth="1.4" strokeLinejoin="round" />
      ) : (
        <text x="42" y="52" textAnchor="middle" fontSize="28" fontFamily="Fredoka" fontWeight="600" fill="var(--ink)">
          {label}
        </text>
      )}
    </svg>
  )
}

/* ------------------------------------------------------------------ unit complete */

export function UnitCompletePage() {
  const { unitId = '' } = useParams()
  const nav = useNavigate()
  const [pack, setPack] = useState<Pack | null>(null)
  useEffect(() => {
    collectionStore.add('stickers', unitId)
    void loadPack(unitId).then(setPack)
    sfx('win')
  }, [unitId])
  return (
    <div className="paper min-h-full flex flex-col items-center justify-center gap-6 p-4 relative overflow-hidden">
      <StarBurst show count={18} />
      <Mascot size={180} mood="celebrate" />
      <motion.h1 initial={{ scale: 0.5 }} animate={{ scale: [0.5, 1.2, 1] }} className="font-display text-5xl text-center">
        单元完成！
      </motion.h1>
      <p className="text-2xl text-ink-soft">{pack?.unit.title}</p>
      <div className="flex gap-3 text-6xl">
        {[0, 1, 2].map((i) => (
          <motion.span key={i} initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ delay: 0.4 + i * 0.25, type: 'spring' }}>
            <StarShape size={64} />
          </motion.span>
        ))}
      </div>
      <motion.div initial={{ y: 40, opacity: 0, rotate: -6 }} animate={{ y: 0, opacity: 1, rotate: -3 }} transition={{ delay: 1.3 }} className="sticker px-8 py-5 text-center">
        {pack && <StickerArt pack={pack} size={120} />}
        <p className="font-display text-xl mt-1">获得贴纸：{pack?.unit.title.replace(/^Unit \d+\s*/, '')}</p>
      </motion.div>
      <div className="flex gap-4 mt-2">
        <Button tone="white" onClick={() => nav('/collection')}>
          看收集册
        </Button>
        <Button tone="grass" onClick={() => nav('/home')}>
          回到首页
        </Button>
      </div>
    </div>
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
  const nav = useNavigate()
  const home = useSession((s) => s.home)
  const [packs, setPacks] = useState<Pack[]>([])
  const [mastered, setMastered] = useState<Set<string>>(() => new Set(collectionStore.load().exceptionWords))
  // every unit of the textbook; special-word characters unlock when the server says the
  // word was mastered once (spec 9.5)
  useEffect(() => {
    void loadIndex().then((idx) => {
      for (const u of idx.units) {
        void loadPack(u.unit.id).then((p) => setPacks((ps) => (ps.some((x) => x.unit.id === p.unit.id) ? ps : [...ps, p].sort((x, y) => x.unit.order - y.unit.order))))
        void call(api.GET('/me/word-states', { params: { query: { unitId: u.unit.id } } }))
          .then((r) => setMastered((m) => new Set([...m, ...r.items.filter((w) => w.hasMasteredOnce).map((w) => w.wordId)])))
          .catch(() => undefined)
      }
    })
  }, [])
  const completedUnits = new Set([...collectionStore.load().stickers, ...(home?.units.filter((u) => u.status === 'completed').map((u) => u.unitId) ?? [])])
  const collected = { exceptionWords: [...mastered] }
  const exceptionWords = packs.flatMap((p) => p.words.filter((w) => w.isException))
  return (
    <div className="paper min-h-full">
      <header className="flex items-center gap-4 px-6 py-4">
        <button type="button" className="btn bg-white text-2xl w-[56px] h-[56px] !p-0" onClick={() => nav('/home')} aria-label="返回">
          ←
        </button>
        <h1 className="font-display text-3xl flex items-center gap-2"><Icon name="book" size={32} />我的收集册</h1>
      </header>
      <main className="px-6 pb-10 max-w-[1000px] mx-auto flex flex-col gap-6">
        <section className="sticker p-6">
          <h2 className="font-display text-2xl mb-4">贴纸（完成单元获得）</h2>
          <div className="flex gap-4 flex-wrap">
            {packs.map((p) => (
              <div key={p.unit.id} title={p.unit.title} className={`w-[120px] h-[120px] rounded-3xl flex items-center justify-center ${completedUnits.has(p.unit.id) ? '' : 'grayscale opacity-30'}`}>
                <StickerArt pack={p} size={110} />
              </div>
            ))}
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="w-[120px] h-[120px] rounded-3xl border-[3px] border-dashed border-ink/20 flex items-center justify-center text-4xl text-ink/20">
                ?
              </div>
            ))}
          </div>
        </section>
        <section className="sticker p-6">
          <h2 className="font-display text-2xl mb-1">特别词角色</h2>
          <p className="text-ink-soft mb-4">不按规则读的词，第一次记住后就会变成小伙伴！</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {exceptionWords.map((w) => {
              const got = collected.exceptionWords.includes(w.id)
              return (
                <motion.div key={w.id} whileHover={{ rotate: got ? -3 : 0 }} className={`rounded-3xl border-[3px] border-[var(--line)] p-5 flex flex-col items-center gap-2 ${got ? 'bg-[#FFF3C4]' : 'bg-white/60'}`}>
                  <ExceptionBuddy word={w.text} collected={got} />
                  {got ? <JoinedWord word={w} size="sm" /> : null}
                  <span className="text-ink-soft">{got ? w.zh : '还没收集'}</span>
                </motion.div>
              )
            })}
          </div>
          <p className="text-sm text-ink-soft mt-4">在拼写环节一次拼对特别词即可收集。</p>
        </section>
      </main>
    </div>
  )
}
