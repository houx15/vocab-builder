import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { assetUrl, promptImage, wordById, type Pack, type Sentence, type Text, type Word } from '../lib/content'
import { play, sfx, sleep, stopAudio } from '../lib/audio'
import { hashString, mulberry32, shuffle } from '../lib/rng'
import { DndArea, DragTile, DropSlot } from '../components/Dnd'
import { Button, Prompt, SpeakerButton, StarBurst } from '../components/ui'
import { mascotEncourage, mascotHappy } from '../components/Mascot'
import { useRecorder } from '../learn/common'
import { Avatar, Bubble, PlainToken, TokenLine, TextView } from './TextView'
import { isDialogue, sentencePieces, speakerIndex, speakerOf, tokensFor } from './tokens'
import { Icon } from '../components/Icon'

type Rec = ReturnType<typeof useRecorder>['rec']

const TILE_CLS = 'sticker !rounded-2xl bg-white px-4 min-h-[64px] min-w-[64px] flex items-center justify-center font-word text-[1.75rem]'

// ---------------------------------------------------------------------------------------------
// (1) 句子排序

function OrderOne({ s, rec, onDone, last }: { s: Sentence; rec: Rec; onDone: () => void; last: boolean }) {
  const pieces = useMemo(() => sentencePieces(s.text), [s.text])
  const tiles = useMemo(() => {
    const rand = mulberry32(hashString(s.id + 'order'))
    const idx = pieces.map((_, k) => k)
    let order = shuffle(idx, rand)
    // never hand out the already-solved order
    if (order.length > 1 && order.every((v, k) => v === k)) order = [...order.slice(1), order[0]]
    return order.map((k) => ({ key: k, w: pieces[k] }))
  }, [s.id, pieces])

  const [placed, setPlaced] = useState<(number | null)[]>(() => pieces.map(() => null))
  const [shake, setShake] = useState<Record<number, number>>({})
  const [glow, setGlow] = useState<number | null>(null)
  const [done, setDone] = useState(false)
  const firstTry = useRef(true)
  const firstWrong = useRef<string | null>(null)
  const wrongStreak = useRef(0)
  const used = new Set(placed.filter((p): p is number => p !== null))
  const nextEmpty = placed.findIndex((p) => p === null)
  // e2e hook: one unused tile for the next empty slot
  const qaKey = done || nextEmpty < 0 ? null : (tiles.find((t) => !used.has(t.key) && t.w === pieces[nextEmpty])?.key ?? null)

  const attempt = async (tileKey: number, slot: number) => {
    if (done || slot < 0 || placed[slot] !== null) return
    const tile = tiles.find((t) => t.key === tileKey)
    if (!tile) return
    if (tile.w === pieces[slot]) {
      wrongStreak.current = 0
      setGlow(null)
      sfx('pop')
      const next = placed.slice()
      next[slot] = tileKey
      setPlaced(next)
      if (next.every((p) => p !== null)) {
        setDone(true)
        rec('T4_order', null, firstTry.current, { answer: firstWrong.current ?? s.id })
        sfx('good')
        mascotHappy()
        await sleep(300)
        await play(assetUrl(s.audio))
      }
    } else {
      if (firstTry.current) firstWrong.current = tile.w // what the child actually chose first
      firstTry.current = false
      wrongStreak.current++
      sfx('soft')
      mascotEncourage()
      setShake((m) => ({ ...m, [tileKey]: (m[tileKey] ?? 0) + 1 }))
      if (wrongStreak.current >= 2) {
        const want = nextEmpty >= 0 ? pieces[nextEmpty] : null
        setGlow(tiles.find((t) => t.w === want && !used.has(t.key))?.key ?? null)
      }
    }
  }

  return (
    <DndArea className="w-full flex flex-col items-center gap-6">
      <div className="sticker bg-white relative w-full px-5 py-5 flex flex-col items-center gap-3">
        <div className="flex items-center gap-3">
          <SpeakerButton url={assetUrl(s.audio)} size={56} />
          <span className="text-xl text-ink-soft">{s.zh}</span>
        </div>
        <div className="flex flex-wrap justify-center gap-2.5">
          {pieces.map((w, k) => (
            <DropSlot
              key={k}
              id={String(k)}
              active={!done && k === nextEmpty}
              className={`min-w-[72px] h-[72px] rounded-2xl flex items-center justify-center ${
                placed[k] === null ? 'border-[3px] border-dashed border-ink/35 bg-bg-deep' : ''
              }`}
            >
              {placed[k] !== null && (
                <motion.div initial={{ scale: 1.3 }} animate={{ scale: 1 }} className={`${TILE_CLS} ${done ? '!bg-sun' : ''}`}>
                  {w}
                </motion.div>
              )}
            </DropSlot>
          ))}
        </div>
        <StarBurst show={done} />
      </div>
      <div className="flex flex-wrap justify-center gap-3 min-h-[80px]">
        {tiles.map((t) =>
          used.has(t.key) ? null : (
            <motion.div key={`${t.key}-${shake[t.key] ?? 0}`} animate={shake[t.key] ? { x: [0, -10, 10, -6, 6, 0] } : {}} transition={{ duration: 0.4 }}>
              <DragTile
                glow={glow === t.key}
                disabled={done}
                qaNext={qaKey === t.key}
                onTap={() => void attempt(t.key, nextEmpty)}
                onDrop={(slot) => slot !== null && void attempt(t.key, Number(slot))}
              >
                <div className={`${TILE_CLS} pointer-events-none`}>{t.w}</div>
              </DragTile>
            </motion.div>
          ),
        )}
      </div>
      <div className="h-[72px]">
        {done && (
          <Button tone="grass" onClick={onDone} data-qa-next>
            {last ? '继续 →' : '下一句 →'}
          </Button>
        )}
      </div>
    </DndArea>
  )
}

