import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { requiredVoiceMs, voiced } from './speech'

let refused = false
export function ReadAlong({ onDone, onBeforeRecord, onRecording, text }: {
  onDone: (voiceMs?: number) => void; onBeforeRecord: () => void; onRecording: (active: boolean) => void; text: string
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
    cancel.current = () => {
      if (stopped) return
      stopped = true
      window.clearInterval(timer)
      stream?.getTracks().forEach(track => track.stop())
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
      setManual(true)
    }
  }
  if (manual) return <div className="flex items-center gap-2">
    <button className="btn bg-sun" onClick={() => onDone()}>我已跟读</button>
    <small>自报 · 未用麦克风</small>
  </div>
  const listening = status === 'listening'
  return <div className="flex items-center gap-2">
    <button className="btn bg-sun" disabled={status === 'asking'} onClick={() => listening ? finish.current() : void start()}>
      <Icon name={listening ? 'stop' : 'mic'} size={16} />{listening ? '读好了' : '跟我读'}
    </button>
    <small role="status">{listening ? '正在听你读…' : hint || '仅本机检测声音'}</small>
  </div>
}
