import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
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

/**
 * 每日复习 (spec 7.3–7.5). The list is generated, ordered and capped by the server
 * (GET /me/review/today); words still waiting to be relearned (GET /me/relearn) join the
 * "再学一次" basket after the quiz.
 */
export function ReviewPage() {
  const nav = useNavigate()
  const studentId = useSession((s) => s.student?.id)
  const [data, setData] = useState<{ items: QuizItem[]; carried: Entry[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!studentId) return
    let alive = true
    void (async () => {
      try {
        await flushAttempts() // so earlier answers are reflected in the list
        // today's list is cached so review works offline once fetched (spec 10.12)
        if (!alive) return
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
        if (alive) setData({ items, carried })
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : '加载失败')
      }
    })()
    return () => {
      alive = false
      stopAudio()
      void flushAttempts()
    }
  }, [studentId])
  if (error)
    return (
      <div className="paper h-full flex flex-col items-center justify-center gap-4">
        <Mascot size={120} mood="encourage" />
        <p className="text-xl">{error}</p>
        <Button tone="white" onClick={() => nav('/home')}>回到首页</Button>
      </div>
    )
  if (!data)
    return (
      <div className="paper h-full flex items-center justify-center">
        <Mascot size={140} mood="think" />
      </div>
    )
  return <ReviewSession items={data.items} carried={data.carried} onExit={() => nav('/home')} />
}

function ReviewSession({ items, carried, onExit }: { items: QuizItem[]; carried: Entry[]; onExit: () => void }) {
  const record = useSession((s) => s.record)
  const allDone = useSession((s) => s.home?.review.allDone)
  const [missed, setMissed] = useState(0)
  const [i, setI] = useState(0)
  const [combo, setCombo] = useState(0)
  const [best, setBest] = useState(0)
  const [basket, setBasket] = useState<Entry[]>([])
  const [phase, setPhase] = useState<Phase>(items.length > 0 ? 'quiz' : carried.length > 0 ? 'basket' : 'done')
  const [ri, setRi] = useState(0)
  const [burst, setBurst] = useState(0)

  const didReview = items.length > 0 || carried.length > 0 || allDone === true
  const item = items[i]
  // today's misses first, then words still waiting from earlier days (no duplicates)
  const fullBasket = [...basket, ...carried.filter((c) => !basket.some((b) => b.w.id === c.w.id))]

  return (
    <div className="paper min-h-full flex flex-col">
      <header className="lesson-top">
        <div className="lesson-toolbar">
          <button type="button" className="btn bg-white text-2xl w-[56px] h-[56px] !p-0" onClick={onExit} aria-label="回到首页">
            <Icon name="home" size={28} />
          </button>
          <div className="min-w-0 flex-1 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 text-sm"><h1 className="font-semibold">今日复习</h1>{phase === 'quiz' && <span className="text-ink-soft">{i + 1} / {items.length}</span>}</div>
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
            <motion.div key={item.w.id} initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -60, opacity: 0 }} transition={{ duration: 0.2 }} className="w-full max-w-[900px] relative">
              <StarBurst show={burst > 0 && burst === i} count={8} />
              <MCQuestion
                pack={item.pack}
                word={item.w}
                type={item.mc}
                onAnswer={(ok, answer, ms) => {
                  record({ unitId: item.pack.unit.id, wordId: item.w.id, context: 'review', activity: MC_ACTIVITY[item.mc], correct: ok, hintsUsed: 0, answer, responseMs: ms })
                  if (ok) {
                    setCombo((c) => {
                      setBest((b) => Math.max(b, c + 1))
                      return c + 1
                    })
                    setBurst(i + 1)
                  } else {
                    setCombo(0)
                    setMissed((m) => m + 1)
                    setBasket((b) => [...b, { w: item.w, pack: item.pack }])
                  }
                  if (i + 1 >= items.length) {
                    void flushAttempts()
                    const left = basket.length + (ok ? 0 : 1) + carried.length
                    setPhase(left > 0 ? 'basket' : 'done')
                    if (left === 0) sfx('win')
                  } else setI(i + 1)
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
            <Button tone="grass" size="lg" onClick={() => setPhase('relearn')}>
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
              context="relearn"
              onDone={() => {
                void flushAttempts()
                if (ri + 1 >= fullBasket.length) {
                  setPhase('done')
                  sfx('win')
                } else setRi(ri + 1)
              }}
            />
          </div>
        )}

        {phase === 'done' && (
          <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="welcome-card gap-4 mt-4 relative">
            <StarBurst show={didReview} count={16} />
            <div className="welcome-art"><Mascot size={178} mood={didReview ? 'celebrate' : 'idle'} /></div>
            <h2 className="font-display text-3xl">{didReview ? '今天的复习完成啦！' : '今天没有要复习的词'}</h2>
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
              回到首页
            </Button>
          </motion.div>
        )}
      </main>
    </div>
  )
}
