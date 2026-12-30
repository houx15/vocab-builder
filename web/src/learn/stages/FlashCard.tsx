import { motion } from 'motion/react'
import { useState } from 'react'
import { assetUrl, promptImage, type Word } from '../../lib/content'
import { play } from '../../lib/audio'
import { PhonicsBlock } from '../../components/Block'
import { Button } from '../../components/ui'
import { WordImage } from '../common'
import { Icon } from '../../components/Icon'

/** Flashcard (spec 4.8): picture + Chinese → think → flip → self-rate. Self-rating never affects mastery. */
export function FlashCard({ word, onAnswer }: { word: Word; onAnswer: (gotIt: boolean) => void }) {
  const [flipped, setFlipped] = useState(false)
  const flip = () => {
    if (flipped) return
    setFlipped(true)
    void play(assetUrl(word.audio))
  }
  return (
    <div className="flex flex-col items-center gap-6 w-full">
      <p className="text-2xl font-display text-ink-soft">在心里想一想这个单词，然后翻开卡片</p>
      <div style={{ perspective: 1200 }} className="w-full max-w-[560px] min-h-[340px]">
        <motion.div
          className="relative w-full min-h-[340px] grid cursor-pointer text-center"
          style={{ transformStyle: 'preserve-3d' }}
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={{ duration: 0.6, type: 'spring', stiffness: 110, damping: 14 }}
          data-qa-next={!flipped || undefined}
          onClick={flip}
        >
          <div className="sticker [grid-area:1/1] min-w-0 px-3 py-5 flex flex-col items-center justify-center gap-4 bg-[#FFFDF5]" aria-hidden={flipped} style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}>
            {promptImage(word) ? <WordImage word={word} size={160} /> : <Icon name="think" size={110} className="text-grape" />}
            <p className="text-4xl">{word.zh}</p>
            <p className="text-ink-soft">点我翻开</p>
          </div>
          <div className="sticker [grid-area:1/1] min-w-0 px-3 py-5 flex flex-col items-center justify-center gap-6 bg-[#F0FAFF]" aria-hidden={!flipped} style={{ visibility: flipped ? 'visible' : 'hidden', backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden', transform: 'rotateY(180deg)' }}>
            <div className="flex flex-wrap justify-center gap-2">
              {word.phonics.map((b, i) => (
                <PhonicsBlock key={i} block={b} size={word.phonics.length > 8 ? 'sm' : 'lg'} />
              ))}
            </div>
            <p className="text-3xl">{word.zh}</p>
          </div>
        </motion.div>
      </div>
      <div className="h-[72px] flex gap-6">
        {flipped && (
          <>
            <Button tone="white" size="lg" onClick={() => onAnswer(false)}>
              <span className="inline-flex items-center gap-2"><Icon name="no" size={28} />没想到</span>
            </Button>
            <Button tone="grass" size="lg" onClick={() => onAnswer(true)} data-qa-next>
              <span className="inline-flex items-center gap-2"><Icon name="yes" size={28} />我想到了</span>
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
