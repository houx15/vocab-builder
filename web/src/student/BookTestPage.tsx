import { motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { LetterKeyboard } from '../components/Keyboard'
import { Mascot } from '../components/Mascot'
import { Button, SpeakerButton, StarBurst } from '../components/ui'
import { WordImage } from '../learn/common'
import { play, sleep, stopAudio } from '../lib/audio'
import { completeBookTest, getBookTest, loadPending, sendAnswer, type StudentBookTest } from '../lib/bookTest'
import { assetUrl, loadPack, type Pack, type Word } from '../lib/content'
import { uuid } from '../lib/rng'
import { useSession } from '../lib/session'
import './student.css'

/**
 * 毕业测试 (decisions.md #75): a typed 听写 of a fixed sample of a book's words. The word is read
 * twice; the picture and the Chinese meaning tell homophones apart. No spelling, no phonics
 * blocks, no hints and no right/wrong until the end. Measurement only.
 */

const MAX_WORD_MS = 3 * 60 * 1000 // a word left open for longer counts as a break

function message(p: number) {
  if (p >= 90) return '太棒了！这一册的单词你记得真牢！'
  if (p >= 70) return '很不错！大部分单词你都会写了。'
  if (p >= 50) return '已经会写一半多啦，继续加油！'
  return '没关系，多复习几次，下次会更好！'
}

export function BookTestPage() {
  const { testId = '' } = useParams()
  const [test, setTest] = useState<StudentBookTest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [answered, setAnswered] = useState<Set<string>>(new Set())
  const [packs, setPacks] = useState<Record<string, Pack>>({})
  const [typed, setTyped] = useState('')
  const [saving, setSaving] = useState<'idle' | 'pending' | 'completing'>('idle')
  const shownAt = useRef(Date.now())
  const lastTick = useRef(Date.now())

  // load: send anything left from last time, then take the server's position
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        await sendAnswer(testId, null)
        const t = await getBookTest(testId)
        if (!live) return
        const done = new Set(t.items.slice(0, t.test.position).map((i) => i.wordId))
        for (const p of loadPending(testId)) done.add(p.wordId)
        setAnswered(done)
        setTest(t)
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : '加载失败')
      }
    })()
    return () => {
      live = false
      stopAudio()
    }
  }, [testId])

  // packs of every unit in the test (words, audio, pictures)
  const unitKey = test ? [...new Set(test.items.map((i) => i.unitId))].join(',') : ''
  useEffect(() => {
    for (const id of unitKey ? unitKey.split(',') : []) void loadPack(id).then((p) => setPacks((x) => ({ ...x, [id]: p })))
  }, [unitKey])

  const items = test?.items ?? []
  const idx = items.findIndex((i) => !answered.has(i.wordId))
  const item = idx >= 0 ? items[idx] : null
  const word: Word | undefined = item ? packs[item.unitId]?.words.find((w) => w.id === item.wordId) : undefined
  const audio = word ? assetUrl(word.audio) : null

  // read the word twice when it comes up
  useEffect(() => {
    if (!audio || test?.result) return
    let live = true
    shownAt.current = Date.now()
    void (async () => {
      await sleep(400)
      if (!live) return
      await play(audio)
      await sleep(1500)
      if (live) await play(audio)
    })()
    return () => {
      live = false
    }
  }, [audio, test?.result])

  const finish = useCallback(async () => {
    setSaving('completing')
    const pos = await sendAnswer(testId, null)
    if (loadPending(testId).length > 0 && pos === null) {
      setSaving('pending')
      return
    }
    try {
      const t = await completeBookTest(testId)
      setTest(t)
      setSaving('idle')
      void useSession.getState().loadHome()
    } catch {
      setSaving('pending')
    }
  }, [testId])

  const submit = useCallback(
    (answer: string) => {
      if (!item) return
      const now = Date.now()
      const delta = Math.min(MAX_WORD_MS, now - lastTick.current)
      lastTick.current = now
      stopAudio()
      void sendAnswer(
        testId,
        { id: uuid(), wordId: item.wordId, answer: answer.trim(), clientTs: new Date().toISOString(), responseMs: Math.min(MAX_WORD_MS, now - shownAt.current) },
        delta,
      )
      setAnswered((s) => new Set([...s, item.wordId]))
      setTyped('')
    },
    [item, testId],
  )

  // the last word answered: hand in
  const allDone = !!test && !test.result && items.length > 0 && idx < 0
  useEffect(() => {
    if (allDone && saving === 'idle') void finish()
  }, [allDone, saving, finish])

  const onKey = useCallback((ch: string) => setTyped((t) => (t.length < 40 ? t + ch : t)), [])
  const onBackspace = useCallback(() => setTyped((t) => t.slice(0, -1)), [])
  const onEnter = useCallback(() => {
    if (typed.trim()) submit(typed)
  }, [typed, submit])

  if (error)
    return (
      <main className="entry-screen">
        <section className="welcome-card">
          <p role="alert" className="entry-error">{error}</p>
          <Link to="/home" className="btn bg-white">回到首页</Link>
        </section>
      </main>
    )
  if (!test) return <div className="paper h-full flex items-center justify-center"><Mascot size={120} mood="think" /></div>
  if (test.result) return <BookTestResult test={test} packs={packs} />

  const total = items.length
  const done = Math.min(total, answered.size)
  return (
    <main className="book-test" aria-label="毕业测试">
      <header className="book-test-top">
        <Link to="/home" className="btn bg-white font-display text-base" aria-label="先休息，下次接着写">
          先休息
        </Link>
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg">毕业测试 · {test.test.bookName}</p>
          <div className="book-test-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="测试进度">
            <span style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
          </div>
        </div>
        <span className="font-display tabular-nums text-lg" data-testid="test-progress">{Math.min(done + 1, total)} / {total}</span>
      </header>

      {allDone ? (
        <section className="welcome-card">
          <Mascot size={140} mood="think" />
          <h1 className="font-display">{saving === 'pending' ? '网络有点慢，答案还没保存好' : '正在交卷…'}</h1>
          {saving === 'pending' && (
            <Button tone="grass" onClick={() => void finish()}>
              再试一次
            </Button>
          )}
        </section>
      ) : !word ? (
        <p className="dashboard-empty p-8" role="status">正在准备…</p>
      ) : (
        <div className="flex flex-col items-center gap-4 w-full" data-test-word={word.id}>
          <p className="text-xl text-ink-soft">听读音，写出这个单词</p>
          <div className="sticker w-full max-w-[760px] px-4 sm:px-6 py-5 flex flex-col items-center gap-3">
            <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-6">
              {!word.imageless && word.image && <WordImage word={word} size={110} />}
              <div className="text-2xl sm:text-3xl">{word.zh}</div>
              <SpeakerButton url={audio} />
            </div>
            <div className="spell-answer w-full max-w-[540px] min-h-[86px] rounded-2xl border border-[var(--line)] bg-white flex items-center justify-center px-3 py-1 font-word text-3xl sm:text-5xl font-bold" data-testid="test-answer">
              {typed}
              <motion.span animate={{ opacity: [1, 0, 1] }} transition={{ repeat: Infinity, duration: 1 }} className="w-[3px] h-[1em] bg-ink/60 rounded ml-1" />
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" className="btn bg-white font-display" onClick={() => audio && void play(audio)}>
                <span className="inline-flex items-center gap-1"><Icon name="review" size={20} />再听一遍</span>
              </button>
              <button type="button" className="btn bg-white font-display text-ink-soft" onClick={() => submit('')}>
                不会写，跳过
              </button>
              <Button tone="grass" disabled={!typed.trim()} onClick={() => submit(typed)}>
                下一个 →
              </Button>
            </div>
          </div>
          {/* every key is always there (space, apostrophe): the keyboard must not give the word away */}
          <LetterKeyboard onKey={onKey} onBackspace={onBackspace} onEnter={onEnter} allowSpace allowApostrophe />
        </div>
      )}
    </main>
  )
}

