import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { requiredVoiceMs, voiced } from './speech'

import './readAlong.css'

type Mark = 'voice' | 'manual'
export function ReadingCount({ heard, total, silent, marks }: {
  heard: number; total: number; silent: boolean; marks: (Mark | undefined)[]
}) {
  const voices = marks.filter(m => m === 'voice').length
  const manual = marks.filter(m => m === 'manual').length
  return <>{silent ? '已读' : '已听'} {heard}/{total}{voices > 0 && ` · 跟读 ${voices}`}{manual > 0 && ` · 已标记 ${manual}`}</>
}

let refused = false
export function ReadAlong({ onDone, onBeforeRecord, onRecording, text, mark }: {
  onDone: (voiceMs?: number) => void; onBeforeRecord: () => void; onRecording: (active: boolean) => void; text: string; mark?: Mark
}) {
  const [hint, setHint] = useState('')
  const [manual, setManual] = useState(() => refused || !navigator.mediaDevices?.getUserMedia || !window.AudioContext)
  const [status, setStatus] = useState<'idle'|'asking'|'listening'>('idle')
  const cancel = useRef<() => void>(() => {})
  const finish = useRef<() => void>(() => {})
  useEffect(() => {
    function stop() { cancel.current(); setStatus('idle') }
    document.addEventListener('visibilitychange', stop)
    document.addEventListener('freeze', stop)
    window.addEventListener('pagehide', stop)
    return () => {
      document.removeEventListener('visibilitychange', stop)
      document.removeEventListener('freeze', stop)
      window.removeEventListener('pagehide', stop)
      cancel.current()
    }
  }, [])
  async function start() {
    onBeforeRecord()
    onRecording(true)
    setHint('')
    setStatus('asking')
    let context: AudioContext | undefined
    let stream: MediaStream | undefined
    let timer = 0, ms = 0, stopped = false
    function disconnected() {
      if (stopped) return
      cancel.current()
      setStatus('idle')
      setManual(true)
    }
    cancel.current = () => {
      if (stopped) return
      stopped = true
      window.clearInterval(timer)
      stream?.getTracks().forEach(track => {
        track.removeEventListener('ended', disconnected)
        track.stop()
      })
      void context?.close()
      onRecording(false)
    }
    finish.current = () => {
      cancel.current()
      setStatus('idle')
      if (ms >= requiredVoiceMs(text)) onDone(ms)
      else setHint('没听清，再读一遍吧。')
    }
    try {
      context = new AudioContext()
      const resumed = context.resume().catch(() => undefined)
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (stopped) { stream.getTracks().forEach(track => track.stop()); return }
      const tracks = stream.getTracks()
      for (const track of tracks) track.addEventListener('ended', disconnected)
      if (!tracks.length || tracks.some(track => track.readyState === 'ended')) return disconnected()
      await resumed
      if (stopped) return
      const analyser = context.createAnalyser()
      analyser.fftSize = context.sampleRate >= 40000 ? 2048 : 1024
      context.createMediaStreamSource(stream).connect(analyser)
      const frame = new Float32Array(analyser.fftSize)
      const rate = context.sampleRate
      const since = performance.now()
      let last = since
      setStatus('listening')
      timer = window.setInterval(() => {
        if (tracks.some(track => track.readyState === 'ended')) return disconnected()
        const now = performance.now()
        if (now - since >= 60000) return finish.current()
        analyser.getFloatTimeDomainData(frame)
        if (voiced(frame, rate)) {
          ms += Math.min(25, Math.round(now - last))
          document.dispatchEvent(new Event('study-voice'))
        }
        last = now
      }, 25)
    } catch (error) {
      if (stopped) return
      cancel.current()
      if (error instanceof DOMException && ['NotAllowedError', 'NotFoundError'].includes(error.name)) refused = true
      setStatus('idle')
      setManual(true)
    }
  }
  const listening = status === 'listening'
  const done = mark === 'voice' || (manual && mark === 'manual')
  if (done) return <span className="read-pill read-pill-done" role="status">
    <Icon name="check" size={18} />{mark === 'voice' ? '已跟读' : '已标记'}
  </span>
  return <div className="read-along">
    <button type="button" className="read-pill" disabled={status === 'asking'}
      onClick={() => manual ? onDone() : listening ? finish.current() : void start()}>
      <Icon name={manual ? 'check' : listening ? 'stop' : 'mic'} size={18} />
      {manual ? '我已跟读' : listening ? '读好了' : '跟读'}
    </button>
    {listening && <span className="reading-pulse" role="status" aria-label="正在听"><i /><i /><i /><i /><i /></span>}
    {!manual && !listening && hint && <small role="status">{hint}</small>}
  </div>
}
