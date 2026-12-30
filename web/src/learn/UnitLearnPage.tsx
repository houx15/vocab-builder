import { usePupilBack } from '../student/pupilBack'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, ApiFailure, call, type Schemas } from '../lib/api'
import { loadPack, preloadImages, wordById, type Pack } from '../lib/content'
import { preload, stopAudio } from '../lib/audio'
import { assetTiers, enforceCacheLimit, protectedUnitDirs, touchUnit, warm } from '../lib/prefetch'
import { flushAttempts } from '../lib/attempts'
import { collectionStore, progressStore, useSession } from '../lib/session'
import { effectiveMood, isSproutKind, stageFromLeaves } from '../lib/sprout'
import { computeGainedWords, preloadWateringAssets, type WateringRoutePayload } from '../lib/watering'
import { Mascot } from '../components/Mascot'
import { TextStep, KIND_LABEL } from '../text/TextStep'
import { buildPlan, groupsOf, partOf, PART_LABEL, type Step } from './plan'
import { S1Meet } from './stages/S1Meet'
import { S2Phonics } from './stages/S2Phonics'
import { S3Blank } from './stages/S3Blank'
import { S4Assemble } from './stages/S4Assemble'
import { S5Spell } from './stages/S5Spell'
import { GroupQuiz, S6Discriminate, UnitQuiz } from './stages/Quizzes'
import { Icon } from '../components/Icon'
import { Button } from '../components/ui'

function stepKey(s: Step, i: number) {
  return `${i}-${s.k}`
}

function stepLabel(s: Step, pack: Pack): string {
  const w = 'w' in s ? wordById(pack, s.w)?.text : undefined
  const t = 't' in s ? pack.texts.find((x) => x.id === s.t)?.title : undefined
  const names: Record<Step['k'], string> = {
    S1: '认识', S2: '拼读', S3: '挖空', S4: '拼接', S5: '拼写', GQ: '小测验', S6: '辨析', UQ: '单元小测',
    T1: '圈词', T2: '重点句', T3: '一起读', T4: '练习', BREAK: '休息', DONE: '完成',
  }
  return [names[s.k], s.k === 'BREAK' ? s.title : '', w, t, 'round' in s ? `第${s.round}轮` : '', 'g' in s && s.k === 'GQ' ? `第${s.g + 1}组` : ''].filter(Boolean).join(' · ')
}

export function UnitLearnPage() {
  const { unitId = '' } = useParams()
  return <UnitSession key={unitId + location.search} unitId={unitId} />
}

function resumeIndex(unitId: string, plan: Step[]): number {
  const index = progressStore.load(unitId)?.stepIndex ?? 0
  if (!Number.isInteger(index) || index < 0 || index >= plan.length) return 0
  // A completed unit opens from the beginning for 再学一遍. A locally saved
  // DONE with no server confirmation should retry the upload on return.
  if (plan[index].k === 'DONE' && useSession.getState().home?.units.some((u) => u.unitId === unitId && u.status === 'completed')) return 0
  return index
}

/**
 * Determine the exact starting step for a teacher task round (Codex 6):
 * open directly at the first missing spell word, or at UQ when all spelling is done
 * and only the unit quiz remains — never skip missing spelling because of an older self-study cursor.
 */
function taskRoundStartIndex(
  plan: Step[],
  missingSpellWords: string[] | undefined,
  missingQuizWords: string[] | undefined,
): number | null {
  if (missingSpellWords && missingSpellWords.length > 0) {
    const firstWord = missingSpellWords[0]
    // Open at the first step introducing/practising this missing word (S1/S2/S5)
    const hit = plan.findIndex((s) => 'w' in s && s.w === firstWord)
    if (hit >= 0) return hit
    return 0
  }
  if (missingQuizWords && missingQuizWords.length > 0) {
    const uqIdx = plan.findIndex((s) => s.k === 'UQ')
    if (uqIdx >= 0) return uqIdx
  }
  return null
}

