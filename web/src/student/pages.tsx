import { usePupilBack } from './pupilBack'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Brand } from '../components/Brand'
import { Icon, StarShape } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { Button, StarBurst } from '../components/ui'
import { ApiFailure } from '../lib/api'
import { sfx } from '../lib/audio'
import { assetUrl, loadPack, type Pack } from '../lib/content'
import { collectionStore, useSession } from '../lib/session'
import { isSproutKind, stageFromLeaves } from '../lib/sprout'
import { claimWateringOnce, syncGardenAfterEndWatering, type WateringRoutePayload } from '../lib/watering'
import { WateringMoment } from './WateringMoment'
import { SeedPickerScreen } from './SeedPicker'
import { StudentShell } from './StudentShell'
import './student.css'

/* ------------------------------------------------------------------ guards */

export function RequireStudent({ children }: { children: ReactNode }) {
  const student = useSession((s) => s.student)
  const status = useSession((s) => s.status)
  const garden = useSession((s) => s.garden)
  const gardenLoaded = useSession((s) => s.gardenLoaded)
  const gardenError = useSession((s) => s.gardenError)
  const loc = useLocation()
  const missingHome = useSession((s) => !s.home && s.homeError)
  if (status === 'unknown')
    return (
      <div className="paper h-full flex items-center justify-center">
        <Mascot size={120} mood="think" />
      </div>
    )
  if (!student) return <Navigate to="/login" replace />
  // Walk #2 + Codex 7: NO /start audio-unlock gate on reload! Open /start ONLY when the server
  // explicitly confirmed this pupil has not yet chosen a seed (garden !== null && !garden.sproutKind).
  if (gardenLoaded && !gardenError && garden !== null && !garden.sproutKind && loc.pathname !== '/start') {
    return <Navigate to={`/start?next=${encodeURIComponent(loc.pathname + loc.search + loc.hash)}`} replace />
  }
  if (missingHome && loc.pathname !== '/start') {
    return (
      <StudentShell>
        <main className="dashboard">
          <p role="alert">暂时无法加载学习进度，请检查网络后重试。</p>
          <Button tone="grass" onClick={() => void useSession.getState().loadHome()}>
            重试
          </Button>
        </main>
      </StudentShell>
    )
  }
  return <>{children}</>
}

/* ------------------------------------------------------------------ login */

