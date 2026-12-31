import { afterEach, expect, it, vi } from 'vitest'
import { portableAudio } from './recordings'

afterEach(() => { vi.unstubAllGlobals() })
it('passes AAC through unchanged and sends WebM as mono 16 kHz PCM for Safari', async () => {
  const aac = new Blob(['clip'], { type: 'audio/mp4' })
  expect(await portableAudio(aac)).toBe(aac)
  const decode = vi.fn(async () => ({
    sampleRate: 16000, getChannelData: () => new Float32Array([-1, 0, 0.5, 1]),
  }))
  vi.stubGlobal('OfflineAudioContext', class {
    constructor(channels: number, _: number, rate: number) {
      expect([channels, rate]).toEqual([1, 16000])
    }
    decodeAudioData = decode
  })
  const audio = new Blob(['clip'], { type: 'audio/webm;codecs=opus' })
  const wav = await portableAudio(audio)
  expect(wav.type).toBe('audio/wav')
  const bytes = new DataView(await wav.arrayBuffer())
  expect(bytes.getUint32(0)).toBe(0x52494646)
  expect(bytes.getUint32(24, true)).toBe(16000)
  expect(bytes.getUint32(40, true)).toBe(8)
  expect(bytes.getInt16(44, true)).toBe(-32768)
  expect(bytes.getInt16(50, true)).toBe(32767)
})
