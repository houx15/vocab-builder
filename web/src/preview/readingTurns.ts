import type { PreviewBox, PreviewSentence, PreviewUnit } from './content'

// A bubble has one recording and one invitation to read. The original IDs remain
// the persistence format, including for children who finished only part of it.
export type ReadingTurn = Pick<PreviewSentence, 'id' | 'text' | 'zh' | 'audio' | 'boxes' |
  'pdfPage' | 'speaker' | 'sourceNoteZh' | 'semanticChunks'> & {
    partIds: string[]
    wordIds: string[]
  }

export function readingTurns(lines: PreviewSentence[]): ReadingTurn[] {
  const result: ReadingTurn[] = []
  for (let i = 0; i < lines.length;) {
    const first = lines[i]
    const group = first.turn
    const parts = lines.slice(i, i + (group?.count ?? 1))
    if (group && (parts.length !== group.count || parts.some(s =>
      s.pdfPage !== first.pdfPage || s.speaker !== first.speaker) ||
      parts.map(s => s.text).join(' ') !== group.text)) {
      throw new Error('Invalid reading group ' + first.id)
    }
    result.push({
      id: first.id, pdfPage: first.pdfPage, speaker: first.speaker,
      audio: group?.audio ?? first.audio, boxes: group?.boxes ?? first.boxes,
      text: group?.text ?? first.text, zh: parts.map(s => s.zh).join(''),
      partIds: parts.map(s => s.id),
      wordIds: [...new Set(parts.flatMap(s => s.targets.map(t => t.wordId)))],
      semanticChunks: parts.flatMap(s => s.semanticChunks),
      sourceNoteZh: [...new Set(parts.map(s => s.sourceNoteZh).filter(Boolean))].join(' '),
    })
    i += parts.length
  }
  return result
}

export function turnWords(unit: PreviewUnit, turn: ReadingTurn) {
  const words = new Map(unit.words.map(w => [w.id, w]))
  return turn.wordIds.flatMap(id => {
    const word = words.get(id)
    return word && word.text.toLowerCase() !== turn.text.trim().toLowerCase() ? [word] : []
  })
}

export function turnDone(turn: ReadingTurn, done: Set<string>) {
  return turn.partIds.every(id => done.has(id))
}

// A glossary can offer a whole phrase and each word on the same printed line.
// Give overlapping labels disjoint tap regions, retaining their visual order.
export function labelRegions(boxes: PreviewBox[]): PreviewBox[] {
  const regions = boxes.map(b => [...b] as PreviewBox)
  const centre = ([x, , width]: PreviewBox) => x + width / 2
  const sorted = boxes.map((_, i) => i).sort((a, b) => centre(boxes[a]) - centre(boxes[b]))
  for (let n = 0; n < sorted.length; n++) {
    const i = sorted[n]
    const [x, y, w, h] = boxes[i]
    for (const j of sorted.slice(n + 1)) {
      const [u, v, a, b] = boxes[j]
      if (Math.min(y+h, v+b) - Math.max(y, v) < Math.min(h,b) / 2 || x+w <= u || u+a <= x) continue
      const boundary = (centre(boxes[i]) + centre(boxes[j])) / 2
      const left = regions[i], right = regions[j]
      const end = right[0] + right[2]
      if (boundary <= left[0] || boundary >= end) continue
      left[2] = Math.min(left[2], boundary - left[0])
      right[0] = Math.max(right[0], boundary)
      right[2] = end - right[0]
    }
  }
  return regions
}
