import { useLocation } from 'react-router-dom'
import { usePupilBack } from './pupilBack'
import {
  BANK_PRACTICE_CONTEXT,
  clearBankPracticeQueue,
  loadBankPracticeQueue,
  saveBankPracticeQueue,
  type BankPracticePhase,
  type BankPracticeQueue,
} from './bankPractice'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { loadPack, packAudioUrls, preloadImages, packImageUrls, wordById, type Pack, type Word } from '../lib/content'
import { preload, sfx, stopAudio } from '../lib/audio'
import { loadReviewLists } from '../lib/prefetch'
import { flushAttempts } from '../lib/attempts'
import { useSession } from '../lib/session'
import { Mascot } from '../components/Mascot'
import { Button, StarBurst } from '../components/ui'
import { JoinedWord } from '../components/Block'
import { MCQuestion, MC_ACTIVITY, MC_TYPES, type MCType } from '../learn/stages/MCQuestion'
import { Relearn } from '../learn/stages/Quizzes'
import { Icon } from '../components/Icon'

type Phase = 'quiz' | 'basket' | 'relearn' | 'done'
type Entry = { w: Word; pack: Pack }
type QuizItem = Entry & { mc: MCType }

type LoadedData = {
  studentId: string
  items: QuizItem[]
  carried: Entry[]
  title: string
  isBankPractice: boolean
  bankQueue: BankPracticeQueue | null
  initialBasket: Entry[]
}

/**
 * 每日复习 (spec 7.3–7.5). The list is generated, ordered and capped by the server
 * (GET /me/review/today); words still waiting to be relearned (GET /me/relearn) join the
 * "再学一次" basket after the quiz.
 */
export function ReviewPage() {
  const { back, to } = usePupilBack()
  const location = useLocation()
  const studentId = useSession((s) => s.student?.id)
  const [data, setData] = useState<LoadedData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const statePractice = location.state as {
    studentId?: string
    sessionId?: string
    practiceWords?: BankPracticeQueue['words']
    title?: string
    repeat?: number
  } | null
  // History entries belong strictly to the pupil who started them; ignore foreign or un-owned state.
  const ownedStatePractice =
    studentId && statePractice?.studentId === studentId && statePractice.practiceWords?.length
      ? statePractice
      : null
  const isBankMode =
    Boolean(ownedStatePractice) ||
    new URLSearchParams(location.search).get('practice') === 'bank'

  useEffect(() => {
    if (!studentId) return
    let alive = true
    setData(null)
    setError(null)
    void (async () => {
      try {
        await flushAttempts() // so earlier answers are reflected in the list
        if (!alive) return

        // Custom Word Bank practice (strictly scoped to THIS studentId; resumes cursor on reload!)
        if (isBankMode) {
          const stored = loadBankPracticeQueue(studentId)
          let queue: BankPracticeQueue | null = null
          if (ownedStatePractice) {
            if (stored && ownedStatePractice.sessionId && stored.sessionId === ownedStatePractice.sessionId) {
              queue = stored
            } else {
              queue = {
                studentId,
                sessionId: ownedStatePractice.sessionId ?? `${Date.now()}`,
                words: ownedStatePractice.practiceWords!,
                title: ownedStatePractice.title ?? '错词练习',
                repeat: ownedStatePractice.repeat ?? 2,
                cursor: 0,
                missed: 0,
                best: 0,
                combo: 0,
                basketWordIds: [],
                phase: 'quiz',
                relearnCursor: 0,
              }
              saveBankPracticeQueue(queue)
            }
          } else {
            queue = stored
          }

          if (!queue || queue.words.length === 0) {
            if (alive) {
              setData({
                studentId,
                items: [],
                carried: [],
                title: '错词练习',
                isBankPractice: true,
                bankQueue: null,
                initialBasket: [],
              })
            }
            return
          }

          const unitIds = [...new Set(queue.words.map((x) => x.unitId))]
          const packs = new Map<string, Pack>()
          const settled = await Promise.allSettled(
            unitIds.map(async (u) => {
              const p = await loadPack(u)
              packs.set(u, p)
            }),
          )
          if (packs.size === 0 && settled.some((s) => s.status === 'rejected')) {
            throw new Error('这组词的教材内容暂时没加载出来，请返回单词银行重试。')
          }
          await Promise.all([...packs.values()].flatMap((p) => [preload(packAudioUrls(p)), preloadImages(packImageUrls(p))]))

          const baseEntries = queue.words
            .map((x) => {
              const pack = packs.get(x.unitId)
              const w = pack && wordById(pack, x.wordId)
              return pack && w ? { w, pack } : null
            })
            .filter((x): x is Entry => x !== null)

          const passes = Math.max(1, Math.min(2, queue.repeat))
          const items: QuizItem[] = []
          for (let pass = 0; pass < passes; pass++) {
            baseEntries.forEach((e, idx) => {
              items.push({ ...e, mc: MC_TYPES[(idx + pass) % 3] })
            })
          }
          const basketSet = new Set(queue.basketWordIds ?? [])
          const initialBasket = baseEntries.filter((e) => basketSet.has(e.w.id))
          if (alive) {
            setData({
              studentId,
              items,
              carried: [],
              title: queue.title,
              isBankPractice: true,
              bankQueue: queue,
              initialBasket,
            })
          }
          return
        }

        // Default: today's review list cached so review works offline once fetched (spec 10.12)
        const [today, relearn] = await loadReviewLists(studentId)
        const unitIds = [...new Set([...today.items.map((x) => x.unitId), ...relearn.items.map((x) => x.unitId)])]
        const packs = new Map<string, Pack>()
        await Promise.all(unitIds.map(async (u) => packs.set(u, await loadPack(u))))
        await Promise.all([...packs.values()].flatMap((p) => [preload(packAudioUrls(p)), preloadImages(packImageUrls(p))]))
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
        if (alive) {
          setData({
            studentId,
            items,
            carried,
            title: '今日复习',
            isBankPractice: false,
            bankQueue: null,
            initialBasket: [],
          })
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : '加载失败')
      }
    })()
    return () => {
      alive = false
      stopAudio()
      void flushAttempts()
    }
  }, [studentId, isBankMode, ownedStatePractice])
  if (error)
    return (
      <div className="paper h-full flex flex-col items-center justify-center gap-4">
        <Mascot size={120} mood="encourage" />
        <p className="text-xl">{error}</p>
        <Button tone="white" onClick={back}>{to.startsWith('/growth') ? '回到成长' : '回到首页'}</Button>
      </div>
    )
  if (!data || data.studentId !== studentId)
    return (
      <div className="paper h-full flex items-center justify-center">
        <Mascot size={140} mood="think" />
      </div>
    )
  return (
    <ReviewSession
      key={`${data.studentId}-${data.bankQueue?.sessionId ?? 'review'}`}
      items={data.items}
      carried={data.carried}
      title={data.title}
      isBankPractice={data.isBankPractice}
      bankQueue={data.bankQueue}
      initialBasket={data.initialBasket}
      backLabel={data.isBankPractice ? '回到单词银行' : '回到首页'}
      onExit={() => {
        if (data.isBankPractice) clearBankPracticeQueue(data.studentId)
        back()
      }}
    />
  )
}

