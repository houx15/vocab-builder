import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import type { Block, BlockType, Word } from '../lib/content'

export const BLOCK_COLOR: Record<BlockType, string> = {
  consonant: 'var(--block-consonant)',
  consonant_digraph: 'var(--block-digraph)',
  consonant_blend: 'var(--block-consonant)',
  short_vowel: 'var(--block-vowel)',
  long_vowel: 'var(--block-vowel)',
  vowel_team: 'var(--block-vowel-team)',
  r_controlled: 'var(--block-r-controlled)',
  magic_e: 'var(--block-silent)',
  silent: 'var(--block-silent)',
  irregular: 'var(--block-irregular)',
}

export const BLOCK_LABEL: Record<BlockType, string> = {
  consonant: '辅音',
  consonant_digraph: '辅音组合',
  consonant_blend: '辅音连缀',
  short_vowel: '元音',
  long_vowel: '元音',
  vowel_team: '元音组合',
  r_controlled: 'r 控制元音',
  magic_e: '不发音的 e',
  silent: '不发音',
  irregular: '特殊读音',
}

export type BlockSize = 'sm' | 'md' | 'lg' | 'xl'
const SIZE: Record<BlockSize, string> = {
  sm: 'text-2xl min-w-[44px] h-[52px] px-2 rounded-xl',
  md: 'text-4xl min-w-[60px] h-[72px] px-3 rounded-2xl',
  lg: 'text-5xl min-w-[76px] h-[92px] px-4 rounded-[22px]',
  xl: 'text-7xl min-w-[96px] h-[120px] px-5 rounded-[28px]',
}

export function blockStyle(type: BlockType) {
  const silent = type === 'magic_e' || type === 'silent'
  return {
    background: BLOCK_COLOR[type],
    color: silent ? 'var(--ink)' : '#fff',
  }
}

interface Props {
  block: Pick<Block, 'grapheme' | 'type'>
  size?: BlockSize
  highlight?: boolean
  dim?: boolean
  onClick?: () => void
  className?: string
  children?: ReactNode
  layoutId?: string
  /** e2e hook: this tile is what a child who knows the answer taps next. */
  qaNext?: boolean
}

/** A coloured grapheme tile. Colours follow spec 9.3 everywhere in the app. */
export function PhonicsBlock({ block, size = 'md', highlight, dim, onClick, className = '', children, layoutId, qaNext }: Props) {
  const irregular = block.type === 'irregular'
  return (
    <motion.button
      type="button"
      layoutId={layoutId}
      data-qa-next={qaNext || undefined}
      onClick={onClick}
      disabled={!onClick}
      animate={highlight ? { y: -10, scale: 1.08 } : { y: 0, scale: 1 }}
      whileTap={onClick ? { scale: 0.92 } : undefined}
      transition={{ type: 'spring', stiffness: 500, damping: 22 }}
      className={`font-word font-bold inline-flex items-center justify-center border-[3px] border-[var(--line)] shadow-[var(--shadow-pop)] disabled:cursor-default ${
        irregular ? 'irregular-pattern border-dashed' : ''
      } ${SIZE[size]} ${className}`}
      style={{ ...blockStyle(block.type), opacity: dim ? 0.35 : 1 }}
    >
      {block.grapheme === ' ' ? '␣' : block.grapheme}
      {children}
    </motion.button>
  )
}

/** The whole word as joined blocks (no gaps) — used when the word is "whole". */
export function JoinedWord({ word, size = 'lg', colored = true }: { word: Word; size?: BlockSize; colored?: boolean }) {
  const text = { sm: 'text-3xl', md: 'text-5xl', lg: 'text-7xl', xl: 'text-8xl' }[size]
  return (
    <span className={`font-word font-bold tracking-wide max-w-full [overflow-wrap:anywhere] ${word.text.length > 14 ? 'text-3xl sm:text-4xl' : text}`}>
      {word.phonics.map((b, i) => (
        <span
          key={i}
          style={colored ? { color: b.type === 'magic_e' || b.type === 'silent' ? 'var(--ink-soft)' : BLOCK_COLOR[b.type] } : undefined}
          className={b.type === 'irregular' && colored ? 'underline decoration-dashed decoration-4 underline-offset-8' : ''}
        >
          {b.grapheme}
        </span>
      ))}
    </span>
  )
}

/** What changed when a base word became part of this one: wide → wid is "去掉 e". */
export function spellingChange(m: Word['morphemes'][number]): string | null {
  if (!m.base || m.base === m.text) return null
  if (m.base.startsWith(m.text)) return `去掉 ${m.base.slice(m.text.length)}`
  if (m.text.startsWith(m.base)) return `双写 ${m.text.slice(m.base.length)}` // big → bigg(er)
  return `${m.base} → ${m.text}`
}

/** Morpheme layer under the blocks, e.g. `cat | s`, or `wide + er` with 去掉 e (spec 4.3). */
export function MorphemeBar({ word }: { word: Word }) {
  if (word.morphemes.length === 0) return null
  const changes = word.morphemes.map(spellingChange)
  const join = changes.some(Boolean) ? '+' : '|'
  return (
    <div className="flex flex-col items-center gap-1 mt-3">
      <div className="flex items-center gap-2 text-ink-soft font-word text-2xl" data-qa-morphemes>
        {word.morphemes.map((m, i) => (
          <span key={i} className="flex items-center gap-2">
            {i > 0 && <span className="text-ink/30">{join}</span>}
            <span className={`px-3 py-1 rounded-full ${m.role === 'root' ? 'bg-sky/20' : 'bg-sun/30'}`}>
              {m.base ?? m.text}
              <span className="ml-1 text-sm font-sans">{m.role === 'root' ? '词根' : m.role === 'suffix' ? '后缀' : '前缀'}</span>
            </span>
          </span>
        ))}
      </div>
      {changes.some(Boolean) && (
        <div className="text-base text-ink-soft">
          {word.morphemes.map((m, i) => (changes[i] ? `${m.base} ${changes[i]}` : null)).filter(Boolean).join('，')}，再加{' '}
          {word.morphemes.filter((m) => m.role === 'suffix').map((m) => m.text).join(' ')}
        </div>
      )}
    </div>
  )
}
