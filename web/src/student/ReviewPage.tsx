import { LessonLoading } from '../components/LessonLoading'
import { Navigate, useLocation } from 'react-router-dom'
import { usePupilBack } from './pupilBack'
import {
  BANK_PRACTICE_CONTEXT,
  complete,
  temporaryPractice,
  loadBankPracticeQueue,
  saveBankPracticeQueue,
  type BasketWord,
  type BankPracticeQueue,
} from './bankPractice'
import { AnimatePresence, motion } from 'motion/react'
import { ApiFailure } from '../lib/api'
import { STORAGE_WARNING } from '../lib/outbox'
import { useEffect, useRef, useState } from 'react'
import { assetUrl, loadPack, packAudioUrls, preloadImages, packImageUrls, wordById, type Pack, type Word } from '../lib/content'
import { preload, sfx, stopAudio } from '../lib/audio'
import { loadReviewLists } from '../lib/prefetch'
import { flushAttempts } from '../lib/attempts'
import { useSession } from '../lib/session'
import { effectiveMood, isSproutKind, stageFromLeaves, type SproutMood } from '../lib/sprout'
import {
  claimWateringOnce,
  computeGainedWords,
  preloadWateringAssets,
  syncGardenAfterEndWatering,
} from '../lib/watering'
import { WateringMoment } from './WateringMoment'
import { Mascot } from '../components/Mascot'
import { Button, StarBurst } from '../components/ui'
import { JoinedWord } from '../components/Block'
import { mcChoices, MCQuestion, MC_ACTIVITY, MC_TYPES, type MCType } from '../learn/stages/MCQuestion'
import { Relearn } from '../learn/stages/Quizzes'
import { Icon } from '../components/Icon'

type Phase = 'quiz' | 'basket' | 'relearn' | 'done'
type Entry = { w: Word; pack: Pack }
type QuizItem = Entry & { mc: MCType }

async function prepareMedia(first?: Entry & {mc?: MCType}, progress?: (fraction: number) => void) {
  if (!first) return
  const { w, pack, mc } = first
  const images = mc === 'word_meaning'
    ? mcChoices(pack, w, mc).filter(c => c.kind === 'image').map(c => assetUrl(c.value))
    : w.image ? [assetUrl(w.image)] : []
  let ready = 0
  const tick = () => progress?.(++ready / (1 + images.length))
  let failed = false
  await Promise.all([preload([assetUrl(w.audio)], tick, () => { failed = true }),
    ...images.map(url => preloadImages([url]).then(tick))])
  if (failed) throw new Error('读音加载失败')
}

type LoadedData = {
  studentId: string
  items: QuizItem[]
  carried: Entry[]
  title: string
  isBankPractice: boolean
  bankQueue: BankPracticeQueue | null
  packs: Map<string, Pack>
}

/**
 * 每日复习 (spec 7.3–7.5). The list is generated, ordered and capped by the server
 * (GET /me/review/today); words still waiting to be relearned (GET /me/relearn) join the
 * "再学一次" basket after the quiz.
 */
