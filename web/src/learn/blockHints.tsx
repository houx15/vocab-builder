import { motion } from 'motion/react'
import { letterUrl, phonemeUrl, type Block, type Pack } from '../lib/content'
import { play, sleep } from '../lib/audio'

/**
 * Help for a spelling block that was missed (S3 / S4, decisions.md #72):
 * 1st miss → the slot shows the block's sound and plays it;
 * 2nd miss → the right tile shines and the sound plays again;
 * placed right after a miss → its letters are said one by one, then its sound.
 */
export type SlotHelp = 'sound' | 'shine'

export const helpAfter = (misses: number): SlotHelp | null => (misses >= 2 ? 'shine' : misses === 1 ? 'sound' : null)

/** Play the block's sound (silent blocks: a short pause). */
export async function sayBlock(pack: Pack, block: Block): Promise<void> {
  const url = block.phoneme ? phonemeUrl(pack, block.phoneme) : null
  if (url) await play(url)
  else await sleep(400)
}

/** Say each letter's name (e, e), then the block's sound (/iː/). `onStep` gets the letter index, then letters.length for the sound. */
export async function spellBlock(pack: Pack, block: Block, onStep: (i: number) => void): Promise<void> {
  const letters = [...block.grapheme].filter((c) => /[a-z]/i.test(c))
  for (let i = 0; i < letters.length; i++) {
    onStep(i)
    const url = letterUrl(pack, letters[i])
    if (url) await play(url)
    else await sleep(350)
    await sleep(120)
  }
  onStep(letters.length)
  await sayBlock(pack, block)
  await sleep(200)
}

/** Under a slot: the sound hint after a miss, or the letters being spelled out (step = current letter; letters.length = the sound). */
export function SlotHint({ block, help, step }: { block: Block; help: SlotHelp | null; step: number | null }) {
  const sound = block.phoneme ? `/${block.phoneme}/` : '不发音'
  if (step !== null) {
    const letters = [...block.grapheme].filter((c) => /[a-z]/i.test(c))
    return (
      <div className="h-8 flex items-center gap-2 font-word text-2xl" data-qa-spelling>
        {letters.map((c, i) => (
          <motion.span key={i} animate={{ scale: step === i ? 1.35 : 1, opacity: step >= i ? 1 : 0.35 }} className="font-bold">
            {c}
          </motion.span>
        ))}
        <motion.span animate={{ scale: step === letters.length ? 1.25 : 1, opacity: step >= letters.length ? 1 : 0.35 }} className="text-ink-soft">
          → {sound}
        </motion.span>
      </div>
    )
  }
  return (
    <div className="h-8 flex items-center font-word text-2xl text-ink-soft" data-qa-hint={help ?? undefined}>
      {help && (
        <motion.span initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>
          {sound}
        </motion.span>
      )}
    </div>
  )
}
