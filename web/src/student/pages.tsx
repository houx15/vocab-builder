import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { isAudioUnlocked, sfx, unlockAudio } from '../lib/audio'
import { assetUrl, loadIndex, loadPack, type Pack } from '../lib/content'
import { Icon, StarShape } from '../components/Icon'
import { collectionStore, progressStore, useSession } from '../lib/session'
import type { ContentIndex } from '../gen/content.zod'
import { Mascot } from '../components/Mascot'
import { Button, Pill, StarBurst } from '../components/ui'
import { JoinedWord } from '../components/Block'
import { buildPlan } from '../learn/plan'
import { MOCK_ASSIGNMENTS, MOCK_LOCKED_UNITS } from '../mock/student'

/* ------------------------------------------------------------------ guards */

export function RequireStudent({ children }: { children: ReactNode }) {
  const student = useSession((s) => s.student)
  const loc = useLocation()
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
  const submit = () => {
    if (!num.trim() || !pw.trim()) {
      setErr('请输入学号和密码哦～')
      return
    }
    // Prototype: any student number / password works.
    login({ studentNumber: num.trim(), displayName: '小同学' })
    nav('/start')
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
        <Button tone="grass" size="lg" className="w-full" onClick={submit}>
          登录
        </Button>
        <p className="text-ink-soft text-base">原型阶段：随便输入学号和密码即可</p>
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
  const next = new URLSearchParams(loc.search).get('next') || '/home'
  if (!student) return <Navigate to="/login" replace />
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
    </div>
  )
}

/* ------------------------------------------------------------------ home */