function UnitSession({ unitId }: { unitId: string }) {
  const [params] = useSearchParams()
  const taskId = params.get('task')
  const cfg = useSession((s) => s.config)
  const [pack, setPack] = useState<Pack | null>(null)
  const { back } = usePupilBack(!taskId && pack ? `/books/${pack.book.id}/units/${unitId}` : '/home')
  const [loadPct, setLoadPct] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const home = useSession((s) => s.home)
  const [idx, setIdx] = useState<number | null>(null)
  const [partBar, setPartBar] = useState<HTMLSpanElement | null>(null)
  const [jumpOpen, setJumpOpen] = useState(false)
  // Review/QA aid: jump to any step. Hidden unless enabled (dev build, or localStorage vb.dev = 1).
  const devJump = import.meta.env.DEV || (() => { try { return localStorage.getItem('vb.dev') === '1' } catch { return false } })()

  useEffect(() => {
    let alive = true
    loadPack(unitId).then(
      (p) => alive && setPack(p),
      (e: unknown) => {
        if (!alive) return
        // a unit of a book that isn't granted (decisions.md #75), or one that doesn't exist
        const st = e instanceof ApiFailure ? e.status : -1
        setLoadError(st === 403 ? '这本书还没有开通，请找老师开通。' : st === 404 ? '找不到这个单元。' : '单元内容没有加载成功，请检查网络后再试。')
      },
    )
    return () => {
      alive = false
      stopAudio()
    }
  }, [unitId])

  const plan = useMemo(() => (pack ? buildPlan(pack, cfg) : []), [pack, cfg])
  const groups = useMemo(() => (pack ? groupsOf(pack, cfg) : []), [pack, cfg])

  // Loading (decisions.md #67): only the group or text where the child resumes must be ready
  // before the unit opens; the rest of the unit follows in the background.
  useEffect(() => {
    // Wait for /me/home before choosing the first assets so progress from another device is honoured.
    if (!pack || !home || plan.length === 0) return
    let alive = true
    void (async () => {
      let start = taskId ? progressStore.load(unitId, taskId)?.stepIndex ?? 0 : resumeIndex(unitId, plan)
      if (taskId) {
        let board: Schemas['TaskBoard'] | undefined
        try {
          board = await call(api.GET('/me/tasks'))
        } catch {
          const sid = useSession.getState().student?.id
          try {
            if (sid) board = JSON.parse(localStorage.getItem(`vb.tasks.${sid}`) ?? 'null')
          } catch { /* local cursor remains available */ }
        }
        const task = board?.tasks.find(t => t.id === taskId)
        const item = task?.recipients[0]?.items.find(it => it.unitId === unitId && it.module === 'learn')
        if (item && !item.completedAt) {
          const missing = taskRoundStartIndex(plan, item.missingSpellWords, item.missingQuizWords)
          const cursor = progressStore.load(unitId, taskId, item.position)?.stepIndex
          start = cursor ?? missing ?? 0
          // A later cursor cannot skip a missing spelling or an unfinished quiz.
          const first = item.missingSpellWords?.[0]
          const limit = plan.findIndex(step => first ? step.k === 'S5' && step.w === first : step.k === 'UQ')
          if (limit >= 0 && start > limit && missing !== null) start = missing
        } else if (item?.completedAt) start = 0
      }
      if (!Number.isInteger(start) || !plan[start]) start = 0
      if (!alive) return
      const [first, rest] = assetTiers(pack, groups, plan[start])
      await warm(first, (d, n) => alive && setLoadPct(n ? d / n : 1))
      // decode the first audio into memory and paint the first pictures (both now come from the cache)
      await Promise.all([preload(first.filter((u) => !/\.(webp|png|svg|jpe?g)$/.test(u))), preloadImages(first.filter((u) => /\.(webp|png|svg|jpe?g)$/.test(u)))])
      if (!alive) return
      setIdx((i) => i ?? start)
      touchUnit(pack)
      await warm(rest)
      await enforceCacheLimit(protectedUnitDirs(pack.textbook.id, unitId))
    })()
    return () => {
      alive = false
    }
  }, [pack, plan, groups, unitId, home, taskId])

  const step = idx === null ? undefined : plan[Math.min(idx, plan.length - 1)]

  useEffect(() => {
    if (step && step.k !== 'DONE' && idx !== null) void progressStore.save(unitId, idx, { taskId })
  }, [idx, step, unitId, taskId])

  // A step that is animating out still has its buttons on screen; a late tap there must not
  // advance a second time (that skipped the whole next step, e.g. the unit quiz after S6).
  const idxRef = useRef(idx)
  useEffect(() => {
    idxRef.current = idx
  }, [idx])
  const from = idx
  const next = () => {
    if (from !== idxRef.current) return
    stopAudio()
    void flushAttempts() // end of a stage (spec 10.11)
    setIdx((i) => (i === from ? Math.min((i ?? 0) + 1, plan.length - 1) : i))
  }

  if (loadError) {
    return (
      <div className="paper h-full flex flex-col items-center justify-center gap-6 p-6 text-center" role="alert">
        <Mascot size={140} mood="think" />
        <p className="text-2xl font-display">{loadError}</p>
        <button type="button" className="btn bg-sun px-8 font-display text-xl" onClick={back}>
          返回
        </button>
      </div>
    )
  }
  if (!pack || idx === null) {
    return (
      <div className="paper h-full flex flex-col items-center justify-center gap-6">
        <Mascot size={140} mood="think" />
        <div className="lesson-track w-[min(80vw,320px)]">
          <motion.div className="h-full bg-grass" animate={{ width: `${Math.round(loadPct * 100)}%` }} />
        </div>
        <p className="text-xl font-display text-ink-soft">正在准备单元内容… {Math.round(loadPct * 100)}%</p>
      </div>
    )
  }
  if (!step) return null
  if (step.k === 'DONE') return <CompleteUnit unitId={unitId} index={idx} onRestart={() => setIdx(0)} />

  const part = partOf(step)
  const g = 'g' in step ? step.g : null
  const word = 'w' in step ? wordById(pack, step.w) : undefined
  const text = 't' in step ? pack.texts.find((t) => t.id === step.t) : undefined
  const pct = Math.round((idx / (plan.length - 1)) * 100)

  return (
    <div className="paper min-h-full flex flex-col">
      {/* top bar */}
      <header className="lesson-top">
        <div className="lesson-toolbar">
          <button
            type="button"
            className="btn bg-white text-2xl w-[56px] h-[56px] !p-0"
            onClick={() => {
              stopAudio()
              void flushAttempts().finally(() => {
                void useSession.getState().loadGarden()
                void useSession.getState().loadHome()
              })
              back()
            }}
            aria-label="返回"
          >
            <Icon name="arrow-left" size={28} />
          </button>
          <div className="min-w-0 flex-1 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="lesson-part font-semibold">{'t' in step ? KIND_LABEL[step.k] : PART_LABEL[part]}</span>
              {g !== null && (
                <span className="text-ink-soft">
                  第 {g + 1} / {groups.length} 组
                </span>
              )}
              {text && <span className="text-ink-soft truncate min-w-0">{text.title}</span>}
              {step.k === 'T4' && <span ref={setPartBar} className="lesson-parts" />}
              <span className="ml-auto max-w-full truncate text-ink-soft hidden md:inline">{pack.unit.title}</span>
            </div>
            <div className="lesson-track" role="progressbar" aria-label="单元学习进度" aria-valuenow={pct}>
              <motion.div className="h-full bg-grass" animate={{ width: `${pct}%` }} transition={{ type: 'spring', stiffness: 80 }} />
            </div>
          </div>
          {step.k !== 'BREAK' && <Mascot size={58} />}
          {devJump && <button type="button" className="btn bg-white text-base w-[56px] h-[56px] !p-0 opacity-60" onClick={() => setJumpOpen(true)} aria-label="原型：跳转">
            <Icon name="skip" size={22} />
          </button>}
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center px-4 pb-6 pt-6 relative">
        <AnimatePresence mode="wait">
          <motion.div key={stepKey(step, idx)} initial={{ opacity: 0, x: 60 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -60 }} transition={{ duration: 0.25 }} className="w-full max-w-[1000px] flex flex-col items-center" data-stage={step.k} data-word-id={'w' in step ? step.w : undefined} data-text-id={'t' in step ? step.t : undefined}>
            {step.k === 'BREAK' && (
              <div className="flex flex-col items-center gap-5 pt-10 text-center">
                <Mascot size={150} mood="celebrate" />
                <h2 className="font-display text-5xl">{step.title}</h2>
                <p className="text-2xl text-ink-soft">{step.sub}</p>
                <Button tone="grass" size="lg" onClick={next} data-qa-next>
                  继续 →
                </Button>
              </div>
            )}
            {step.k === 'S1' && word && <S1Meet pack={pack} word={word} onDone={next} />}
            {step.k === 'S2' && word && <S2Phonics pack={pack} word={word} onDone={next} />}
            {step.k === 'S3' && word && <S3Blank pack={pack} word={word} round={step.round} onDone={next} />}
            {step.k === 'S4' && word && <S4Assemble pack={pack} word={word} onDone={next} />}
            {step.k === 'S5' && word && <S5Spell pack={pack} word={word} onDone={next} />}
            {step.k === 'GQ' && <GroupQuiz pack={pack} words={groups[step.g]} g={step.g} onDone={next} />}
            {step.k === 'S6' && <S6Discriminate pack={pack} onDone={next} />}
            {step.k === 'UQ' && <UnitQuiz pack={pack} onDone={next} />}
            {(step.k === 'T1' || step.k === 'T2' || step.k === 'T3' || step.k === 'T4') && text && <TextStep partBar={partBar} pack={pack} text={text} kind={step.k} onDone={next} />}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Prototype-only jump menu so the product owner can review any screen quickly. */}
      <AnimatePresence>
        {jumpOpen && (
          <motion.div className="fixed inset-0 bg-ink/40 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setJumpOpen(false)}>
            <motion.div className="sticker w-full max-w-[560px] max-h-[80vh] overflow-auto p-4" initial={{ scale: 0.9 }} animate={{ scale: 1 }} onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-2xl">原型：跳到任意环节</h2>
                <button type="button" className="btn bg-white px-4" onClick={() => setJumpOpen(false)}>
                  关闭
                </button>
              </div>
              <ol className="flex flex-col gap-1">
                {plan.map((s, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => {
                        stopAudio()
                        setIdx(i)
                        setJumpOpen(false)
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-lg ${i === idx ? 'bg-sun' : 'hover:bg-bg-deep'}`}
                    >
                      <span className="text-ink-soft mr-2 text-sm">{i + 1}.</span>
                      <span className="text-ink-soft mr-2 text-sm">{PART_LABEL[partOf(s)]}</span>
                      {stepLabel(s, pack)}
                    </button>
                  </li>
                ))}
              </ol>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function CompleteUnit({ unitId, index, onRestart }: { unitId: string; index: number; onRestart: () => void }) {
  const taskId = useSearchParams()[0].get('task')
  const nav = useNavigate()
  const { back } = usePupilBack()
  const { search, state } = useLocation()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const g = useSession.getState().garden
    preloadWateringAssets(isSproutKind(g?.sproutKind) ? g.sproutKind : 'sprout2', g ? stageFromLeaves(g.leaves) : 0)
  }, [])

  useEffect(() => {
    let active = true
    const save = async () => {
      const beforeGarden = useSession.getState().garden
      const prevMood = effectiveMood(beforeGarden)
      const prevLeaves = beforeGarden?.leaves
      // The server verifies that all spellings have arrived before awarding the sticker.
      await flushAttempts()
      if (!active) return
      const saved = await progressStore.save(unitId, index, { completed: true, taskId })
      if (!active) return
      if (saved?.status !== 'completed') {
        setFailed(true)
        return
      }
      collectionStore.add('stickers', unitId)
      progressStore.clear(unitId, taskId)
      await Promise.all([useSession.getState().loadHome(), useSession.getState().loadGarden()])
      const afterGarden = useSession.getState().garden
      const gained = computeGainedWords(prevLeaves, afterGarden?.leaves)
      useSession.getState().markGardenWell()
      const watering: WateringRoutePayload = {
        eventKey: `unit:${unitId}:${taskId ?? 'self'}:${Date.now()}`,
        prevMood,
        gained,
      }
      const nextState =
        state && typeof state === 'object' ? { ...(state as Record<string, unknown>), watering } : { watering }
      if (active) nav(`/unit/${unitId}/complete${search}`, { replace: true, state: nextState })
    }
    void save()
    return () => { active = false }
  }, [index, unitId, taskId, nav, retry, search, state])

  return (
    <main className="paper min-h-full flex flex-col items-center justify-center gap-5 p-6 text-center">
      <Mascot size={140} mood={failed ? 'encourage' : 'think'} />
      {failed ? (
        <>
          <p role="alert" className="text-xl">进度还没保存好，请检查网络后再试。还有单词没拼写的话，可以从头练习。</p>
          <Button tone="grass" onClick={() => { setFailed(false); setRetry((n) => n + 1) }}>再试一次</Button>
          <Button tone="white" onClick={onRestart}>从头练习</Button>
        </>
      ) : <p role="status" className="text-xl">正在保存学习进度…</p>}
      <Button tone="white" onClick={back}>返回</Button>
    </main>
  )
}