function BookTestResult({ test, packs }: { test: StudentBookTest; packs: Record<string, Pack> }) {
  const r = test.result!
  const unitOf = new Map(test.items.map((i) => [i.wordId, i.unitId]))
  return (
    <main className="book-test" aria-label="测试结果">
      <section className="welcome-card relative overflow-hidden">
        <StarBurst show={r.percent >= 90} count={16} />
        <Mascot size={150} mood={r.percent >= 70 ? 'celebrate' : 'happy'} />
        <p className="font-display text-lg">毕业测试 · {test.test.bookName}</p>
        <h1 className="font-display book-test-score" data-testid="test-percent">{r.percent}%</h1>
        <p className="text-lg">写对了 {r.correctCount} 个，共 {r.totalCount} 个词</p>
        <p className="text-lg">{message(r.percent)}</p>
        <Link to="/home" className="btn bg-sun font-display mt-2">回到首页</Link>
      </section>
      <section className="dashboard-section mt-4 w-full max-w-[860px]">
        <h2 className="font-display text-xl mb-3">每个词</h2>
        <ul className="book-test-answers">
          {r.answers.map((a, i) => {
            const w = packs[unitOf.get(a.wordId) ?? '']?.words.find((x) => x.id === a.wordId)
            return (
              <li key={a.wordId} data-correct={a.correct} data-word-id={a.wordId}>
                <span className="w-7 text-right tabular-nums text-ink-soft">{i + 1}</span>
                <span className={`font-display text-xl ${a.correct ? 'text-grass' : 'text-[#c2410c]'}`} aria-label={a.correct ? '写对了' : '写错了'}>
                  {a.correct ? '✓' : '✗'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-word text-2xl font-bold">{w?.text ?? a.wordId}</span>
                  <span className="block text-sm text-ink-soft">
                    {w?.zh}
                    {!a.correct && <> · 你写的：<b className="font-word">{a.answer || '（没写）'}</b></>}
                  </span>
                </span>
                {w && <SpeakerButton url={assetUrl(w.audio)} size={48} />}
              </li>
            )
          })}
        </ul>
      </section>
    </main>
  )
}
