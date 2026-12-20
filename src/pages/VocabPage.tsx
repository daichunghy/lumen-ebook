import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import {
  BookOpen,
  Brain,
  CheckCircle2,
  Download,
  ExternalLink,
  Plus,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react'
import { Button, IconButton } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/lib/authContext'
import { db } from '@/lib/db'
import { downloadTextFile } from '@/lib/exportNotes'
import type { VocabCard } from '@/lib/types'
import { cn, formatNumber } from '@/lib/utils'
import {
  exportVocabToAnkiTsv,
  exportVocabToMarkdown,
  nowMs,
  previewVocabIntervals,
  reviewVocabCard,
  saveVocabCard,
  type VocabReviewRating,
} from '@/lib/vocabFsrs'

type VocabTab = 'review' | 'list'

const STATE_LABELS: Record<number, { label: string; cls: string }> = {
  0: { label: 'Mới', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300' },
  1: { label: 'Đang học', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300' },
  2: { label: 'Ôn tập', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' },
  3: { label: 'Học lại', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-300' },
}

export function VocabPage() {
  const { ownerId } = useAuth()
  const [tab, setTab] = useState<VocabTab>('review')
  const [search, setSearch] = useState('')
  const [bookFilter, setBookFilter] = useState('all')
  const [flipped, setFlipped] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [newWord, setNewWord] = useState('')
  const [newPhonetic, setNewPhonetic] = useState('')
  const [newMeaning, setNewMeaning] = useState('')
  const [newContext, setNewContext] = useState('')
  const [nowTick, setNowTick] = useState(nowMs)

  const allCards = useLiveQuery(
    async () => {
      const list = await db.vocabCards.where('ownerId').equals(ownerId).toArray()
      return list.sort((a, b) => a.due - b.due || b.createdAt - a.createdAt)
    },
    [ownerId],
  )

  const cards = useMemo(() => allCards ?? [], [allCards])
  const dueCards = useMemo(() => cards.filter((c) => c.due <= nowTick), [cards, nowTick])
  const activeReviewCard = dueCards[0] ?? null
  const reviewIntervals = useMemo(
    () => (activeReviewCard ? previewVocabIntervals(activeReviewCard, new Date(nowTick)) : null),
    [activeReviewCard, nowTick],
  )

  const bookTitles = useMemo(() => {
    const set = new Set<string>()
    for (const c of cards) {
      if (c.bookTitle) set.add(c.bookTitle)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'))
  }, [cards])

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase()
    return cards.filter((c) => {
      if (bookFilter !== 'all' && c.bookTitle !== bookFilter) return false
      if (!q) return true
      return (
        c.word.toLowerCase().includes(q) ||
        c.meaning.toLowerCase().includes(q) ||
        c.context.toLowerCase().includes(q) ||
        c.bookTitle.toLowerCase().includes(q)
      )
    })
  }, [bookFilter, cards, search])

  const masteredCount = useMemo(
    () => cards.filter((c) => c.state === 2 && c.scheduledDays >= 7).length,
    [cards],
  )

  const speakWord = (text: string) => {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(text)
    utter.lang = /[àáạảãăằắặẳẵâầấậẩẫèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(text)
      ? 'vi-VN'
      : 'en-US'
    window.speechSynthesis.speak(utter)
  }

  const handleRate = async (card: VocabCard, rating: VocabReviewRating) => {
    const updated = await reviewVocabCard(card, rating)
    setFlipped(false)
    setNowTick(updated.updatedAt)
  }

  const handleCreateCard = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newWord.trim() || !newMeaning.trim()) {
      toast.error('Hãy nhập từ vựng và nghĩa.')
      return
    }
    const created = await saveVocabCard({
      ownerId,
      word: newWord.trim(),
      phonetic: newPhonetic.trim() || undefined,
      meaning: newMeaning.trim(),
      context: newContext.trim(),
    })
    setNewWord('')
    setNewPhonetic('')
    setNewMeaning('')
    setNewContext('')
    setAddOpen(false)
    setNowTick(created.updatedAt)
    toast.success('Đã thêm thẻ từ vựng mới vào lịch ôn tập FSRS.')
  }

  const handleExportAnki = () => {
    if (cards.length === 0) {
      toast.info('Chưa có từ vựng nào để xuất.')
      return
    }
    const tsv = exportVocabToAnkiTsv(cards)
    downloadTextFile('lumen-vocab-anki.tsv', tsv, 'text/tab-separated-values;charset=utf-8')
    toast.success(`Đã xuất ${cards.length} thẻ sang định dạng Anki (.tsv)`)
  }

  const handleExportMarkdown = () => {
    if (cards.length === 0) {
      toast.info('Chưa có từ vựng nào để xuất.')
      return
    }
    const md = exportVocabToMarkdown(cards)
    downloadTextFile('lumen-vocab.md', md, 'text/markdown;charset=utf-8')
    toast.success(`Đã xuất ${cards.length} từ sang Markdown (.md)`)
  }

  return (
    <div className="mx-auto max-w-[1120px] space-y-6 px-4 py-6 sm:px-8 sm:py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-[11px] font-semibold text-accent-text">
            <Brain size={13} />
            Thuật toán lặp ngắt quãng FSRS v6
          </div>
          <h1 className="mt-2 font-display text-[26px] font-bold tracking-[-0.03em] text-ink sm:text-[32px]">
            Sổ từ vựng & Thẻ ghi nhớ
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            Lưu từ trực tiếp khi đọc sách, ôn tập đúng thời điểm não sắp quên và xuất sang Anki bất kỳ lúc nào.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" icon={<Download size={14} />} onClick={handleExportAnki}>
            Xuất Anki (.tsv)
          </Button>
          <Button size="sm" variant="secondary" icon={<Download size={14} />} onClick={handleExportMarkdown}>
            Xuất Markdown
          </Button>
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setAddOpen(true)}>
            Thêm từ mới
          </Button>
        </div>
      </div>

      {/* Stats Strip */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <div className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted sm:text-[10.5px] sm:tracking-[0.14em]">
            Cần ôn hôm nay
          </p>
          <p className="mt-1 font-display text-[22px] font-bold tabular-nums text-accent-text sm:text-[24px]">
            {formatNumber(dueCards.length)}
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted sm:text-[10.5px] sm:tracking-[0.14em]">
            Tổng số từ
          </p>
          <p className="mt-1 font-display text-[22px] font-bold tabular-nums text-ink sm:text-[24px]">
            {formatNumber(cards.length)}
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted sm:text-[10.5px] sm:tracking-[0.14em]">
            Đã thành thạo
          </p>
          <p className="mt-1 font-display text-[22px] font-bold tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-[24px]">
            {formatNumber(masteredCount)}
          </p>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex items-center gap-1.5 rounded-full border border-line bg-surface-2/70 p-1 sm:w-fit">
        <button
          type="button"
          onClick={() => setTab('review')}
          className={cn(
            'flex-1 rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition sm:flex-none',
            tab === 'review' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink',
          )}
        >
          Ôn tập hôm nay ({dueCards.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('list')}
          className={cn(
            'flex-1 rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition sm:flex-none',
            tab === 'list' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink',
          )}
        >
          Tất cả từ vựng ({cards.length})
        </button>
      </div>

      {/* Tab 1: FSRS Flashcard Review */}
      {tab === 'review' && (
        <div className="mx-auto max-w-[640px]">
          {activeReviewCard && reviewIntervals ? (
            <div className="rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-8">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span className="truncate font-medium">
                  {activeReviewCard.bookTitle}
                  {activeReviewCard.page ? ` · Tr. ${activeReviewCard.page}` : ''}
                </span>
                <span className="shrink-0 tabular-nums">Còn {dueCards.length} thẻ</span>
              </div>

              <div className="my-6 flex min-h-[210px] flex-col items-center justify-center text-center">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-[32px] font-bold tracking-[-0.025em] text-ink sm:text-[38px]">
                    {activeReviewCard.word}
                  </h2>
                  <IconButton
                    label="Phát âm"
                    size="sm"
                    onClick={() => speakWord(activeReviewCard.word)}
                  >
                    <Volume2 size={16} />
                  </IconButton>
                </div>

                {activeReviewCard.phonetic && (
                  <p className="mt-1 text-[14px] text-muted">{activeReviewCard.phonetic}</p>
                )}

                {flipped ? (
                  <div className="mt-6 w-full space-y-3 border-t border-line pt-5 animate-rise">
                    <p className="text-[17px] font-semibold leading-relaxed text-accent-text">
                      {activeReviewCard.meaning}
                    </p>
                    {activeReviewCard.context && (
                      <p className="rounded-2xl bg-surface-2/80 px-4 py-3 font-serif text-[13px] italic leading-relaxed text-ink-soft">
                        “{activeReviewCard.context}”
                      </p>
                    )}
                    {activeReviewCard.bookId && (
                      <Link
                        to={`/read/${activeReviewCard.bookId}`}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted hover:text-accent-text"
                      >
                        <ExternalLink size={12} /> Mở lại sách nguồn
                      </Link>
                    )}
                  </div>
                ) : (
                  <p className="mt-6 text-[12.5px] text-muted">
                    Nhớ lại nghĩa của từ rồi nhấn “Lật xem đáp án”.
                  </p>
                )}
              </div>

              {!flipped ? (
                <Button
                  className="w-full justify-center"
                  icon={<RotateCw size={15} />}
                  onClick={() => setFlipped(true)}
                >
                  Lật xem đáp án
                </Button>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      { id: 'again', label: 'Quên', cls: 'border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300' },
                      { id: 'hard', label: 'Khó', cls: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300' },
                      { id: 'good', label: 'Tốt', cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
                      { id: 'easy', label: 'Rất dễ', cls: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300' },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => void handleRate(activeReviewCard, btn.id)}
                      className={cn(
                        'flex flex-col items-center rounded-2xl border px-3 py-2.5 transition hover:scale-[1.02]',
                        btn.cls,
                      )}
                    >
                      <span className="text-[13px] font-bold">{btn.label}</span>
                      <span className="mt-0.5 text-[10.5px] opacity-80">{reviewIntervals[btn.id]}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-line bg-surface/60 p-10 text-center">
              <CheckCircle2 size={36} className="mx-auto text-emerald-500" />
              <h2 className="mt-3 font-display text-[19px] font-semibold text-ink">
                {cards.length === 0 ? 'Sổ từ vựng đang trống' : 'Hoàn thành phiên ôn tập hôm nay!'}
              </h2>
              <p className="mt-1.5 text-[13px] text-muted">
                {cards.length === 0
                  ? 'Khi đọc sách, bôi đen từ bất kỳ và chọn “Tra từ” → “Lưu thẻ FSRS” để bắt đầu.'
                  : 'Không còn thẻ nào đến hạn ôn tập lúc này. Thuật toán FSRS sẽ nhắc bạn đúng lúc trước khi quên.'}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Plus size={14} />}
                  className="whitespace-nowrap"
                  onClick={() => setAddOpen(true)}
                >
                  Thêm từ thủ công
                </Button>
                <Link to="/">
                  <Button size="sm" icon={<BookOpen size={14} />} className="whitespace-nowrap">
                    Về Thư viện
                  </Button>
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: All Vocab Cards */}
      {tab === 'list' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm theo từ, nghĩa, câu ví dụ hoặc tên sách…"
                className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[12.5px] text-ink outline-none focus:border-accent/45"
              />
            </div>
            {bookTitles.length > 0 && (
              <select
                value={bookFilter}
                onChange={(e) => setBookFilter(e.target.value)}
                className="h-9 rounded-xl border border-line bg-surface px-3 text-[12px] text-ink outline-none"
              >
                <option value="all">Tất cả sách ({bookTitles.length})</option>
                {bookTitles.map((title) => (
                  <option key={title} value={title}>
                    {title}
                  </option>
                ))}
              </select>
            )}
          </div>

          {filteredCards.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line p-8 text-center text-[13px] text-muted">
              <Sparkles size={20} className="mx-auto mb-2 opacity-60" />
              Không tìm thấy từ vựng phù hợp.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredCards.map((card) => {
                const st = STATE_LABELS[card.state] ?? STATE_LABELS[0]
                return (
                  <div
                    key={card.id}
                    className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="truncate font-display text-[16px] font-bold text-ink">
                              {card.word}
                            </h3>
                            <button
                              type="button"
                              onClick={() => speakWord(card.word)}
                              aria-label="Phát âm"
                              className="text-muted hover:text-ink"
                            >
                              <Volume2 size={13} />
                            </button>
                          </div>
                          {card.phonetic && (
                            <p className="text-[11px] text-muted">{card.phonetic}</p>
                          )}
                        </div>
                        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold', st.cls)}>
                          {st.label}
                        </span>
                      </div>

                      <p className="mt-2 text-[13px] font-medium leading-relaxed text-ink">
                        {card.meaning}
                      </p>
                      {card.context && (
                        <p className="mt-2 line-clamp-2 border-l-2 border-accent/30 pl-2 font-serif text-[11.5px] italic text-muted">
                          “{card.context}”
                        </p>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-line/70 pt-2.5 text-[10.5px] text-muted">
                      <span className="truncate">
                        {card.bookTitle}
                        {card.page ? ` · Tr. ${card.page}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => void db.vocabCards.delete(card.id)}
                        aria-label="Xoá từ vựng"
                        className="ml-2 shrink-0 rounded-lg p-1 text-muted transition hover:bg-rose-500/10 hover:text-rose-500"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Add Card Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Thêm từ vựng mới"
        description="Thẻ sẽ được lên lịch ôn tập tự động bằng FSRS."
        size="sm"
      >
        <form onSubmit={(e) => void handleCreateCard(e)} className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-muted">Từ / Thuật ngữ *</span>
            <input
              type="text"
              required
              value={newWord}
              onChange={(e) => setNewWord(e.target.value)}
              placeholder="Ví dụ: serendipity"
              className="h-9 w-full rounded-xl border border-line bg-surface-2 px-3 text-[13px] text-ink outline-none focus:border-accent/45"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-muted">Phiên âm (tuỳ chọn)</span>
            <input
              type="text"
              value={newPhonetic}
              onChange={(e) => setNewPhonetic(e.target.value)}
              placeholder="/ˌser.ənˈdɪp.ə.ti/"
              className="h-9 w-full rounded-xl border border-line bg-surface-2 px-3 text-[12.5px] text-ink outline-none focus:border-accent/45"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-muted">Nghĩa / Giải thích *</span>
            <textarea
              required
              rows={2}
              value={newMeaning}
              onChange={(e) => setNewMeaning(e.target.value)}
              placeholder="Sự tình cờ may mắn tìm thấy điều tốt đẹp"
              className="w-full resize-none rounded-xl border border-line bg-surface-2 px-3 py-2 text-[12.5px] text-ink outline-none focus:border-accent/45"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-muted">Câu ngữ cảnh (tuỳ chọn)</span>
            <textarea
              rows={2}
              value={newContext}
              onChange={(e) => setNewContext(e.target.value)}
              placeholder="Trích dẫn câu bạn bắt gặp từ này…"
              className="w-full resize-none rounded-xl border border-line bg-surface-2 px-3 py-2 text-[12px] text-ink outline-none focus:border-accent/45"
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
              Huỷ
            </Button>
            <Button type="submit" size="sm">
              Lưu thẻ nhớ
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