function ReviewSession({
  items,
  carried,
  title,
  isBankPractice,
  bankQueue,
  initialBasket,
  backLabel,
  onExit,
}: {
  items: QuizItem[]
  carried: Entry[]
  title: string
  isBankPractice: boolean
  bankQueue: BankPracticeQueue | null
  initialBasket: Entry[]
  backLabel: string
  onExit: () => void
}) {
  const record = useSession((s) => s.record)
  const allDone = useSession((s) => s.home?.review.allDone)
  const resumeCursor = bankQueue ? Math.min(items.length, Math.max(0, bankQueue.cursor ?? 0)) : 0
  const initialPhase: Phase = (() => {
    if (bankQueue) {
      if (bankQueue.phase === 'done') return 'done'
      if (bankQueue.phase === 'relearn' && initialBasket.length > 0) return 'relearn'
      if (bankQueue.phase === 'basket' && initialBasket.length > 0) return 'basket'
      if (resumeCursor < items.length) return 'quiz'
      return initialBasket.length > 0 ? 'basket' : 'done'
    }
    return items.length > 0 ? 'quiz' : carried.length > 0 ? 'basket' : 'done'
  })()

  const [missed, setMissed] = useState(bankQueue?.missed ?? 0)
  const [i, setI] = useState(resumeCursor)
  const [combo, setCombo] = useState(bankQueue?.combo ?? 0)
  const [best, setBest] = useState(bankQueue?.best ?? 0)
  const [basket, setBasket] = useState<Entry[]>(initialBasket)
  const [phase, setPhase] = useState<Phase>(initialPhase)
  const [ri, setRi] = useState(bankQueue ? Math.min(Math.max(0, initialBasket.length - 1), bankQueue.relearnCursor ?? 0) : 0)
  const [burst, setBurst] = useState(0)

  const persistProgress = (patch: {
    cursor: number
    missed: number
    best: number
    combo: number
    basketEntries: Entry[]
    phase: BankPracticePhase
    relearnCursor: number
  }) => {
    if (!isBankPractice || !bankQueue) return
    if (patch.phase === 'done') {
      clearBankPracticeQueue(bankQueue.studentId)
      return
    }
    saveBankPracticeQueue({
      ...bankQueue,
      cursor: patch.cursor,
      missed: patch.missed,
      best: patch.best,
      combo: patch.combo,
      basketWordIds: patch.basketEntries.map((e) => e.w.id),
      phase: patch.phase,
      relearnCursor: patch.relearnCursor,
    })
  }

  const didReview = items.length > 0 || carried.length > 0 || (!isBankPractice && allDone === true)
  const item = items[i]
  // today's misses first, then words still waiting from earlier days (no duplicates)
  const fullBasket = [...basket, ...carried.filter((c) => !basket.some((b) => b.w.id === c.w.id))]

  return (
    <div className="paper min-h-full flex flex-col">
      <header className="lesson-top">
        <div className="lesson-toolbar">
          <button type="button" className="btn bg-white text-2xl w-[56px] h-[56px] !p-0" onClick={onExit} aria-label={backLabel}>
            <Icon name="arrow-left" size={28} />
          </button>
          <div className="min-w-0 flex-1 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-sm"><h1 className="font-semibold">{title}</h1>{phase === 'quiz' && <span className="text-ink-soft">{i + 1} / {items.length}</span>}</div>
            {(phase !== 'done' || didReview) && (
              <div className="lesson-track" role="progressbar" aria-label="复习进度" aria-valuemax={items.length || 1} aria-valuenow={phase === 'quiz' ? i : items.length || 1}>
                <motion.div animate={{ width: `${(phase === 'quiz' ? i / items.length : 1) * 100}%` }} />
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
        {phase === 'quiz' && item && (
          <AnimatePresence mode="wait">
            <motion.div key={`${item.w.id}-${i}`} initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -60, opacity: 0 }} transition={{ duration: 0.2 }} className="w-full max-w-[900px] relative">
              <StarBurst show={burst > 0 && burst === i} count={8} />
              <MCQuestion
                pack={item.pack}
                word={item.w}
                type={item.mc}
                onAnswer={(ok, answer, ms) => {
                  record({
                    unitId: item.pack.unit.id,
                    wordId: item.w.id,
                    context: isBankPractice ? BANK_PRACTICE_CONTEXT : 'review',
                    activity: MC_ACTIVITY[item.mc],
                    correct: ok,
                    hintsUsed: 0,
                    answer,
                    responseMs: ms,
                  })
                  const nextCombo = ok ? combo + 1 : 0
                  const nextBest = Math.max(best, nextCombo)
                  const nextMissed = ok ? missed : missed + 1
                  const nextBasket =
                    ok || basket.some((x) => x.w.id === item.w.id) ? basket : [...basket, { w: item.w, pack: item.pack }]
                  setCombo(nextCombo)
                  setBest(nextBest)
                  setMissed(nextMissed)
                  setBasket(nextBasket)
                  if (ok) setBurst(i + 1)

                  const nextCursor = i + 1
                  if (nextCursor >= items.length) {
                    void flushAttempts()
                    const left = nextBasket.length + carried.length
                    const nextPhase: Phase = left > 0 ? 'basket' : 'done'
                    setPhase(nextPhase)
                    persistProgress({
                      cursor: nextCursor,
                      missed: nextMissed,
                      best: nextBest,
                      combo: nextCombo,
                      basketEntries: nextBasket,
                      phase: nextPhase,
                      relearnCursor: 0,
                    })
                    if (left === 0) sfx('win')
                  } else {
                    setI(nextCursor)
                    persistProgress({
                      cursor: nextCursor,
                      missed: nextMissed,
                      best: nextBest,
                      combo: nextCombo,
                      basketEntries: nextBasket,
                      phase: 'quiz',
                      relearnCursor: 0,
                    })
                  }
                }}
              />
            </motion.div>
          </AnimatePresence>
        )}

        {phase === 'basket' && (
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
                setPhase('relearn')
                persistProgress({
                  cursor: items.length,
                  missed,
                  best,
                  combo,
                  basketEntries: basket,
                  phase: 'relearn',
                  relearnCursor: 0,
                })
              }}
            >
              开始 →
            </Button>
          </motion.div>
        )}

        {phase === 'relearn' && fullBasket[ri] && (
          <div className="w-full max-w-[1000px]">
            <Relearn
              key={fullBasket[ri].w.id}
              pack={fullBasket[ri].pack}
              word={fullBasket[ri].w}
              context={isBankPractice ? BANK_PRACTICE_CONTEXT : 'relearn'}
              onDone={() => {
                void flushAttempts()
                if (ri + 1 >= fullBasket.length) {
                  setPhase('done')
                  persistProgress({
                    cursor: items.length,
                    missed,
                    best,
                    combo,
                    basketEntries: basket,
                    phase: 'done',
                    relearnCursor: fullBasket.length,
                  })
                  sfx('win')
                } else {
                  setRi(ri + 1)
                  persistProgress({
                    cursor: items.length,
                    missed,
                    best,
                    combo,
                    basketEntries: basket,
                    phase: 'relearn',
                    relearnCursor: ri + 1,
                  })
                }
              }}
            />
          </div>
        )}

        {phase === 'done' && (
          <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="welcome-card gap-4 mt-4 relative">
            <StarBurst show={didReview} count={16} />
            <div className="welcome-art"><Mascot size={178} mood={didReview ? 'celebrate' : 'idle'} /></div>
            <h2 className="font-display text-3xl">
              {didReview ? (isBankPractice ? '这组词练完啦！' : '今天的复习完成啦！') : '暂时没有要练的词'}
            </h2>
            {items.length > 0 && (
              <p className="text-2xl text-ink-soft">
                答对 {items.length - missed} / {items.length} · 最高连击 {best}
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
