import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { assetUrl, wordById, type Pack, type Sentence, type Text } from '../lib/content'
import { play, sfx, sleep } from '../lib/audio'
import { Button, Prompt, StarBurst } from '../components/ui'
import { mascotEncourage, mascotHappy } from '../components/Mascot'
import { useRecorder } from '../learn/common'
import { PlainToken, TOKEN_CLS, TextView } from './TextView'
import { tokensFor, type Token } from './tokens'

/** Hand-drawn-ish ellipse that "draws itself" around a found word. */
function HandCircle() {
  return (
    <svg
      className="pointer-events-none absolute overflow-visible"
      style={{ left: -6, top: -2, width: 'calc(100% + 12px)', height: 'calc(100% + 4px)' }}
      viewBox="0 0 100 60"
      preserveAspectRatio="none"
      aria-hidden
    >
      <motion.path
        d="M54 5 C80 2 97 14 96 30 C95 48 72 57 47 56 C22 55 4 46 4 29 C4 14 22 5 50 4 C62 4 70 6 74 9"
        fill="none"
        stroke="var(--coral)"
        strokeWidth={3.5}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
      />
    </svg>
  )
}

type Flyer = { key: string; label: string; x: number; y: number; dx: number; dy: number }

/** T1 圈词 (spec 5.1). Pass 1: target words glow + tap to listen. Pass 2: find & circle them. */
export function T1Circle({ pack, text, onDone }: { pack: Pack; text: Text; onDone: () => void }) {
  const { rec } = useRecorder(pack)
  const reduce = useReducedMotion()
  const [pass, setPass] = useState<1 | 2>(1)
  const [found, setFound] = useState<Set<string>>(new Set())
  const [shake, setShake] = useState<Record<string, number>>({})
  const [flyers, setFlyers] = useState<Flyer[]>([])
  const [collected, setCollected] = useState(false)
  const [basketBump, setBasketBump] = useState(0)
  const tokenEls = useRef(new Map<string, HTMLElement>())
  const basketRef = useRef<HTMLDivElement>(null)

  const targets = useMemo(() => {
    const keys: string[] = []
    for (const s of text.sentences) for (const t of tokensFor(pack, s)) if (t.wordId) keys.push(`${s.id}:${t.i}`)
    return keys
  }, [pack, text])
  const remaining = targets.length - found.size

  const collect = async (keys: string[]) => {
    await sleep(500)
    const basket = basketRef.current?.getBoundingClientRect()
    const fl: Flyer[] = []
    for (const k of keys) {
      const el = tokenEls.current.get(k)
      if (!el || !basket) continue
      const r = el.getBoundingClientRect()
      fl.push({
        key: k,
        label: el.dataset.label ?? '',
        x: r.left,
        y: r.top,
        dx: basket.left + basket.width / 2 - (r.left + r.width / 2),
        dy: basket.top + basket.height / 2 - (r.top + r.height / 2),
      })
    }
    setFlyers(fl)
    await sleep(reduce ? 300 : 700 + fl.length * 90)
    setFlyers([])
    setCollected(true)
    setBasketBump((b) => b + 1)
    sfx('win')
    mascotHappy()
  }

  const tapInGame = (s: Sentence, t: Token) => {
    const key = `${s.id}:${t.i}`
    if (found.has(key) || collected) return
    if (t.wordId) {
      const next = new Set(found).add(key)
      setFound(next)
      sfx('pop')
      rec('T1_find', t.wordId, true, { answer: t.core })
      if (next.size === targets.length) {
        sfx('good')
        void collect(targets)
      } else if (next.size % 3 === 0) mascotHappy()
    } else {
      sfx('soft')
      mascotEncourage()
      setShake((m) => ({ ...m, [key]: (m[key] ?? 0) + 1 }))
      rec('T1_find', null, false, { answer: t.core })
    }
  }

  const renderToken = (s: Sentence, t: Token) => {
    const key = `${s.id}:${t.i}`
    if (!t.core) return <PlainToken tok={t} />
    if (pass === 1) {
      if (!t.wordId) return <PlainToken tok={t} />
      const w = wordById(pack, t.wordId)
      return (
        <motion.button
          type="button"
          className={`${TOKEN_CLS} bg-sun/50 cursor-pointer`}
          animate={reduce ? {} : { boxShadow: ['0 0 0px 0px #ffd23f', '0 0 18px 4px #ffd23f', '0 0 0px 0px #ffd23f'] }}
          transition={{ duration: 1.6, repeat: Infinity }}
          whileTap={{ scale: 0.92 }}
          onClick={(e) => {
            e.stopPropagation()
            if (w) void play(assetUrl(w.audio))
          }}
        >
          {t.lead}
          <span className="font-bold">{t.core}</span>
          {t.trail}
        </motion.button>
      )
    }
    const isFound = found.has(key)
    return (
      <motion.button
        key={`${key}-${shake[key] ?? 0}`}
        type="button"
        ref={(el: HTMLButtonElement | null) => {
          if (el) tokenEls.current.set(key, el)
          else tokenEls.current.delete(key)
        }}
        data-label={t.core}
        className={`${TOKEN_CLS} cursor-pointer ${isFound ? 'bg-sun/60' : 'hover:bg-ink/5'}`}
        animate={shake[key] ? { x: [0, -8, 8, -5, 5, 0] } : isFound ? { scale: [1, 1.15, 1] } : {}}
        transition={{ duration: 0.4 }}
        onClick={(e) => {
          e.stopPropagation()
          tapInGame(s, t)
        }}
      >
        {t.lead}
        <span className={isFound ? 'font-bold' : ''}>{t.core}</span>
        {t.trail}
        {isFound && <HandCircle />}
      </motion.button>
    )
  }

  return (
    <div className="w-full max-w-[920px] mx-auto flex flex-col items-center gap-3">
      {pass === 1 ? (
        <Prompt>点一点发光的词听读音，点句子听整句 👂</Prompt>
      ) : (
        <div className="w-full flex items-center justify-center gap-4 mb-2">
          <motion.div
            key={basketBump}
            ref={basketRef}
            animate={basketBump ? { scale: [1, 1.35, 1], rotate: [0, -8, 8, 0] } : {}}
            transition={{ duration: 0.6 }}
            className="relative sticker !rounded-full w-[72px] h-[72px] flex items-center justify-center text-4xl bg-sun"
            aria-hidden
          >
            🧺
            <span className="absolute -bottom-2 -right-2 bg-white border-2 border-[var(--line)] rounded-full min-w-8 h-8 px-1 text-lg font-display flex items-center justify-center">
              {found.size}
            </span>
            <StarBurst show={collected} count={8} />
          </motion.div>
          <AnimatePresence mode="wait">
            <motion.p
              key={remaining}
              initial={{ y: -10, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 10, opacity: 0 }}
              className="text-3xl font-display text-ink"
            >
              {remaining > 0 ? (
                <>
                  还要找 <span className="text-coral">{remaining}</span> 个词
                </>
              ) : (
                '全部找到啦！🎉'
              )}
            </motion.p>
          </AnimatePresence>
        </div>
      )}

      <TextView
        pack={pack}
        text={text}
        renderToken={renderToken}
        onSentenceTap={pass === 1 ? (s) => void play(assetUrl(s.audio)) : undefined}
      />

      <div className="h-[80px] flex items-center">
        {pass === 1 && (
          <Button tone="grape" size="lg" onClick={() => setPass(2)}>
            开始找词 🔍
          </Button>
        )}
        {pass === 2 && collected && (
          <Button tone="grass" size="lg" onClick={onDone}>
            继续 →
          </Button>
        )}
      </div>

      {/* collect animation: circled words fly into the basket (portal: immune to transformed ancestors) */}
      {flyers.length > 0 && createPortal(
      <div className="pointer-events-none fixed inset-0 z-50">
        {flyers.map((f, n) => (
          <motion.span
            key={f.key}
            className="absolute font-word text-3xl bg-sun border-2 border-[var(--line)] rounded-2xl px-2 py-1"
            style={{ left: f.x, top: f.y }}
            initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
            animate={reduce ? { opacity: 0 } : { x: f.dx, y: f.dy, scale: 0.3, opacity: [1, 1, 0] }}
            transition={{ duration: reduce ? 0.25 : 0.6, delay: reduce ? 0 : n * 0.09, ease: 'easeIn' }}
          >
            {f.label}
          </motion.span>
        ))}
      </div>,
      document.body,
      )}
    </div>
  )
}
