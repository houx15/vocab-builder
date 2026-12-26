import { useEffect, useRef, useState } from 'react'
import { useMicRecorder } from '../text/recorder'
import { hasSpeech } from './speech'

export function ReadAlong({ onDone, onBeforeRecord, onRecording }: {
  onDone: () => void; onBeforeRecord: () => void; onRecording: (active: boolean) => void
}) {
  const mic = useMicRecorder(60000)
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    onRecording(mic.status === 'recording' || busy)
    return () => onRecording(false)
  }, [mic.status, busy, onRecording])
  if (manual || mic.status === 'denied' || mic.status === 'unsupported') {
    return <div><small>麦克风不可用，请自己读一遍。</small>{' '}
      <button className="btn bg-sun" onClick={onDone}>我已跟读</button></div>
  }
  async function check(url: string) {
    setBusy(true)
    let context: AudioContext | undefined
    try {
      const data = await (await fetch(url)).arrayBuffer()
      if (!mounted.current) return
      context = new AudioContext()
      const clip = await context.decodeAudioData(data)
      if (!mounted.current) return
      if (hasSpeech(clip.getChannelData(0), clip.sampleRate)) onDone()
      else setHint('没听清，再读一遍吧。')
    } catch {
      if (mounted.current) setManual(true)
    } finally {
      void context?.close()
      if (mounted.current) setBusy(false)
    }
  }
  const recording = mic.status === 'recording'
  return <div>
    <button className="btn bg-sun" disabled={busy} onClick={async () => {
      if (recording) return mic.stop()
      onBeforeRecord()
      setHint('')
      setBusy(true)
      await mic.start('reading', check)
      if (mounted.current) setBusy(false)
    }}>{recording ? '读好了' : '跟我读'}</button>{' '}
    <small role="status">{recording ? '正在听你读…' : hint || '轮到你啦'}</small>
  </div>
}
