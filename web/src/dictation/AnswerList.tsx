import { ReturnLink } from '../student/pupilBack'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { play, stopAudio } from '../lib/audio'
import { scoreDictation } from './grade'
import { readingsFor } from './practice'
import type { Activity } from './assignment'

/** Same numbered answer key for self-check and teacher feedback. A self-check has no score. */
export function AnswerList({ d, fallback }: { d: Activity; fallback?: string }) {
  const [mistakesOnly, setMistakesOnly] = useState(false)
  const [audioError, setAudioError] = useState(false)
  const request = useRef(0)
  useEffect(() => () => { request.current++; stopAudio() }, [])

  const verdicts = d.status === 'published' ? d.verdicts : null
  if (verdicts && verdicts.length !== d.words.length) return <p role="alert">听写结果没有加载完整，请刷新页面再试。</p>
  const score = verdicts && scoreDictation(verdicts.map((v) => v.spelling))
  const graded = score ? score.total - score.pending : 0
  const extras = verdicts ? (['pos','meaning'] as const).flatMap(field => {
    const known = verdicts.filter(v => v.spelling !== 'unclear' && v[field] !== 'unclear')
    return known.length ? [`${field === 'meaning' ? '中文意思' : '词性'}写对了 ${known.filter(v => v[field] === 'correct').length} 个`] : []
  }) : []
  const listen = async (i: number) => {
    setAudioError(false)
    stopAudio()
    const current = ++request.current
    try {
      const [reading] = await readingsFor([d.words[i]])
      if (current === request.current) await play(reading.audio)
    } catch {
      if (current === request.current) setAudioError(true)
    }
  }
  if (d.status === 'published' && d.photos?.length && verdicts) {
    const wrong = d.words.flatMap((w,i) => ['wrong','blank'].includes(verdicts[i].spelling) ? [{w,i}] : [])
    return <section className="dictation-result">
      {d.comment && <p className="whitespace-pre-wrap">{d.comment}</p>}
      {!!wrong.length && <>
        <h2 className="text-lg font-semibold">要再练的词</h2>
        <div className="flex flex-wrap gap-2">{wrong.map(({w,i})=>
          <button className="btn bg-white px-4 font-word" key={i} onClick={()=>void listen(i)}>
            {w.text} <Icon name="speaker" size={20}/>
          </button>
        )}</div>
      </>}
      {audioError && <p role="alert">读音没有加载成功</p>}
    </section>
  }
  return (
    <section className="dictation-result">
      <div className="sticker result-head">
        <Mascot size={96} mood={score?.grade?.letter === 'A+' ? 'celebrate' : 'happy'} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-display font-semibold">{score ? '听写结果' : '对照答案，自己检查'}</h1>
          {score && verdicts ? (
            <>
              {graded > 0 && <p className="result-score font-display" aria-label={`拼写 ${score.correct} / ${graded}`}>拼写 <strong>{score.correct}</strong> / {graded}</p>}
              {!!score.pending && <p>待批改 {score.pending} 词</p>}
              {!!extras.length && <p className="result-sub">{extras.join(' · ')}</p>}
            </>
          ) : <p className="result-sub">按编号核对英文、词性和中文。点播放，再听一遍。自练不会交给老师。</p>}
        </div>
        {score?.grade && (
          <div className="result-grade" data-letter={score.grade.letter || 'none'} aria-label={`等级 ${score.grade.letter} ${score.grade.label}`}>
            {score.grade.letter && <strong>{score.grade.letter}</strong>}
            <span>{score.grade.label}</span>
          </div>
        )}
      </div>
      {d.status === 'published' && d.comment && (
        <div className="sticker result-comment">
          <Icon name="chat" size={22} className="shrink-0 text-[var(--brand)]" />
          <div><h2 className="text-base font-semibold">老师评语</h2><p className="whitespace-pre-wrap">{d.comment}</p></div>
        </div>
      )}
      {score && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {score.correct < graded && (
            <button type="button" className="btn bg-white px-4" aria-pressed={mistakesOnly} onClick={() => setMistakesOnly(!mistakesOnly)}>
              {mistakesOnly ? '查看所有词' : `只看拼错或没写的词（${graded - score.correct}）`}
            </button>
          )}
        </div>
      )}
      {audioError && <p role="alert" className="entry-error">读音没有加载成功，请检查网络后再听。</p>}
      <ol className="result-list" aria-label="听写答案">
        {d.words.map((w, i) => {
          const pending = verdicts?.[i]?.spelling === 'unclear'
          const v = pending ? undefined : verdicts?.[i]
          const right = v?.spelling === 'correct'
          if (mistakesOnly && (right || pending)) return null
          if(pending)return <li key={w.wordId} className="result-row" value={i+1}><span className="result-n">{i+1}</span><span>待批改</span></li>
          return (
            <li key={w.wordId} className="result-row" data-state={v ? (right ? 'right' : 'wrong') : 'practice'} value={i + 1}>
              <span className="result-n">{i + 1}</span>
              {v && <span className="result-mark" aria-label={right ? '拼写对' : v.spelling === 'blank' ? '没写' : '拼写错'}>{right ? '✓' : '✗'}</span>}
              <span className="result-word">
                {v && !right && <span className="text-base text-ink-soft">{v.spelling === 'blank' ? '没写' : '正确拼法'}</span>}
                <strong className="font-word" lang="en">{w.text}</strong>
              </span>
              <span className="result-extra">
                <Answer value={w.pos} label="词性" revisit={!!v && v.pos !== 'unclear' && v.pos !== 'correct'} />
                <Answer value={w.zh} label="中文" revisit={!!v && v.meaning !== 'unclear' && v.meaning !== 'correct'} />
              </span>
              <button type="button" className="result-play" aria-label={`听 ${w.text}`} onClick={() => void listen(i)}><Icon name="play" size={16} /></button>
            </li>
          )
        })}
      </ol>
      <ReturnLink fallback={fallback} className="btn bg-white self-center inline-flex items-center px-6">返回</ReturnLink>
    </section>
  )
}

function Answer({ value, label, revisit }: { value: string; label: string; revisit: boolean }) {
  if (!value) return null
  return <span className={revisit ? 'circled' : ''}>{revisit && <span className="sr-only">再看一遍{label}，</span>}{value}</span>
}
