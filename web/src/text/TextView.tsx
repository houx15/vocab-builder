import { TranslationSlot } from './translationSlot'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { useContext, useState, type ReactNode } from 'react'
import type { Pack, Sentence, Text } from '../lib/content'
import { sfx } from '../lib/audio'
import { SPEAKER_BG, SPEAKER_TINT, isDialogue, speakerIndex, speakerOf, tokensFor, type Token } from './tokens'

export function Avatar({ name, idx, size = 56 }: { name: string; idx: number; size?: number }) {
  return (
    <div
      className={`shrink-0 rounded-full border-[3px] border-[var(--line)] ${SPEAKER_BG[idx]} text-white font-display font-semibold flex items-center justify-center shadow-[var(--shadow-pop)]`}
      style={{ width: size, height: size, fontSize: size * 0.42 }}
      aria-hidden
    >
      {Array.from(name.trim())[0]?.toUpperCase() || '?'}
    </div>
  )
}

/** Chat bubble for one dialogue line (left = first speaker, right = others / "me"). */
export function Bubble({
  name,
  idx,
  right,
  active,
  dim,
  onClick,
  children,
  below,
  aside,
}: {
  name: string
  idx: number
  right: boolean
  active?: boolean
  dim?: boolean
  onClick?: () => void
  children: ReactNode
  below?: ReactNode
  aside?: ReactNode
}) {
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: dim ? 0.5 : 1, y: 0 }}
      className={`flex items-end gap-3 w-full ${right ? 'flex-row-reverse' : ''}`}
    >
      <Avatar name={name} idx={idx} />
      <div className={`flex flex-col max-w-[min(78%,640px)] ${right ? 'items-end' : 'items-start'}`}>
        <span className="text-base font-display text-ink-soft px-2">{name}</span>
        <motion.div
          onClick={onClick}
          animate={{ scale: active ? 1.03 : 1 }}
          className={`sticker px-4 py-2 ${SPEAKER_TINT[idx]} ${onClick ? 'cursor-pointer' : ''} ${active ? 'ring-4 ring-sun' : ''} ${
            right ? 'rounded-br-md' : 'rounded-bl-md'
          }`}
        >
          {children}
          {below}
        </motion.div>
      </div>
      {aside}
    </motion.div>
  )
}

export function ZhToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-label={open ? '收起中文' : '显示中文'}
      onClick={(e) => {
        e.stopPropagation()
        sfx('tap')
        onToggle()
      }}
      className={`btn shrink-0 !w-14 !h-14 !min-w-0 text-xl ${open ? 'bg-sun' : 'bg-white'}`}
    >
      中
    </button>
  )
}

/** Base look for a word token: big enough to tap (≥56px). */
export const TOKEN_CLS = 'relative inline-flex items-center justify-center min-h-[56px] min-w-[56px] px-1.5 rounded-2xl'

export function PlainToken({ tok }: { tok: Token }) {
  return (
    <span className={TOKEN_CLS}>
      {tok.lead}
      {tok.core}
      {tok.trail}
    </span>
  )
}

export function TokenLine({ children }: { children: ReactNode }) {
  return <div className="font-word text-[1.9rem] leading-tight flex flex-wrap items-center gap-x-0.5 text-ink">{children}</div>
}

/**
 * Renders a text as chat bubbles (dialogue) or a stack of lines on paper (passage),
 * each sentence with a collapsible Chinese translation. Token rendering is delegated.
 */
export function TextView({
  pack,
  text,
  renderToken,
  onSentenceTap,
  activeId,
  dimInactive,
  sentenceRef,
  groupPhrases = true,
}: {
  pack: Pack
  text: Text
  renderToken: (s: Sentence, tok: Token) => ReactNode
  onSentenceTap?: (s: Sentence) => void
  activeId?: string | null
  dimInactive?: boolean
  groupPhrases?: boolean
  sentenceRef?: (id: string, el: HTMLElement | null) => void
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const allOpen = open.size === text.sentences.length
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const dialogue = isDialogue(text)

  const slot = useContext(TranslationSlot)
  const translationButton = (
        <button
          type="button"
          onClick={() => {
            sfx('tap')
            setOpen(allOpen ? new Set() : new Set(text.sentences.map((s) => s.id)))
          }}
          className={slot ? 'rounded-full bg-white text-grass-dark px-3 py-1 font-semibold' : 'btn bg-white text-lg px-5'}
        >
          {allOpen ? '收起中文' : '显示全部中文'}
        </button>
  )
  const zh = (s: Sentence) =>
    open.has(s.id) ? (
      <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="text-lg text-ink-soft px-1.5 pb-1">
        {s.zh}
      </motion.p>
    ) : null

  const line = (s: Sentence) => <TokenLine>{tokensFor(pack, s, groupPhrases).map((t) => <span key={t.i}>{renderToken(s, t)}</span>)}</TokenLine>

  return (
    <div className="lesson-text w-full flex flex-col gap-3">
      {slot ? createPortal(translationButton, slot) : <div className="flex justify-end">{translationButton}</div>}
      {dialogue ? (
        <div className="flex flex-col gap-4">
          {text.sentences.map((s) => {
            const name = speakerOf(text, s)
            const idx = speakerIndex(text, name)
            return (
              <div key={s.id} ref={(el) => sentenceRef?.(s.id, el)}>
                <Bubble
                  name={name}
                  idx={idx}
                  right={idx % 2 === 1}
                  active={activeId === s.id}
                  dim={dimInactive && !!activeId && activeId !== s.id}
                  onClick={onSentenceTap ? () => onSentenceTap(s) : undefined}
                  below={zh(s)}
                  aside={<ZhToggle open={open.has(s.id)} onToggle={() => toggle(s.id)} />}
                >
                  {line(s)}
                </Bubble>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="sticker px-5 py-4 flex flex-col gap-2 bg-white">
          {text.sentences.map((s) => (
            <motion.div
              key={s.id}
              ref={(el) => sentenceRef?.(s.id, el)}
              animate={{ opacity: dimInactive && activeId && activeId !== s.id ? 0.5 : 1 }}
              className={`flex items-start gap-2 rounded-2xl px-1 ${activeId === s.id ? 'bg-sun/25' : ''}`}
            >
              <div className={`flex-1 ${onSentenceTap ? 'cursor-pointer' : ''}`} onClick={onSentenceTap ? () => onSentenceTap(s) : undefined}>
                {line(s)}
                {zh(s)}
              </div>
              <ZhToggle open={open.has(s.id)} onToggle={() => toggle(s.id)} />
            </motion.div>
          ))}
        </div>
      )}
    </div>
  )
}
