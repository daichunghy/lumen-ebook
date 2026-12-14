import { createEmptyCard, fsrs, Rating, type Card, type Grade, type State } from 'ts-fsrs'
import { db, LOCAL_OWNER } from '@/lib/db'
import type { VocabCard } from '@/lib/types'
import { uid } from '@/lib/utils'

export const nowMs = () => Date.now()

const scheduler = fsrs({ enable_fuzz: true })

export type VocabReviewRating = 'again' | 'hard' | 'good' | 'easy'

function mapRating(rating: VocabReviewRating): Grade {
  switch (rating) {
    case 'again':
      return Rating.Again
    case 'hard':
      return Rating.Hard
    case 'good':
      return Rating.Good
    case 'easy':
      return Rating.Easy
  }
}

export function vocabCardToFsrsCard(card: VocabCard): Card {
  return {
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsedDays,
    scheduled_days: card.scheduledDays,
    learning_steps: 0,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as State,
    last_review: card.lastReview ? new Date(card.lastReview) : undefined,
  }
}

export function formatIntervalLabel(targetDue: Date, now: Date): string {
  const diffMs = Math.max(0, targetDue.getTime() - now.getTime())
  const mins = Math.round(diffMs / 60_000)
  if (mins < 2) return '1 phút'
  if (mins < 60) return `${mins} phút`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} giờ`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} ngày`
  const months = Math.round(days / 30)
  if (months < 12) return `${months} tháng`
  const years = Math.round((days / 365) * 10) / 10
  return `${years} năm`
}

export function previewVocabIntervals(card: VocabCard, now = new Date()): Record<VocabReviewRating, string> {
  const preview = scheduler.repeat(vocabCardToFsrsCard(card), now)
  return {
    again: formatIntervalLabel(preview[Rating.Again].card.due, now),
    hard: formatIntervalLabel(preview[Rating.Hard].card.due, now),
    good: formatIntervalLabel(preview[Rating.Good].card.due, now),
    easy: formatIntervalLabel(preview[Rating.Easy].card.due, now),
  }
}

export interface SaveVocabInput {
  ownerId?: string
  bookId?: string | null
  bookTitle?: string
  page?: number | null
  word: string
  phonetic?: string
  meaning: string
  context?: string
  tags?: string[]
}

export async function saveVocabCard(input: SaveVocabInput): Promise<VocabCard> {
  const ownerId = input.ownerId || LOCAL_OWNER
  const cleanWord = input.word.trim()
  if (!cleanWord) throw new Error('Từ vựng không được để trống.')

  const nowDate = new Date()
  const now = nowDate.getTime()
  const existing = await db.vocabCards
    .where('ownerId')
    .equals(ownerId)
    .filter((c) => c.word.toLowerCase() === cleanWord.toLowerCase())
    .first()

  if (existing) {
    const mergedTags = Array.from(new Set([...existing.tags, ...(input.tags ?? [])])).slice(0, 12)
    const updated: VocabCard = {
      ...existing,
      meaning: input.meaning.trim() || existing.meaning,
      phonetic: input.phonetic?.trim() || existing.phonetic,
      context: input.context?.trim() || existing.context,
      bookId: input.bookId ?? existing.bookId,
      bookTitle: input.bookTitle?.trim() || existing.bookTitle,
      page: input.page ?? existing.page,
      tags: mergedTags,
      updatedAt: now,
    }
    await db.vocabCards.put(updated)
    return updated
  }

  const empty = createEmptyCard(nowDate)
  const record: VocabCard = {
    id: uid(),
    ownerId,
    bookId: input.bookId ?? null,
    bookTitle: input.bookTitle?.trim() || 'Thêm thủ công',
    page: input.page ?? null,
    word: cleanWord,
    phonetic: input.phonetic?.trim() || undefined,
    meaning: input.meaning.trim() || '(Chưa nhập nghĩa)',
    context: input.context?.trim() || '',
    tags: input.tags ?? [],
    state: empty.state,
    due: empty.due.getTime(),
    stability: empty.stability,
    difficulty: empty.difficulty,
    elapsedDays: empty.elapsed_days,
    scheduledDays: empty.scheduled_days,
    reps: empty.reps,
    lapses: empty.lapses,
    lastReview: null,
    createdAt: now,
    updatedAt: now,
  }
  await db.vocabCards.put(record)
  return record
}