export function ReviewPage() {
  const { back } = usePupilBack()
  const location = useLocation()
  const studentId = useSession((s) => s.student?.id)
  const [progress, setProgress] = useState<number>()
  const [data, setData] = useState<LoadedData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const history = location.state as { studentId?: string; sessionId?: string } | null
  const isBankMode = new URLSearchParams(location.search).get('practice') === 'bank'
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!studentId) return
    let alive = true
    const controller = new AbortController()
    setProgress(undefined)
    setData(null)
    setError(null)
    void (async () => {
      try {
        if (!isBankMode) await flushAttempts() // daily review comes from the server
        if (!alive) return

        if (isBankMode) {
          // History points to a round. It must never recreate or replace one.
          const stored = loadBankPracticeQueue(studentId)
          const foreign = history?.studentId && history.studentId !== studentId
          const replaced = history?.sessionId && history.sessionId !== stored?.sessionId
          const queue = foreign || replaced ? null : stored
          const packs = new Map<string, Pack>()
          if (queue && !complete(queue)) {
            const revoked = new Set<string>()
            const needed = [
              ...queue.questions.filter(q => !q.answer && !q.legacyAnswered),
              ...queue.basket.filter(b => !b.done),
            ]
            // A stalled pack must also leave the rest of the round playable.
            const timeout = window.setTimeout(() => controller.abort(), 10000)
            await Promise.all([...new Set(needed.map(q => q.unitId))].map(async id => {
              try {
                const pack = await loadPack(id, { verifyGrant: true, signal: controller.signal })
                packs.set(id, pack)
                void preload(packAudioUrls(pack))
                void preloadImages(packImageUrls(pack)).catch(() => {})
              } catch (error) {
                // Only an explicit refusal from the manifest proves access was withdrawn.
                if (error instanceof ApiFailure && error.status === 403) revoked.add(id)
              }
            }))
            window.clearTimeout(timeout)
            if (!alive) return
            const latest = loadBankPracticeQueue(studentId)
            if (latest?.sessionId !== queue.sessionId || latest.updated !== queue.updated) {
              setRetry(n => n + 1)
              return
            }
            if (revoked.size) {
              queue.withdrawn = true
              queue.questions = queue.questions.filter(q => q.answer || q.legacyAnswered || !revoked.has(q.unitId))
              queue.basket = queue.basket.filter(w => !revoked.has(w.unitId))
              saveBankPracticeQueue(queue)
            }
          }
          const first = queue && [...queue.questions.filter(q => !q.answer && !q.legacyAnswered), ...queue.basket.filter(b => !b.done)]
            .find(q => packs.get(q.unitId)?.words.some(w => w.id === q.wordId))
          if (first) {
            const pack = packs.get(first.unitId)!
            await prepareMedia({ pack, w: wordById(pack, first.wordId)!, ...('mc' in first ? { mc: first.mc } : {}) })
            if (!alive) return
          }
          setData({ studentId, items: [], carried: [], title: queue?.title ?? '错词练习',
            isBankPractice: true, bankQueue: queue, packs })
          return
        }

        // Default: today's review list cached so review works offline once fetched (spec 10.12)
        const [today, relearn] = await loadReviewLists(studentId)
        const unitIds = [...new Set([...today.items.filter(x => !x.completed).map((x) => x.unitId), ...relearn.items.map((x) => x.unitId)])]
        const packs = new Map<string, Pack>()
        // One list, one manifest/pack per unit, then the first screen's media.
        const total = unitIds.length + 2
        let loaded = 1
        if (alive) setProgress(loaded / total)
        await Promise.all(unitIds.map(async u => {
          packs.set(u, await loadPack(u, { signal: controller.signal }))
          if (alive) setProgress(++loaded / total)
        }))
        if (!alive) return
        const entry = (unitId: string, wordId: string): Entry | null => {
          const pack = packs.get(unitId)
          const w = pack && wordById(pack, wordId)
          return pack && w ? { w, pack } : null
        }
        const items = today.items
          .filter((x) => !x.completed)
          .map((x, i) => {
            const e = entry(x.unitId, x.wordId)
            return e ? { ...e, mc: MC_TYPES[i % 3] } : null
          })
          .filter((x): x is QuizItem => x !== null)
        const carried = relearn.items.map((x) => entry(x.unitId, x.wordId)).filter((x): x is Entry => x !== null)
        await prepareMedia(items[0] ?? carried[0], fraction => { if (alive) setProgress((loaded + fraction) / total) })
        if (alive) {
          setData({
            studentId,
            items,
            carried,
            title: '今日复习',
            isBankPractice: false,
            bankQueue: null,
            packs,
          })
          for (const pack of packs.values()) {
            void preload(packAudioUrls(pack))
            void preloadImages(packImageUrls(pack)).catch(() => {})
          }
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : '加载失败')
      }
    })()
    return () => {
      alive = false
      controller.abort()
      stopAudio()
      void flushAttempts()
    }
  }, [studentId, isBankMode, history, retry])
  if (error || !data || data.studentId !== studentId)
    return <LessonLoading key={retry} name={isBankMode ? '练习' : '复习'} progress={progress}
      error={error && '加载失败'} back={back} retry={() => setRetry(n => n + 1)} />
  // Expired or superseded history belonging to this pupil returns to the bank.
  if (data.isBankPractice && !data.bankQueue && history?.studentId === studentId && history?.sessionId) {
    return <Navigate to="/growth?tab=bank" replace />
  }
  return (
    <ReviewSession
      key={`${data.studentId}-${data.bankQueue?.sessionId ?? 'review'}-${location.key}`}
      items={data.items}
      carried={data.carried}
      title={data.title}
      isBankPractice={data.isBankPractice}
      bankQueue={data.bankQueue}
      packs={data.packs}
      onRetry={() => setRetry(n => n + 1)}
      backLabel={data.isBankPractice ? '回到单词银行' : '回到首页'}
      onExit={back}
    />
  )
}