export function LoginPage() {
  const nav = useNavigate()
  const student = useSession((s) => s.student)
  const garden = useSession((s) => s.garden)
  const login = useSession((s) => s.login)
  const [num, setNum] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (student && !busy) return <Navigate to={garden?.sproutKind ? '/home' : '/start'} replace />
  const submit = async () => {
    if (!num.trim() || !pw.trim()) {
      setErr('请输入学号和密码哦～')
      return
    }
    setBusy(true)
    setErr('')
    try {
      await login(num.trim(), pw)
      nav('/start', { replace: true })
    } catch (e) {
      setErr(e instanceof ApiFailure ? e.message : '登录失败，请再试一次。')
      setBusy(false)
    }
  }
  return (
    <main className="entry-screen">
      <div className="entry-card">
        <div className="entry-art">
          <Brand />
          <img src="/art/reading-garden.webp" alt="" width={1080} height={551} fetchPriority="high" />
          <p>和小芽一起学英语</p>
        </div>
        <form
          className="entry-form"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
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
          <AnimatePresence>
            {err && (
              <motion.p role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="entry-error">
                {err}
              </motion.p>
            )}
          </AnimatePresence>
          <Button type="submit" tone="grass" className="w-full" disabled={busy}>
            {busy ? '登录中…' : '登录'}
          </Button>
          <Link to="/teacher" className="entry-link">
            老师入口 <Icon name="arrow-right" size={17} />
          </Link>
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
  const garden = useSession((s) => s.garden)
  const gardenLoaded = useSession((s) => s.gardenLoaded)
  const gardenError = useSession((s) => s.gardenError)
  const params = new URLSearchParams(loc.search)
  const target = params.get('next') ?? ''
  const next = /^\/(?![/\\])/.test(target) ? target : '/home'
  const wantsPick = params.get('pick') === '1'

  useEffect(() => {
    if (student && !gardenLoaded) void useSession.getState().loadGarden()
  }, [student, gardenLoaded])

  if (!student) return <Navigate to="/login" replace />

  if (!gardenLoaded && !garden) {
    return (
      <main className="seed-screen">
        <p role="status" className="text-sm text-[var(--ink-soft)]">
          正在打开花园…
        </p>
      </main>
    )
  }

  // Codex 7: a failed garden fetch is NEVER treated as a new pupil! Let them enter Home (where retry lives).
  if (gardenError && !garden) {
    return <Navigate to={next} replace />
  }

  const currentKind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : null
  if (wantsPick || (garden !== null && !currentKind)) {
    return (
      <SeedPickerScreen
        initial={currentKind}
        switching={wantsPick && !!currentKind}
        onDone={() => nav(next, { replace: true })}
      />
    )
  }

  // Walk #2: already-planted pupil goes straight to home/target without an extra "进入花园" screen
  return <Navigate to={next} replace />
}

/* ------------------------------------------------------------------ unit complete */

function StickerArt({ pack, size }: { pack: Pack; size: number }) {
  if (pack.unit.sticker) {
    return <img src={assetUrl(pack.unit.sticker)} alt="" width={size} height={size} className="inline-block" draggable={false} />
  }
  const w = pack.words.find((x) => x.image)
  return (
    <div className="inline-flex rounded-full border-[3px] border-[var(--line)] bg-white p-2 shadow-[var(--shadow-pop)]" style={{ width: size, height: size }}>
      {w?.image && <img src={assetUrl(w.image)} alt="" className="h-full w-full" draggable={false} />}
    </div>
  )
}

export function UnitCompletePage() {
  const location = useLocation()
  const { unitId = '' } = useParams()
  const nav = useNavigate()
  const [pack, setPack] = useState<Pack | null>(null)
  const taskId = new URLSearchParams(location.search).get('task')
  const { back, to } = usePupilBack(!taskId && pack ? `/books/${pack.book.id}/units/${unitId}` : '/home')
  const home = useSession((s) => s.home)
  const garden = useSession((s) => s.garden)
  const studentId = useSession((s) => s.student?.id)
  const completed =
    home?.units.some((u) => u.unitId === unitId && u.status === 'completed') ||
    collectionStore.load().stickers.includes(unitId)

  const wateringState = (location.state as { watering?: WateringRoutePayload } | null)?.watering
  const [playWatering] = useState<boolean>(() =>
    wateringState ? claimWateringOnce(studentId, wateringState.eventKey) : false,
  )

  useEffect(() => {
    if (!completed) return
    let active = true
    void loadPack(unitId)
      .then((p) => {
        if (active) setPack(p)
      })
      .catch(() => undefined)
    void useSession.getState().loadGarden().then((g) => {
      if (playWatering) {
        useSession.getState().markGardenWell()
        syncGardenAfterEndWatering(studentId, g ?? useSession.getState().garden, wateringState?.gained ?? 0)
      }
    })
    if (playWatering) {
      useSession.getState().markGardenWell()
      syncGardenAfterEndWatering(studentId, useSession.getState().garden, wateringState?.gained ?? 0)
    }
    sfx('win')
    return () => {
      active = false
    }
  }, [unitId, completed, playWatering, studentId, wateringState?.gained])

  if (!completed) return home ? <Navigate to={to} replace /> : <p role="status">正在加载学习进度…</p>
  const sproutKind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'
  const sproutStage = stageFromLeaves(garden?.leaves ?? 0)

  return (
    <main className="entry-screen">
      <section className="welcome-card relative overflow-hidden">
        <StarBurst show count={18} />
        <div className="welcome-art">
          <WateringMoment
            kind={sproutKind}
            stage={sproutStage}
            fromMood={wateringState?.prevMood ?? 'well'}
            gained={wateringState?.gained ?? 0}
            play={playWatering}
            mode="complete"
          />
        </div>
        <h1 className="font-display">单元完成！</h1>
        <p className="text-lg">{pack?.unit.title}</p>
        <div className="flex gap-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.25 + i * 0.16, type: 'spring' }}
            >
              <StarShape size={43} />
            </motion.span>
          ))}
        </div>
        {pack && (
          <div className="my-5 flex w-full items-center gap-3 rounded-2xl bg-bg-deep px-5 py-3 text-left">
            <StickerArt pack={pack} size={72} />
            <div>
              <p className="text-sm text-ink-soft">获得贴纸</p>
              <p className="font-display">{pack.unit.title.replace(/^Unit \d+\s*/, '')}</p>
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap justify-center gap-3">
          <Button tone="white" onClick={() => nav('/collection', { state: { from: location.pathname + location.search } })}>
            看收集册
          </Button>
          <Button tone="grass" onClick={back}>
            {to === '/home' ? '回到首页' : '返回单元'}
          </Button>
        </div>
      </section>
    </main>
  )
}