export async function reviewVocabCard(
  card: VocabCard,
  rating: VocabReviewRating,
  now = new Date(),
): Promise<VocabCard> {
  const result = scheduler.repeat(vocabCardToFsrsCard(card), now)[mapRating(rating)]
  const next = result.card
  const updated: VocabCard = {
    ...card,
    state: next.state,
    due: next.due.getTime(),
    stability: next.stability,
    difficulty: next.difficulty,
    elapsedDays: next.elapsed_days,
    scheduledDays: next.scheduled_days,
    reps: next.reps,
    lapses: next.lapses,
    lastReview: next.last_review ? next.last_review.getTime() : now.getTime(),
    updatedAt: now.getTime(),
  }
  await db.vocabCards.put(updated)
  return updated
}

export async function getDueVocabCards(ownerId = LOCAL_OWNER, now = Date.now()): Promise<VocabCard[]> {
  const cards = await db.vocabCards.where('ownerId').equals(ownerId).toArray()
  return cards
    .filter((c) => c.due <= now)
    .sort((a, b) => a.due - b.due || a.createdAt - b.createdAt)
}

export async function getVocabStats(ownerId = LOCAL_OWNER, now = Date.now()) {
  const cards = await db.vocabCards.where('ownerId').equals(ownerId).toArray()
  return {
    total: cards.length,
    due: cards.filter((c) => c.due <= now).length,
    newCount: cards.filter((c) => c.state === 0).length,
    learningCount: cards.filter((c) => c.state === 1 || c.state === 3).length,
    masteredCount: cards.filter((c) => c.state === 2 && c.scheduledDays >= 7).length,
  }
}

function escapeTsvField(value: string): string {
  return value.replace(/\t/g, ' ').replace(/\r?\n/g, '<br>')
}

export function exportVocabToAnkiTsv(cards: VocabCard[]): string {
  const header = '#separator:tab\n#html:true\n#tags column:3\n'
  const rows = cards.map((card) => {
    const front = card.phonetic
      ? `${escapeTsvField(card.word)} <small>[${escapeTsvField(card.phonetic)}]</small>`
      : escapeTsvField(card.word)
    const backParts = [`<b>${escapeTsvField(card.meaning)}</b>`]
    if (card.context) {
      backParts.push(`<i>“${escapeTsvField(card.context)}”</i>`)
    }
    if (card.bookTitle) {
      const ref = card.page ? `${card.bookTitle} · Tr. ${card.page}` : card.bookTitle
      backParts.push(`<small>Nguồn: ${escapeTsvField(ref)}</small>`)
    }
    const tags = ['lumen', ...card.tags]
      .map((t) => t.trim().replace(/\s+/g, '_'))
      .filter(Boolean)
      .join(' ')
    return `${front}\t${backParts.join('<br><br>')}\t${tags}`
  })
  return header + rows.join('\n')
}

export function exportVocabToMarkdown(cards: VocabCard[]): string {
  const lines = [
    '# Sổ từ vựng Lumen (FSRS)',
    '',
    `> Xuất lúc ${new Date().toLocaleString('vi-VN')} · Tổng ${cards.length} từ`,
    '',
    '| Từ vựng | Phiên âm | Nghĩa | Ngữ cảnh | Nguồn |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const card of cards) {
    const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
    const source = card.page ? `${card.bookTitle} (tr. ${card.page})` : card.bookTitle
    lines.push(
      `| **${esc(card.word)}** | ${esc(card.phonetic || '—')} | ${esc(card.meaning)} | ${esc(card.context || '—')} | ${esc(source)} |`,
    )
  }
  return lines.join('\n')
}