function ReviewSession({
  items,
  carried,
  title,
  isBankPractice,
  bankQueue,
  packs,
  onRetry,
  backLabel,
  onExit,
}: {
  items: QuizItem[]
  carried: Entry[]
  title: string
  isBankPractice: boolean
  bankQueue: BankPracticeQueue | null
  packs: Map<string, Pack>
  onRetry: () => void
  backLabel: string
  onExit: () => void
}) {
  const record = useSession((s) => s.record)
  const allDone = useSession((s) => s.home?.review.allDone)
  // Feedback may still be on screen after a choice is committed. Only advance
  // the visible snapshot after the animation. No writes in the delayed callback.
  const committed = useRef(bankQueue)
  const [round, setRound] = useState(bankQueue)
  const [dailyIndex, setDailyIndex] = useState(0)
  const [dailyBasket, setDailyBasket] = useState<Entry[]>([])
  const [dailyPhase, setDailyPhase] = useState<Phase>(items.length ? 'quiz' : carried.length ? 'basket' : 'done')
  const [ri, setRi] = useState(0)
  const [dailyScore, setDailyScore] = useState({ missed: 0, combo: 0, best: 0 })
  const [burst, setBurst] = useState(0)
  const { combo, missed, best } = round ?? dailyScore
  const entry = ({ unitId, wordId }: { unitId: string; wordId: string }): Entry | undefined => {
    const pack = packs.get(unitId)
    const w = pack && wordById(pack, wordId)
    return pack && w ? { pack, w } : undefined
  }
  const pending = round?.questions.filter(q => !q.answer && !q.legacyAnswered) ?? []
  const question = pending.find(q => entry(q))
  const item = round ? question && { ...entry(question)!, mc: question.mc } : items[dailyIndex]
  const total = round?.questions.length ?? items.length
  const i = round ? total - pending.length : dailyIndex
  const remaining = round?.basket.filter(b => !b.done) ?? []
  const current = remaining.find(b => entry(b))
  const fullBasket = round ? remaining.flatMap(b => entry(b) ?? []) :
    [...dailyBasket, ...carried.filter(c => !dailyBasket.some(b => b.w.id === c.w.id))]
  const unavailable = pending.some(q => !entry(q)) || remaining.some(b => !entry(b))
  const phase: Phase = !round ? dailyPhase : pending.length ? 'quiz' :
    complete(round) ? 'done' : round.learning ? 'relearn' : 'basket'
  const didReview = total > 0 || carried.length > 0 || (!isBankPractice && allDone === true)
  const commit = (patch: Partial<BankPracticeQueue>) => {
    const previous = committed.current
    if (!previous || useSession.getState().student?.id !== previous.studentId) return false
    const stored = loadBankPracticeQueue(previous.studentId)
    if (stored?.sessionId !== previous.sessionId || stored.updated !== previous.updated) {
      onRetry()
      return false
    }
    const next = { ...previous, ...patch }
    saveBankPracticeQueue(next)
    committed.current = next
    return true
  }
  const updateWord = (patch: Partial<BasketWord>) => {
    if (!round || !current || !committed.current) return false
    const index = round.basket.indexOf(current)
    const basket = committed.current.basket.slice()
    if (patch.recorded && basket[index].recorded) return false
    basket[index] = { ...basket[index], ...patch }
    return commit({ basket })
  }
  const choose = (ok: boolean, answer: string, ms: number) => {
    if (!item || (round && round !== committed.current)) return
    const score = { combo: ok ? combo + 1 : 0, best: Math.max(best, ok ? combo + 1 : 0),
      missed: missed + Number(!ok) }
    if (round && question) {
      const questions = round.questions.map(q => q === question
        ? { ...q, answer: { value: answer, correct: ok, ms } } : q)
      const basket = round.basket.slice()
      if (!ok && !basket.some(b => b.wordId === question.wordId && b.unitId === question.unitId)) {
        basket.push({ unitId: question.unitId, wordId: question.wordId, stage: 0 })
      }
      if (!commit({ ...score, questions, basket })) return
    }
    record({ unitId: item.pack.unit.id, wordId: item.w.id, context: round ? BANK_PRACTICE_CONTEXT : 'review',
      activity: MC_ACTIVITY[item.mc], correct: ok, hintsUsed: 0, answer, responseMs: ms })
    if (!round) {
      setDailyScore(score)
      if (!ok) setDailyBasket([...dailyBasket, item])
      if (i + 1 < total) setDailyIndex(i + 1)
      else setDailyPhase(!ok || fullBasket.length ? 'basket' : 'done')
    }
  }

  const garden = useSession((s) => s.garden)
  const studentId = useSession((s) => s.student?.id)
  const prevGardenRef = useRef<{ mood: SproutMood; leaves: number | undefined } | null>(null)
  const reviewRunKeyRef = useRef(round?.sessionId ? `practice:${round.sessionId}` : `review:${Date.now()}`)
  const [wateringInfo, setWateringInfo] = useState<{ play: boolean; prevMood: SproutMood; gained: number } | null>(null)

  useEffect(() => {
    const g = useSession.getState().garden
    if (!prevGardenRef.current) {
      prevGardenRef.current = { mood: effectiveMood(g), leaves: g?.leaves }
    }
    preloadWateringAssets(isSproutKind(g?.sproutKind) ? g.sproutKind : 'sprout2', g ? stageFromLeaves(g.leaves) : 0)
  }, [])

  useEffect(() => {
    if (phase !== 'done' || !didReview || wateringInfo) return
    document.dispatchEvent(new Event('study-finish'))
    const prev = prevGardenRef.current ?? { mood: effectiveMood(useSession.getState().garden), leaves: useSession.getState().garden?.leaves }
    const shouldPlay = claimWateringOnce(studentId, reviewRunKeyRef.current)
    const gainedNow = computeGainedWords(prev.leaves, useSession.getState().garden?.leaves)
    setWateringInfo({ play: shouldPlay, prevMood: prev.mood, gained: gainedNow })
    if (shouldPlay) {
      useSession.getState().markGardenWell()
      syncGardenAfterEndWatering(studentId, useSession.getState().garden, gainedNow)
    }
    void flushAttempts()
      .then(() => useSession.getState().loadGarden())
      .then((g) => {
        if (!g) return
        const exactGained = computeGainedWords(prev.leaves, g.leaves)
        setWateringInfo((cur) => (cur ? { ...cur, gained: exactGained } : cur))
        if (shouldPlay) {
          useSession.getState().markGardenWell()
          syncGardenAfterEndWatering(studentId, g, exactGained)
        }
      })
  }, [phase, didReview, wateringInfo, studentId])

  return (
    <div className="paper min-h-full flex flex-col">
      <header className="lesson-top">
        <div className="lesson-toolbar">
          <button type="button" className="btn bg-white text-2xl w-[56px] h-[56px] !p-0" onClick={onExit} aria-label={backLabel}>
            <Icon name="arrow-left" size={28} />
          </button>
          <div className="min-w-0 flex-1 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-sm"><h1 className="font-semibold">{title}</h1>{phase === 'quiz' && <span className="text-ink-soft">{i + Number(!!item)} / {total}</span>}</div>
            {(phase !== 'done' || didReview) && (
              <div className="lesson-track" role="progressbar" aria-label="复习进度" aria-valuemax={total || 1} aria-valuenow={phase === 'quiz' ? i : total || 1}>
                <motion.div animate={{ width: `${(phase === 'quiz' ? i / total : 1) * 100}%` }} />
              </div>
            )}
          </div>
          {phase === 'quiz' && <Mascot size={58} />}
          <AnimatePresence mode="popLayout">
            {combo >= 2 && phase === 'quiz' && (
              <motion.div key={combo} initial={{ scale: 1.8, rotate: -10 }} animate={{ scale: 1, rotate: 0 }} className="font-display text-sm sm:text-lg bg-sun rounded-full px-2 sm:px-4 py-1 whitespace-nowrap">
                <span className="inline-flex items-center gap-1"><Icon name="fire" size={22} className="text-coral" />连击 ×{combo}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center px-4 pb-6 pt-6 relative">
        {round?.withdrawn && <p role="status">有些课本已取消授权，未完成的练习已跳过。</p>}
        {round && temporaryPractice(round.studentId) && <p role="alert">{STORAGE_WARNING}</p>}
        {unavailable && <div role="status" className="mb-4 flex items-center gap-3">
          有些词暂时没加载出来。<Button tone="white" onClick={onRetry}>重试</Button>
        </div>}
        {phase === 'quiz' && item && (
          <AnimatePresence mode="wait">
            <motion.div key={`${item.w.id}-${i}`} initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -60, opacity: 0 }} transition={{ duration: 0.2 }} className="w-full max-w-[900px] relative">
              <StarBurst show={burst > 0 && burst === i} count={8} />
              <MCQuestion
                pack={item.pack}
                word={item.w}
                type={item.mc}
                onChoose={round ? choose : undefined}
                onAnswer={(ok, answer, ms) => {
                  if (round) setRound(committed.current)
                  else choose(ok, answer, ms)
                  if (ok) setBurst(i + 1)
                  if (i + 1 === total) {
                    void flushAttempts()
                    if (ok && !fullBasket.length && !unavailable) sfx('win')
                  }
                }}
              />
            </motion.div>
          </AnimatePresence>
        )}

        {phase === 'basket' && fullBasket.length > 0 && (
          <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="sticker max-w-[640px] w-full p-8 flex flex-col items-center gap-5 mt-6">
            <Mascot size={120} mood="encourage" />
            <h2 className="font-display text-3xl">这几个词，我们再学一次吧！</h2>
            <div className="flex gap-3 flex-wrap justify-center">
              {fullBasket.map(({ w }, k) => (
                <motion.div key={w.id} initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 * k }} className="rounded-2xl bg-bg-deep px-4 py-2">
                  <JoinedWord word={w} size="sm" />
                </motion.div>
              ))}
            </div>
            <p className="text-ink-soft inline-flex items-center gap-1"><Icon name="basket" size={20} />“再学一次”篮子</p>
            <Button
              tone="grass"
              size="lg"
              onClick={() => {
                if (!round) setDailyPhase('relearn')
                else if (commit({ learning: true })) setRound(committed.current)
              }}
            >
              开始 →
            </Button>
          </motion.div>
        )}

        {phase === 'relearn' && fullBasket[ri] && (
          <div className="w-full max-w-[1000px]">
            <Relearn
              key={fullBasket[ri].pack.unit.id + fullBasket[ri].w.id}
              pack={fullBasket[ri].pack}
              word={fullBasket[ri].w}
              context={isBankPractice ? BANK_PRACTICE_CONTEXT : 'relearn'}
              initialStage={current?.stage}
              onStage={stage => updateWord({ stage, recorded: false })}
              acceptAttempt={round ? () => updateWord({ recorded: true }) : undefined}
              onDone={() => {
                void flushAttempts()
                if (round) {
                  if (!updateWord({ done: true })) return
                  setRound(committed.current)
                  if (committed.current && complete(committed.current)) sfx('win')
                } else if (ri + 1 >= fullBasket.length) {
                  setDailyPhase('done')
                  sfx('win')
                } else setRi(ri + 1)
              }}
            />
          </div>
        )}

        {phase === 'done' && (
          <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="welcome-card gap-4 mt-4 relative">
            <StarBurst show={didReview} count={16} />
            <div className="welcome-art">
              {didReview ? (
                <WateringMoment
                  kind={isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'}
                  stage={stageFromLeaves(garden?.leaves ?? 0)}
                  fromMood={wateringInfo?.prevMood ?? 'well'}
                  gained={wateringInfo?.gained ?? 0}
                  play={wateringInfo?.play ?? false}
                  mode="complete"
                />
              ) : (
                <Mascot size={178} mood="idle" />
              )}
            </div>
            <h2 className="font-display text-3xl">
              {didReview ? (isBankPractice ? '这组词练完啦！' : '今天的复习完成啦！') : '暂时没有要练的词'}
            </h2>
            {total > 0 && (
              <p className="text-2xl text-ink-soft">
                答对 {total - missed} / {total} · 最高连击 {best}
              </p>
            )}
            <Button
              tone="grass"
              size="lg"
              onClick={() =>
                void flushAttempts()
                  .then(() => Promise.all([useSession.getState().loadHome(), useSession.getState().loadGarden()]))
                  .then(onExit)
              }
            >
              {backLabel}
            </Button>
          </motion.div>
        )}
      </main>
    </div>
  )
}
