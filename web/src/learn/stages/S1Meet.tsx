import { motion } from 'motion/react'
import { assetUrl, sentenceById } from '../../lib/content'
import { play, sleep } from '../../lib/audio'
import { Button, SpeakerButton } from '../../components/ui'
import { ExampleSentence, useOnce, useRecorder, WordImage, type StageProps } from '../common'
import { JoinedWord } from '../../components/Block'

/** S1 建立联系 (spec 4.2): sound + meaning + picture. Not scored, only a view event. */
export function S1Meet({ pack, word, onDone }: StageProps) {
  const { rec } = useRecorder(pack)
  const audio = assetUrl(word.audio)
  const sentence = sentenceById(pack, word.exampleSentenceId)

  useOnce(() => {
    let cancelled = false
    void (async () => {
      await sleep(500)
      if (!cancelled) await play(audio)
      await sleep(600)
      if (!cancelled) await play(audio)
    })()
    return () => {
      cancelled = true
    }
  })

  return (
    <div className="flex flex-col items-center gap-6 w-full">
      <motion.div
        initial={{ rotateY: 180, scale: 0.8 }}
        animate={{ rotateY: 0, scale: 1 }}
        transition={{ duration: 0.6, type: 'spring', stiffness: 120 }}
        style={{ transformPerspective: 1000 }}
        className="sticker w-full max-w-[640px] px-8 py-8 flex flex-col items-center gap-4"
      >
        {!word.imageless && <WordImage word={word} size={200} />}
        <div className="flex items-center gap-5">
          <JoinedWord word={word} size="lg" colored={false} />
          <SpeakerButton url={audio} />
        </div>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }} className="text-3xl font-sans">
          <span className="text-ink-soft text-xl mr-2">{word.pos}</span>
          {word.zh}
        </motion.div>
        {word.imageless ? (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }} className="mt-2 w-full rounded-2xl bg-bg-deep p-5 flex items-center justify-center gap-4">
            <ExampleSentence pack={pack} word={word} strong />
            {sentence && <SpeakerButton url={assetUrl(sentence.audio)} size={52} />}
          </motion.div>
        ) : (
          <ExampleSentence pack={pack} word={word} />
        )}
      </motion.div>
      <Button
        tone="grass"
        size="lg"
        data-qa-next
        onClick={() => {
          rec('S1_view', word.id, true)
          onDone()
        }}
      >
        下一个 →
      </Button>
    </div>
  )
}
