import { motion } from 'motion/react'
import { assetUrl, exampleOf } from '../../lib/content'
import { play, sleep } from '../../lib/audio'
import { Button, SpeakerButton } from '../../components/ui'
import { ExampleSentence, useOnce, useRecorder, WordImage, type StageProps } from '../common'
import { JoinedWord } from '../../components/Block'
import { Icon } from '../../components/Icon'

/** S1 建立联系 (spec 4.2): sound + meaning + picture. Not scored, only a view event. */
export function S1Meet({ pack, word, onDone }: StageProps) {
  const { rec } = useRecorder(pack)
  const audio = assetUrl(word.audio)
  const example = exampleOf(pack, word)
  const normalized = (text: string) => text.trim().toLowerCase().replace(/[.!?]+$/, '')
  const sentence = example && normalized(example.text) !== normalized(word.text) ? example : null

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

  const hasArt = !word.imageless && !!word.image

  return (
    <motion.article initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="sticker meet-card" data-illustrated={hasArt}>
      {hasArt && (
        <div className="meet-art">
          <WordImage word={word} size={236} />
        </div>
      )}
      <div className="meet-content">
        <div className="meet-word">
          <JoinedWord word={word} size="lg" colored={false} />
          <SpeakerButton url={audio} size={58} />
        </div>
        <p className="meet-meaning">
          <span>{word.pos}</span>
          <strong>{word.zh}</strong>
        </p>
        {word.formPronunciations?.map((form) => (
          <div key={`${form.labelZh}-${form.text}`} className="flex flex-wrap items-center justify-center gap-2">
            <span>{form.labelZh}</span>
            <strong lang="en">{form.text}</strong>
            <span>/{form.textbookIpa}/</span>
            <SpeakerButton url={assetUrl(form.audio)} size={44} />
          </div>
        ))}
        {sentence && (
          <div className="meet-example">
            <ExampleSentence pack={pack} word={word} strong={word.imageless} />
            <SpeakerButton url={assetUrl(sentence.audio)} size={word.imageless ? 56 : 44} />
          </div>
        )}
        <Button
          tone="grass"
          className="inline-flex items-center gap-3"
          data-qa-next
          onClick={() => {
            rec('S1_view', word.id, true)
            onDone()
          }}
        >
          下一个 <Icon name="arrow-right" size={22} />
        </Button>
      </div>
    </motion.article>
  )
}
