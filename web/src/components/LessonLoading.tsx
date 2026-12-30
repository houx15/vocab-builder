import { useEffect, useState } from 'react'
import { usePupilBack } from '../student/pupilBack'
import { Mascot } from './Mascot'

interface Props {
  name: string
  progress?: number
  error?: string | null
  retry?: () => void
  back?: () => void
}

/** Unknown totals stay indeterminate. Time out only when progress stops. */
export function LessonLoading({ name, progress, error, retry, back }: Props) {
  const parent = usePupilBack()
  const [visible, setVisible] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [stalled, setStalled] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => setStalled(true), 15000)
    return () => clearTimeout(timer)
  }, [progress, attempt])
  const failure = error || (stalled && '加载超时')
  const percent = progress === undefined ? undefined : Math.min(99, Math.floor(progress * 100))
  return <div className="paper fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 p-6 text-center">
    {(visible || failure) && <>
      <Mascot size={128} mood={failure ? 'encourage' : 'think'} />
      {failure ? <>
        <p role="alert" className="font-display text-xl">{failure}</p>
        <div className="flex gap-3">
          <button type="button" className="btn bg-white px-6" onClick={back ?? parent.back}>返回</button>
          <button type="button" className="btn bg-sun px-6" onClick={() => {
            setStalled(false)
            setAttempt(n => n + 1)
            if (retry) retry()
            else location.reload()
          }}>再试一次</button>
        </div>
      </> : <>
        <div className="lesson-track w-[min(80vw,320px)]" role="progressbar" aria-label={name} aria-valuenow={percent}>
          <div className="h-full bg-grass transition-[width]" style={{ width: percent === undefined ? '32%' : percent + '%' }} />
        </div>
        <p className="font-display text-xl text-ink-soft" role="status">正在准备{name}{percent === undefined ? '' : ` ${percent}%`}</p>
      </>}
    </>}
  </div>
}
