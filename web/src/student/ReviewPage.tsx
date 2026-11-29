import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { loadPack, packAudioUrls, preloadImages, packImageUrls, type Pack, type Word } from '../lib/content'
import { preload, sfx, stopAudio } from '../lib/audio'
import { hashString, mulberry32, shuffle } from '../lib/rng'
import { Mascot } from '../components/Mascot'
import { Button, StarBurst } from '../components/ui'
import { JoinedWord } from '../components/Block'
import { MCQuestion, MC_ACTIVITY, MC_TYPES } from '../learn/stages/MCQuestion'
import { Relearn } from '../learn/stages/Quizzes'
import { useRecorder } from '../learn/common'
import { Icon } from '../components/Icon'

type Phase = 'quiz' | 'basket' | 'relearn' | 'done'

/**
 * 每日复习 (spec 7.3–7.5). Prototype: the "today" list is 8 words of the fake unit.
 * Phase B: list comes from GET /me/review/today (server orders + caps it).
 */
export function ReviewPage() {
  const nav = useNavigate()
  const [pack, setPack] = useState<Pack | null>(null)
  useEffect(() => {
    void loadPack('tb1-g3a-u1').then(async (p) => {
      await Promise.all([preload(packAudioUrls(p)), preloadImages(packImageUrls(p))])
      setPack(p)
    })
    return () => stopAudio()
  }, [])
  if (!pack)
    return (
      <div className="paper h-full flex items-center justify-center">
        <Mascot size={140} mood="think" />
      </div>
    )
  return <ReviewSession pack={pack} onExit={() => nav('/home')} />
}

function ReviewSession({ pack, onExit }: { pack: Pack; onExit: () => void }) {
  const { rec } = useRecorder(pack, 'review')
  const items = useMemo(() => {
    const rand = mulberry32(hashString(new Date().toDateString()))
    return shuffle(pack.words, rand)
      .slice(0, 8)
      .map((w, i) => ({ w, mc: MC_TYPES[i % 3] }))
  }, [pack])
  const [i, setI] = useState(0)
  const [combo, setCombo] = useState(0)
  const [best, setBest] = useState(0)
  const [basket, setBasket] = useState<Word[]>([])
  const [phase, setPhase] = useState<Phase>('quiz')
  const [ri, setRi] = useState(0)
  const [burst, setBurst] = useState(0)

  const item = items[i]

  return (
    <div className="paper min-h-full flex flex-col">
      <header className="flex items-center gap-4 px-5 py-3">
        <button type="button" className="btn bg-white text-2xl w-[56px] h-[56px] !p-0" onClick={onExit} aria-label="回到首页">
          <Icon name="home" size={28} />
        </button>
        {phase === 'quiz' && <Mascot size={64} />}
        <div className="flex-1 h-4 rounded-full border-[3px] border-[var(--line)] bg-white overflow-hidden">
          <motion.div className="h-full bg-sky" animate={{ width: `${(phase === 'quiz' ? i / items.length : 1) * 100}%` }} />
        </div>
        <AnimatePresence mode="popLayout">
          {combo >= 2 && phase === 'quiz' && (
            <motion.div key={combo} initial={{ scale: 1.8, rotate: -10 }} animate={{ scale: 1, rotate: 0 }} className="font-display text-2xl bg-sun rounded-full px-4 py-1 border-[3px] border-[var(--line)]">
              <span className="inline-flex items-center gap-1"><Icon name="fire" size={22} className="text-coral" />连击 ×{combo}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main className="flex-1 flex flex-col items-center px-4 pb-6 relative">
        {phase === 'quiz' && item && (
          <AnimatePresence mode="wait">
            <motion.div key={item.w.id} initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -60, opacity: 0 }} transition={{ duration: 0.2 }} className="w-full max-w-[900px] relative">
              <StarBurst show={burst > 0 && burst === i} count={8} />
              <MCQuestion
                pack={pack}
                word={item.w}
                type={item.mc}
                onAnswer={(ok, answer, ms) => {
                  rec(MC_ACTIVITY[item.mc], item.w.id, ok, { answer, responseMs: ms })
                  if (ok) {
                    setCombo((c) => {
                      setBest((b) => Math.max(b, c + 1))
                      return c + 1
                    })
                    setBurst(i + 1)
                  } else {
                    setCombo(0)
                    setBasket((b) => [...b, item.w])
                  }
                  if (i + 1 >= items.length) {
                    const missed = basket.length + (ok ? 0 : 1)
                    setPhase(missed > 0 ? 'basket' : 'done')
                    if (missed === 0) sfx('win')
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
              {basket.map((w, k) => (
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

        {phase === 'relearn' && basket[ri] && (
          <div className="w-full max-w-[1000px]">
            <Relearn
              key={basket[ri].id}
              pack={pack}
              word={basket[ri]}
              context="relearn"
              onDone={() => {
                if (ri + 1 >= basket.length) {
                  setPhase('done')
                  sfx('win')
                } else setRi(ri + 1)
              }}
            />
          </div>
        )}

        {phase === 'done' && (
          <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="flex flex-col items-center gap-5 mt-10 relative">
            <StarBurst show count={16} />
            <div className="flex items-center gap-1">
              <Mascot size={136} mood="celebrate" />
              <img src="/art/review-done.png" alt="" width="112" height="112" draggable={false} />
            </div>
            <h2 className="font-display text-4xl">今天的复习完成啦！</h2>
            <p className="text-2xl text-ink-soft">
              答对 {items.length - basket.length} / {items.length} · 最高连击 {best}
            </p>
            <Button tone="grass" size="lg" onClick={onExit}>
              回到首页
            </Button>
          </motion.div>
        )}
      </main>
    </div>
  )
}