function OrderTask({ text, rec, onDone }: { text: Text; rec: Rec; onDone: () => void }) {
  const keys = useMemo(() => text.sentences.filter((s) => s.isKeySentence), [text])
  const [i, setI] = useState(0)
  const s = keys[i]
  return (
    <div className="w-full flex flex-col items-center">
      <Prompt>
        把词块排成正确的句子（{i + 1} / {keys.length}）
      </Prompt>
      <AnimatePresence mode="wait">
        <motion.div key={s.id} initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -60, opacity: 0 }} className="w-full">
          <OrderOne s={s} rec={rec} last={i + 1 >= keys.length} onDone={() => (i + 1 >= keys.length ? onDone() : setI(i + 1))} />
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// (2) 课文选词填空

type Blank = { key: string; sid: string; ti: number; wordId: string; surface: string }

/** One blank per sentence (longest target word, no repeated words), at most 4. */
function chooseBlanks(pack: Pack, text: Text, max = 4): Blank[] {
  const out: Blank[] = []
  const usedWords = new Set<string>()
  for (const s of text.sentences) {
    if (out.length >= max) break
    // sight words (a, the, I) are skipped: almost any of them fits grammatically
    const cands = tokensFor(pack, s).filter((t) => t.wordId && !usedWords.has(t.wordId) && !wordById(pack, t.wordId)?.isSightWord)
    if (cands.length === 0) continue
    const best = cands.reduce((a, b) => (b.core.length > a.core.length ? b : a))
    out.push({ key: `${s.id}:${best.i}`, sid: s.id, ti: best.i, wordId: best.wordId!, surface: best.core })
    usedWords.add(best.wordId!)
  }
  return out
}

function ClozeHint({ word }: { word: Word | undefined }) {
  if (!word) return <span className="text-ink/30">?</span>
  const clue = promptImage(word)
  return clue ? (
    <img src={assetUrl(clue)} alt="" className="w-[46px] h-[46px] opacity-90" draggable={false} />
  ) : (
    <span className="text-base text-ink-soft font-sans">{word.zh}</span>
  )
}

