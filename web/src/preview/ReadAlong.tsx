import { useEffect, useRef, useState } from 'react'
import { Icon } from '../components/Icon'
import { requiredVoiceMs, voiced } from './speech'

import { uploadRecording, type RecordingMeta } from '../lib/recordings'
import { useSession } from '../lib/session'
import './readAlong.css'

// Only a completed local playback can release an accepted take to the outbox.
const unheard = new WeakMap<Blob, () => void>()

type Mark = 'voice' | 'manual'
export function ReadingCount({ heard, total, silent, marks }: {
  heard: number; total: number; silent: boolean; marks: (Mark | undefined)[]
}) {
  const voices = marks.filter(m => m === 'voice').length
  const manual = marks.filter(m => m === 'manual').length
  return <>{silent ? '已读' : '已听'} {heard}/{total}{voices > 0 && ` · 跟读 ${voices}`}{manual > 0 && ` · 已标记 ${manual}`}</>
}

type Problem = '没有麦克风' | '麦克风未开启' | '录音不可用' | '录音中断'
function unavailable(): Problem | null {
  return !navigator.mediaDevices?.getUserMedia || !window.AudioContext ? '录音不可用' : null
}
export function ReadAlong({ onDone, onBeforeRecord, onRecording, text, mark, takes, id, recording, onNext }: {
  onDone: (voiceMs?: number) => void; onBeforeRecord: () => void; onRecording: (active: boolean) => void; text: string; mark?: Mark
  recording?: Pick<RecordingMeta, 'unitId' | 'textId' | 'sentenceId'>; takes?: Map<string, Blob>; id?: string; onNext?: () => void
}) {
  const owner = useSession(s => s.student?.id)
  const [hint, setHint] = useState('')
  const [problem, setProblem] = useState<Problem | null>(unavailable)
  const [status, setStatus] = useState<'idle'|'asking'|'listening'|'playing'>('idle')
  const cancel = useRef<() => void>(() => {})
  const finish = useRef<() => void>(() => {})
  const sequence = useRef(0)
  const take = id && takes?.get(id)
  useEffect(() => {
    function stop() { sequence.current++; cancel.current(); if (!disposed) setStatus('idle') }
    function changed() { setProblem(p => p === '没有麦克风' ? unavailable() : p) }
    const devices = navigator.mediaDevices
    devices?.addEventListener?.('devicechange', changed)
    let permission: PermissionStatus | undefined, disposed = false
    function permissionChanged() {
      if (permission?.state === 'denied') { stop(); setProblem('麦克风未开启') }
      else setProblem(unavailable())
    }
    void navigator.permissions?.query({ name: 'microphone' }).then(result => {
      if (disposed) return
      permission = result
      result.addEventListener('change', permissionChanged)
      if (result.state === 'denied') permissionChanged()
    }).catch(() => {}) // Some Safari versions cannot query microphone permission.
    document.addEventListener('visibilitychange', stop)
    document.addEventListener('freeze', stop)
    window.addEventListener('pagehide', stop)
    return () => {
      disposed = true
      permission?.removeEventListener('change', permissionChanged)
      devices?.removeEventListener?.('devicechange', changed)
      document.removeEventListener('visibilitychange', stop)
      document.removeEventListener('freeze', stop)
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [owner])
  function pause() {
    sequence.current++
    cancel.current()
    setStatus('idle')
  }
  function listen(blob: Blob, advance = false) {
    pause()
    onBeforeRecord()
    setHint('')
    const url = URL.createObjectURL(blob)
    const player = new Audio(url)
    const key = sequence.current
    cancel.current = () => {
      player.onended = player.onerror = null
      player.pause()
      URL.revokeObjectURL(url)
      cancel.current = () => {}
    }
    function failed() {
      if (key !== sequence.current) return
      pause()
      setHint(previous => previous.startsWith('没听清') ? previous : '回放失败')
    }
    player.onended = () => {
      if (key !== sequence.current) return
      pause()
      unheard.get(blob)?.()
      unheard.delete(blob)
      if (advance) onNext?.()
    }
    player.onerror = failed
    setStatus('playing')
    void player.play().catch(failed)
  }
  async function start() {
    pause()
    const key = sequence.current
    onBeforeRecord()
    onRecording(true)
    setHint('')
    setProblem(null)
    setStatus('asking')
    let started = 0
    let context: AudioContext | undefined
    let stream: MediaStream | undefined
    let recorder: MediaRecorder | undefined
    const chunks: Blob[] = []
    let timer = 0, ms = 0, stopped = false, deadline = 0
    function fail(name: string) {
      if (stopped) return
      console.warn('ReadAlong', name)
      pause()
      setProblem(name === 'NotFoundError' || name === 'DevicesNotFoundError' ? '没有麦克风'
        : name === 'NotAllowedError' || name === 'SecurityError' ? '麦克风未开启'
        : name === 'NotSupportedError' ? '录音不可用' : '录音中断')
    }
    function disconnected() { fail('TrackEnded') }
    cancel.current = () => {
      if (stopped) return
      stopped = true
      window.clearInterval(timer)
      window.clearTimeout(deadline)
      if (recorder?.state === 'recording') recorder.stop()
      recorder?.stream.getTracks().forEach(track => track.stop())
      stream?.getTracks().forEach(track => {
        track.removeEventListener('ended', disconnected)
        track.stop()
      })
      void context?.close()?.catch(() => {})
      onRecording(false)
    }
    finish.current = () => {
      if (stopped) return
      const accepted = ms >= requiredVoiceMs(text)
      if (accepted) onDone(ms)
      else setHint('没听清，再读一遍吧。')
      if (recorder) recorder.onstop = () => {
        if (key !== sequence.current) return
        const blob = new Blob(chunks, { type: chunks[0]?.type || recorder?.mimeType })
        if (!blob.size) { if (accepted) setHint('回放失败'); return }
        if (accepted && recording && owner) {
          const at = Date.now()
          unheard.set(blob, () => void uploadRecording(blob, {
            ...recording, activity:'T3_readalong', durationMs:Math.max(1,at-started),
          },owner,at))
        }
        if (accepted && id) takes?.set(id, blob)
        listen(blob, accepted && !mark && !take)
        if (!accepted) setHint('没听清，再读一遍吧。')
      }
      cancel.current()
      setStatus('idle')
    }
    try {
      if (unavailable()) return fail('NotSupportedError')
      context = new AudioContext()
      const resumed = context.resume().then(() => '', e => e.name || 'AudioContextError')
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 } } })
      if (stopped) { stream.getTracks().forEach(track => track.stop()); return }
      const tracks = stream.getTracks()
      for (const track of tracks) track.addEventListener('ended', disconnected)
      if (!tracks.length || tracks.some(track => track.readyState === 'ended')) return disconnected()
      deadline = window.setTimeout(() => fail('AudioContextTimeout'), 3000)
      const error = await resumed
      window.clearTimeout(deadline)
      if (stopped) return
      if (error || context.state === 'suspended') return fail(error || 'AudioContextSuspended')
      const analyser = context.createAnalyser()
      analyser.fftSize = context.sampleRate >= 40000 ? 2048 : 1024
      context.createMediaStreamSource(stream).connect(analyser)
      if (typeof MediaRecorder !== 'undefined') {
        const mimeType = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus']
          .find(type => MediaRecorder.isTypeSupported?.(type))
        // A headset may ignore the mono constraint. At speech bitrates the
        // AAC encoder can reject stereo even after a positive support check.
        const mono = context.createMediaStreamDestination()
        mono.channelCount = 1
        mono.channelCountMode = 'explicit'
        analyser.connect(mono)
        recorder = new MediaRecorder(mono.stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 })
        recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
        recorder.onerror = e => fail('error' in e && e.error instanceof DOMException ? e.error.name : 'MediaRecorderError')
        started = Date.now()
        recorder.start()
      } else setHint('无法回放')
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
    } catch (error) { fail(error instanceof Error || error instanceof DOMException ? error.name : 'UnknownError') }
  }
  const listening = status === 'listening'
  const playing = status === 'playing'
  return <div className="read-along">
    {owner && recording && !take && status === 'idle' && <small>跟读的录音，老师能听到</small>}
    {problem && <span className="read-problem" role="status"><Icon name="mic" size={16} />{problem}</span>}
    {!problem && status === 'idle' && !mark && !take && !hint && <strong>轮到你啦</strong>}
    {mark && !listening && <span className="read-pill-done" role="status">
      <Icon name="check" size={16} />{mark === 'voice' ? '已跟读' : '已标记'}
    </span>}
    <button type="button" className="read-pill" disabled={status === 'asking'}
      onClick={() => listening ? finish.current() : void start()}>
      <Icon name={listening ? 'stop' : 'mic'} size={18} />
      {listening ? '读好了' : problem ? '重试' : take || mark ? '重录' : '跟读'}
    </button>
    {listening && <span className="reading-pulse" role="status" aria-label="正在录音"><i /><i /><i /><i /><i /></span>}
    {problem && <button type="button" className="read-pill read-secondary" onClick={() => {
      pause()
      if (!mark) onDone()
      onNext?.()
    }}>我已跟读</button>}
    {problem === '麦克风未开启' && <small>浏览器网站设置 → 麦克风 → 允许</small>}
    {take && !listening && status !== 'asking' && <button type="button" className="read-pill read-secondary"
      onClick={() => playing ? pause() : listen(take)}>
      <Icon name={playing ? 'stop' : 'headphones'} size={17} />{playing ? '暂停' : '听自己'}
    </button>}
    {hint && <small role="status">{hint}</small>}
  </div>
}