function useUnitProgress(index: ContentIndex | null) {
  const cfg = useSession((s) => s.config)
  const [packs, setPacks] = useState<Record<string, Pack>>({})
  useEffect(() => {
    if (!index) return
    for (const u of index.units) void loadPack(u.unit.id).then((p) => setPacks((x) => ({ ...x, [u.unit.id]: p })))
  }, [index])
  return (unitId: string) => {
    const p = packs[unitId]
    if (!p) return 0
    const done = collectionStore.load().stickers.includes(unitId)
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
  const progressOf = useUnitProgress(index)
  const reviewCount = 8 // mock: GET /me/home → today's review count
  const minutes = Math.max(1, Math.round((reviewCount * 4) / 60))

  return (
    <div className="paper min-h-full">
      <header className="flex items-center gap-4 px-6 py-4">
        <Mascot size={72} />
        <div className="flex-1">
          <h1 className="font-display text-3xl">{student.displayName}，今天也加油！</h1>
          <p className="text-ink-soft">学号 {student.studentNumber}</p>
        </div>
        <Link to="/collection" className="btn bg-white text-xl px-5 py-3 flex items-center gap-2">
          <Icon name="book" size={24} /> 收集册
        </Link>
        <button type="button" className="btn bg-white text-lg px-4 py-3" onClick={() => { logout(); nav('/login') }}>
          退出
        </button>
      </header>

      <main className="px-6 pb-10 grid gap-6 max-w-[1100px] mx-auto lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col gap-6">
          {/* review card (spec 7.6) */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => nav('/review')}
            className="sticker text-left p-6 bg-[#E9F7FF] flex items-center gap-5"
          >
            <div className="w-[72px] h-[72px] rounded-2xl bg-sky/30 flex items-center justify-center text-ink"><Icon name="review" size={44} /></div>
            <div className="flex-1">
              <p className="font-display text-2xl">今天要复习 {reviewCount} 个词</p>
              <p className="text-ink-soft text-lg">大约 {minutes} 分钟</p>
            </div>
            <span className="btn bg-sky px-5 py-2 text-xl">开始</span>
          </motion.button>

          {/* assignments */}
          <div className="sticker p-6">
            <h2 className="font-display text-2xl mb-3 flex items-center gap-2"><Icon name="pin" size={26} className="text-coral" />老师布置的</h2>
            {index &&
              MOCK_ASSIGNMENTS.map((a) => {
                const u = index.units.find((x) => x.unit.id === a.unitId)
                if (!u) return null
                const pct = Math.round(progressOf(a.unitId) * 100)
                return (
                  <button key={a.unitId} type="button" onClick={() => nav(`/unit/${a.unitId}`)} className="w-full text-left rounded-2xl bg-bg-deep p-4 flex items-center gap-4 min-h-[72px]">
                    <div className="flex-1">
                      <p className="font-display text-xl">{u.unit.title}</p>
                      <p className="text-ink-soft">截止 {a.dueLabel}</p>
                    </div>
                    <Pill className="bg-white">{pct >= 100 ? <><StarShape size={18} />已完成</> : pct > 0 ? `进行中 ${pct}%` : '未开始'}</Pill>
                  </button>
                )
              })}
          </div>
        </div>

        {/* unit map */}
        <div className="sticker p-6">
          <h2 className="font-display text-2xl mb-4 flex items-center gap-2"><Icon name="map" size={26} className="text-teal" />单元地图 · 三年级上册</h2>
          <div className="relative flex flex-col gap-5">
            {index?.units.map((u, i) => {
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
                    <p className="text-ink-soft flex items-center gap-1">{u.wordCount} 个词 · {pct >= 1 ? <><StarShape size={18} /><StarShape size={18} /><StarShape size={18} /></> : pct > 0 ? '学习中' : '去学习'}</p>
                  </div>
                </motion.button>
              )
            })}
            {MOCK_LOCKED_UNITS.map((u, i) => (
              <div key={u.order} className={`flex items-center gap-4 opacity-45 ${(i + 1) % 2 ? 'ml-16' : ''}`}>
                <UnitBubble pct={0} label={String(u.order)} />
                <div>
                  <p className="font-display text-xl">{u.title}</p>
                  <p className="text-ink-soft">原型：暂无内容</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  )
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

/** Placeholder "special word" character: a little blob buddy (final designs: see brief). */
function ExceptionBuddy({ got }: { got: boolean }) {
  return (
    <svg viewBox="0 0 80 80" width="80" height="80" aria-hidden className={got ? '' : 'opacity-25'}>
      <path d="M40 10c18 0 30 12 30 30S58 72 40 72 10 60 10 40 22 10 40 10z" fill={got ? '#FFD23F' : '#B8B8C8'} stroke="#2B2A4C" strokeWidth="3" />
      {got ? (
        <>
          <circle cx="31" cy="38" r="4" fill="#2B2A4C" />
          <circle cx="49" cy="38" r="4" fill="#2B2A4C" />
          <path d="M33 50 Q40 56 47 50" stroke="#2B2A4C" strokeWidth="3" fill="none" strokeLinecap="round" />
          <ellipse cx="25" cy="47" rx="4" ry="2.5" fill="#FF9AA2" />
          <ellipse cx="55" cy="47" rx="4" ry="2.5" fill="#FF9AA2" />
        </>
      ) : (
        <path d="M34 34a6 6 0 1 1 8 5.6c-1.4.6-2 1.4-2 3M40 50v.5" stroke="#2B2A4C" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      )}
    </svg>
  )
}

/** Placeholder sticker art: the unit's first illustrated word in a die-cut sticker frame (final art: see brief). */
function StickerArt({ pack, size }: { pack: Pack; size: number }) {
  const w = pack.words.find((x) => x.image)
  return (
    <div className="rounded-full bg-white border-[3px] border-[var(--line)] shadow-[var(--shadow-pop)] p-2 inline-flex" style={{ width: size, height: size }}>
      {w?.image && <img src={assetUrl(w.image)} alt="" className="w-full h-full" draggable={false} />}
    </div>
  )
}

export function CollectionPage() {
  const nav = useNavigate()
  const [pack, setPack] = useState<Pack | null>(null)
  const collected = useMemo(() => collectionStore.load(), [])
  useEffect(() => void loadPack('tb1-g3a-u1').then(setPack), [])
  const exceptionWords = pack?.words.filter((w) => w.isException) ?? []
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
            {pack && (
              <div className={`w-[120px] h-[120px] rounded-3xl flex items-center justify-center ${collected.stickers.includes(pack.unit.id) ? '' : 'grayscale opacity-30'}`}>
                <StickerArt pack={pack} size={110} />
              </div>
            )}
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
                  <ExceptionBuddy got={got} />
                  {got ? <JoinedWord word={w} size="sm" /> : <span className="font-word text-3xl text-ink/30">???</span>}
                  <span className="text-ink-soft">{got ? w.zh : '还没收集'}</span>
                </motion.div>
              )
            })}
          </div>
          <p className="text-sm text-ink-soft mt-4">原型：角色形象待设计（见 docs/mascot-and-animation-brief.md）。在拼写环节一次拼对特别词即可收集。</p>
        </section>
      </main>
    </div>
  )
}