function ClozeTask({ pack, text, rec, onDone }: { pack: Pack; text: Text; rec: Rec; onDone: () => void }) {
  const blanks = useMemo(() => chooseBlanks(pack, text), [pack, text])
  const chips = useMemo(() => {
    const rand = mulberry32(hashString(text.id + 'cloze'))
    const answerIds = blanks.map((b) => b.wordId)
    const unitTargets = new Set(pack.texts.flatMap((t) => t.sentences.flatMap((s) => s.targetWordIds)))
    const extras = shuffle(
      pack.words.filter((w) => !answerIds.includes(w.id) && !w.isSightWord && unitTargets.has(w.id)),
      rand,
    ).slice(0, 2)
    return shuffle([...answerIds.map((id) => wordById(pack, id)).filter((w) => w !== undefined), ...extras], rand)
  }, [pack, text.id, blanks])

  const [filled, setFilled] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(blanks[0]?.key ?? null)
  const [shake, setShake] = useState<Record<string, number>>({})
  const [done, setDone] = useState(false)
  const tried = useRef(new Set<string>())
  const usedChips = new Set(blanks.filter((b) => filled.has(b.key)).map((b) => b.wordId))
  // e2e hook: the chip for the selected blank (or the first empty one, where a tap would go)
  const qaBlank = blanks.find((x) => x.key === selected && !filled.has(x.key)) ?? blanks.find((x) => !filled.has(x.key))
  const activeGap = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeGap.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selected])
  const selectedSentence = text.sentences.find((x) => x.id === blanks.find((b) => b.key === selected)?.sid)

  const attempt = async (wordId: string, blankKey: string | null) => {
    const b = blanks.find((x) => x.key === (blankKey ?? selected)) ?? blanks.find((x) => !filled.has(x.key))
    if (!b || filled.has(b.key) || done) return
    const first = !tried.current.has(b.key)
    tried.current.add(b.key)
    const w = wordById(pack, wordId)
    if (wordId === b.wordId) {
      if (first) rec('T4_cloze', b.wordId, true, { answer: w?.text ?? null })
      sfx('pop')
      const next = new Set(filled).add(b.key)
      setFilled(next)
      setSelected(blanks.find((x) => !next.has(x.key))?.key ?? null)
      const s = text.sentences.find((x) => x.id === b.sid)
      if (next.size === blanks.length) {
        setDone(true)
        mascotHappy()
        sfx('good')
      }
      if (s) {
        await sleep(250)
        void play(assetUrl(s.audio))
      }
    } else {
      if (first) rec('T4_cloze', b.wordId, false, { answer: w?.text ?? null })
      sfx('soft')
      mascotEncourage()
      setSelected(b.key)
      setShake((m) => ({ ...m, [wordId]: (m[wordId] ?? 0) + 1 }))
    }
  }

  if (blanks.length === 0) {
    return (
      <div className="flex flex-col items-center gap-6">
        <Prompt>这一关没有要填的词，继续吧！</Prompt>
        <Button tone="grass" onClick={onDone} data-qa-next>
          继续 →
        </Button>
      </div>
    )
  }

  return (
    <DndArea className="w-full flex flex-col items-center gap-4">
      {selectedSentence && (
        <div className="rounded-2xl bg-bg-deep px-4 py-2 text-lg text-ink-soft">
          <span className="text-ink">{selectedSentence.zh}</span>
        </div>
      )}
      <div className="relative w-full cloze-reading">
        <TextView
          pack={pack}
          text={text}
          renderToken={(s, t) => {
            const key = `${s.id}:${t.i}`
            const b = blanks.find((x) => x.key === key)
            if (!b) return <PlainToken tok={t} />
            const isFilled = filled.has(key)
            return (
              <span className="inline-flex items-center">
                {t.lead}
                <button
                  type="button"
                  onClick={() => {
                    if (isFilled) return
                    sfx('tap')
                    setSelected(key)
                  }}
                  ref={selected === key ? activeGap : undefined}
                  className="mx-0.5"
                >
                  <DropSlot
                    id={key}
                    active={!isFilled && selected === key}
                    className={`min-w-[96px] h-[56px] px-2 rounded-2xl flex items-center justify-center font-word ${
                      isFilled
                        ? 'bg-sun/70 font-bold'
                        : `border-[3px] border-dashed bg-white ${selected === key ? 'border-grape ring-4 ring-grape/25' : 'border-ink/35'}`
                    }`}
                  >
                    {isFilled ? (
                      <motion.span initial={{ scale: 1.4 }} animate={{ scale: 1 }}>
                        {t.core}
                      </motion.span>
                    ) : (
                      // meaning hint inside the blank (product feedback: otherwise several words could fit)
                      <ClozeHint word={wordById(pack, b.wordId)} />
                    )}
                  </DropSlot>
                </button>
                {t.trail}
              </span>
            )
          }}
        />
        <StarBurst show={done} />
      </div>
      {/* word chips stay reachable at the bottom while the child looks at blanks further up */}
      {!done && <div className="sticky bottom-0 z-20 w-full flex flex-wrap justify-center gap-3 min-h-[72px] py-3 bg-bg/90 backdrop-blur-sm border-t-2 border-ink/10">
        {chips.map((w) =>
          usedChips.has(w.id) ? null : (
            <motion.div key={`${w.id}-${shake[w.id] ?? 0}`} animate={shake[w.id] ? { x: [0, -10, 10, -6, 6, 0] } : {}} transition={{ duration: 0.4 }}>
              <DragTile disabled={done} qaNext={qaBlank?.wordId === w.id} onTap={() => void attempt(w.id, null)} onDrop={(slot) => slot !== null && void attempt(w.id, slot)}>
                <div className={`${TILE_CLS} bg-sky/20 pointer-events-none`}>{blanks.find((b) => b.wordId === w.id)?.surface ?? w.text}</div>
              </DragTile>
            </motion.div>
          ),
        )}
      </div>}
      <div className="h-[72px]">
        {done && (
          <Button tone="grass" onClick={onDone} data-qa-next>
            继续 →
          </Button>
        )}
      </div>
    </DndArea>
  )
}

// ---------------------------------------------------------------------------------------------
// (3) 对话角色扮演

function RolePlay({ pack, text, rec, onDone }: { pack: Pack; text: Text; rec: Rec; onDone: () => void }) {
  const reduce = useReducedMotion()
  const lines = text.sentences
  const [role, setRole] = useState<string | null>(null)
  const [i, setI] = useState(0)
  const [shown, setShown] = useState<string[]>([])
  const [wrong, setWrong] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const firstTry = useRef(true)
  const firstWrong = useRef<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const cur = lines[i] as Sentence | undefined
  const myTurn = !!role && !!cur && speakerOf(text, cur) === role
  const finished = !!role && i >= lines.length

  // the other role speaks automatically
  useEffect(() => {
    if (!role || !cur || speakerOf(text, cur) === role) return
    let alive = true
    void (async () => {
      await sleep(600)
      if (!alive) return
      setShown((sh) => (sh.includes(cur.id) ? sh : [...sh, cur.id]))
      await play(assetUrl(cur.audio))
      if (!alive) return
      await sleep(350)
      if (alive) setI((x) => x + 1)
    })()
    return () => {
      alive = false
    }
  }, [role, cur, text])

  useEffect(() => {
    if (finished) {
      sfx('win')
      mascotHappy()
    }
  }, [finished])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' })
  }, [shown.length, myTurn, reduce])

  const choices = useMemo(() => {
    if (!cur) return []
    const rand = mulberry32(hashString(cur.id + 'role'))
    const others = shuffle(
      lines.filter((s) => s.id !== cur.id && s.text !== cur.text),
      rand,
    ).slice(0, 2)
    return shuffle([cur, ...others], rand)
  }, [cur, lines])

  const pick = async (s: Sentence) => {
    if (!cur || busy || wrong.has(s.id)) return
    if (s.id === cur.id) {
      setBusy(true)
      rec('T4_roleplay', null, firstTry.current, { answer: firstWrong.current ?? cur.id })
      firstWrong.current = null
      sfx('good')
      mascotHappy()
      setShown((sh) => [...sh, cur.id])
      await play(assetUrl(cur.audio))
      await sleep(300)
      firstTry.current = true
      setWrong(new Set())
      setBusy(false)
      setI((x) => x + 1)
    } else {
      if (firstTry.current) firstWrong.current = s.id // the line the child actually picked first
      firstTry.current = false
      sfx('soft')
      mascotEncourage()
      setWrong((w) => new Set(w).add(s.id))
    }
  }

  const restart = (r: string) => {
    stopAudio()
    firstTry.current = true
    firstWrong.current = null
    setWrong(new Set())
    setShown([])
    setI(0)
    setRole(r)
  }

  if (!role) {
    return (
      <div className="flex flex-col items-center gap-6">
        <Prompt>我们来演一演！你想当谁？</Prompt>
        <div className="flex gap-6 flex-wrap justify-center">
          {text.speakers.map((sp, k) => (
            <motion.button
              key={sp}
              type="button"
              data-qa-next={k === 0 || undefined}
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                sfx('tap')
                restart(sp)
              }}
              className="sticker px-8 py-5 flex flex-col items-center gap-3 cursor-pointer hover:bg-sun/20"
            >
              <Avatar name={sp} idx={speakerIndex(text, sp)} size={88} />
              <span className="text-2xl font-display">我来当 {sp}</span>
            </motion.button>
          ))}
        </div>
      </div>
    )
  }

  const others = text.speakers.filter((sp) => sp !== role)
  return (
    <div className="w-full flex flex-col items-center gap-4">
      <Prompt>
        你是 <b className="text-ink">{role}</b>。轮到你时，选出你要说的话
      </Prompt>
      <div className="relative w-full flex flex-col gap-4">
        {shown.map((id) => {
          const s = lines.find((x) => x.id === id)
          if (!s) return null
          const name = speakerOf(text, s)
          return (
            <Bubble key={id} name={name === role ? `${name}（我）` : name} idx={speakerIndex(text, name)} right={name === role} onClick={() => void play(assetUrl(s.audio))}>
              <TokenLine>
                {tokensFor(pack, s).map((t) => (
                  <PlainToken key={t.i} tok={t} />
                ))}
              </TokenLine>
            </Bubble>
          )
        })}
        {!myTurn && !finished && cur && (
          <div className="flex items-center gap-2 text-xl text-ink-soft font-display">
            <motion.span animate={{ opacity: [0.3, 1, 0.3] }} transition={{ repeat: Infinity, duration: 1.2 }}>
              <Icon name="chat" size={30} />
            </motion.span>
            {speakerOf(text, cur)} 在说话…
          </div>
        )}
        <StarBurst show={finished} />
      </div>

      {myTurn && cur && (
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="w-full flex flex-col items-end gap-3">
          <p className="text-xl font-display text-ink-soft">轮到你啦！你要说哪一句？</p>
          {choices.map((c) => {
            const isWrong = wrong.has(c.id)
            const hint = wrong.size > 0 && c.id === cur.id
            return (
              <motion.button
                key={`${cur.id}-${c.id}-${isWrong ? 1 : 0}`}
                type="button"
                disabled={busy}
                data-qa-next={(!busy && c.id === cur.id) || undefined}
                data-option={c.id}
                onClick={() => void pick(c)}
                animate={isWrong ? { x: [0, -10, 10, -6, 6, 0] } : hint && !reduce ? { scale: [1, 1.04, 1] } : {}}
                transition={hint ? { duration: 1.2, repeat: Infinity } : { duration: 0.4 }}
                className={`sticker min-h-[64px] px-5 py-2 text-left font-word text-[1.6rem] max-w-[min(90%,680px)] ${
                  isWrong ? 'opacity-40' : hint ? 'bg-sun/40 ring-4 ring-sun' : 'bg-white hover:bg-sun/15'
                } cursor-pointer`}
              >
                {c.text}
              </motion.button>
            )
          })}
        </motion.div>
      )}

      <div ref={endRef} className="min-h-[72px] flex items-center gap-4 flex-wrap justify-center">
        {finished && (
          <>
            <p className="w-full text-center text-3xl font-display">演得真棒！</p>
            {others.length > 0 && (
              <Button tone="white" onClick={() => restart(others[0])}>
                换我当 {others[0]}
              </Button>
            )}
            <Button tone="grass" onClick={onDone} data-qa-next>
              继续 →
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------

type Part = 'order' | 'cloze' | 'roleplay'
const PART_LABEL: Record<Part, string> = { order: '排句子', cloze: '选词填空', roleplay: '角色扮演' }

/** T4 互动练习 (spec 5.4): 句子排序 → 课文选词填空 → 对话角色扮演 (dialogue only). */
export function T4Practice({ pack, text, onDone, partBar }: { partBar?: HTMLElement | null; pack: Pack; text: Text; onDone: () => void }) {
  const { rec } = useRecorder(pack)
  const parts = useMemo<Part[]>(() => {
    const p: Part[] = []
    if (text.sentences.some((s) => s.isKeySentence)) p.push('order')
    p.push('cloze')
    if (isDialogue(text) && text.speakers.length >= 2) p.push('roleplay')
    return p
  }, [text])
  const [idx, setIdx] = useState(0)
  const part = parts[idx]
  const next = () => {
    stopAudio()
    if (idx + 1 >= parts.length) onDone()
    else setIdx(idx + 1)
  }

  return (
    <div className="w-full max-w-[920px] mx-auto flex flex-col items-center gap-3">
      {partBar && createPortal(parts.map((p, k) => (
        <span key={p} aria-current={k === idx ? 'step' : undefined} className={k < idx ? 'text-grass' : k === idx ? 'text-grape font-bold' : 'text-ink-soft'}>
          {k < idx ? '✓' : k + 1} {PART_LABEL[p]}
        </span>
      )), partBar)}
      <AnimatePresence mode="wait">
        <motion.div key={part} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} className="w-full" data-stage={`T4-${part}`}>
          {part === 'order' && <OrderTask text={text} rec={rec} onDone={next} />}
          {part === 'cloze' && <ClozeTask pack={pack} text={text} rec={rec} onDone={next} />}
          {part === 'roleplay' && <RolePlay pack={pack} text={text} rec={rec} onDone={next} />}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
