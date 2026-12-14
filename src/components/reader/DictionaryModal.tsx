import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { BookmarkPlus, BookOpen, Check, Globe, HardDrive, Search, Sparkles, Volume2 } from 'lucide-react'
import { Button, Spinner } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import {
  lookupWord,
  normalizeDictionaryQuery,
  type DictionaryLookupResult,
} from '@/lib/dictionary'
import { chatCompletion } from '@/lib/aiClient'
import { isAiConfigured } from '@/lib/aiConfig'
import { useAiProfiles } from '@/lib/useAiProfiles'
import { useAuth } from '@/lib/authContext'
import { saveVocabCard } from '@/lib/vocabFsrs'

interface DictionaryModalProps {
  open: boolean
  word: string
  context?: string
  bookId?: string | null
  bookTitle?: string
  page?: number | null
  onClose: () => void
}

export function DictionaryModal({
  open,
  word,
  context = '',
  bookId = null,
  bookTitle = '',
  page = null,
  onClose,
}: DictionaryModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tra từ điển nhanh"
      description="Ưu tiên từ điển StarDict ngoại tuyến trước, tự động bổ sung Wiktionary & Free Dictionary."
      size="md"
    >
      {open && (
        <DictionaryModalBody
          key={word}
          initialWord={word}
          context={context}
          bookId={bookId}
          bookTitle={bookTitle}
          page={page}
        />
      )}
    </Modal>
  )
}

function DictionaryModalBody({
  initialWord,
  context,
  bookId,
  bookTitle,
  page,
}: {
  initialWord: string
  context: string
  bookId: string | null
  bookTitle: string
  page: number | null
}) {
  const { ownerId } = useAuth()
  const { activeConfig } = useAiProfiles()
  const [query, setQuery] = useState(() => normalizeDictionaryQuery(initialWord))
  const [loading, setLoading] = useState(true)
  const [result, setResult] = useState<DictionaryLookupResult | null>(null)
  const [aiExplain, setAiExplain] = useState<string | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [customMeaning, setCustomMeaning] = useState('')
  const [saved, setSaved] = useState(false)

  const runSearch = async (term: string) => {
    const clean = term.trim()
    if (!clean) return
    setLoading(true)
    setSaved(false)
    setAiExplain(null)
    try {
      const res = await lookupWord(clean)
      setResult(res)
      const firstDef = res.entries[0]?.definitions[0] ?? ''
      setCustomMeaning(firstDef)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const clean = normalizeDictionaryQuery(initialWord).trim()
    if (!clean) return
    void lookupWord(clean).then((res) => {
      if (cancelled) return
      setResult(res)
      setCustomMeaning(res.entries[0]?.definitions[0] ?? '')
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [initialWord])

  const speakWord = () => {
    if (result?.audioUrl) {
      const audio = new Audio(result.audioUrl)
      void audio.play().catch(() => undefined)
      return
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
      const utter = new SpeechSynthesisUtterance(query)
      utter.lang = /[àáạảãăằắặẳẵâầấậẩẫèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(query)
        ? 'vi-VN'
        : 'en-US'
      window.speechSynthesis.speak(utter)
    }
  }

  const handleAiExplain = async () => {
    if (!isAiConfigured(activeConfig)) {
      toast.info('Hãy cấu hình AI trong Cài đặt để giải nghĩa theo ngữ cảnh.')
      return
    }
    setAiLoading(true)
    try {
      const res = await chatCompletion(activeConfig, [
        {
          role: 'system',
          content:
            'Bạn là từ điển học thuật song ngữ. Hãy giải nghĩa ngắn gọn, chính xác từ/cụm từ sang Tiếng Việt kèm loại từ, cách dùng và sắc thái trong câu ngữ cảnh.',
        },
        {
          role: 'user',
          content: `Từ/cụm từ: "${query}"\n${context ? `Ngữ cảnh trong sách: "${context.slice(0, 320)}"` : ''}`,
        },
      ])
      const text = res.content.trim()
      setAiExplain(text)
      if (!customMeaning.trim()) setCustomMeaning(text.slice(0, 260))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể giải nghĩa bằng AI.')
    } finally {
      setAiLoading(false)
    }
  }

  const handleSaveCard = async () => {
    const meaning = customMeaning.trim() || aiExplain?.trim() || ''
    if (!meaning) {
      toast.error('Hãy nhập hoặc tạo nghĩa ngắn cho từ trước khi lưu thẻ FSRS.')
      return
    }
    try {
      await saveVocabCard({
        ownerId,
        bookId,
        bookTitle,
        page,
        word: query,
        phonetic: result?.phonetic,
        meaning,
        context,
        tags: bookTitle ? [bookTitle.slice(0, 24)] : [],
      })
      setSaved(true)
      toast.success(`Đã lưu "${query}" vào Sổ từ vựng (FSRS)`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể lưu thẻ từ vựng.')
    }
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void runSearch(query)
        }}
        className="flex gap-2"
      >
        <div className="relative flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nhập từ hoặc cụm từ cần tra…"
            className="h-9 w-full rounded-xl border border-line bg-surface-2 pl-9 pr-3 text-[13px] font-medium text-ink outline-none focus:border-accent/45"
          />
        </div>
        <Button type="submit" size="sm" variant="secondary">
          Tra từ
        </Button>
      </form>

      {context && (
        <p className="line-clamp-2 rounded-xl border border-line bg-surface-2/60 px-3 py-2 font-serif text-[12px] italic text-ink-soft">
          “{context}”
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink">
            {query || '—'}
          </h3>
          {result?.phonetic && (
            <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[11.5px] text-ink-soft">
              {result.phonetic}
            </span>
          )}
          <button
            type="button"
            onClick={speakWord}
            aria-label="Phát âm"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-line text-ink-soft transition hover:bg-surface-2 hover:text-ink"
          >
            <Volume2 size={14} />
          </button>
        </div>

        <Button
          size="sm"
          variant="ghost"
          icon={aiLoading ? <Spinner className="h-3.5 w-3.5" /> : <Sparkles size={13} />}
          onClick={() => void handleAiExplain()}
          disabled={aiLoading || !query.trim()}
        >
          AI giải nghĩa ngữ cảnh
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-8">
          <Spinner className="h-5 w-5" />
        </div>
      ) : result && result.entries.length > 0 ? (
        <div className="max-h-[240px] space-y-2.5 overflow-y-auto pr-1">
          {result.entries.map((entry, idx) => (
            <div
              key={`${entry.source}-${idx}`}
              className="rounded-xl border border-line bg-surface-2/50 p-3 text-[12.5px]"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-accent-text">
                  {entry.source.startsWith('StarDict') ? (
                    <HardDrive size={11} />
                  ) : (
                    <Globe size={11} />
                  )}
                  {entry.source}
                </span>
                {entry.partOfSpeech && (
                  <span className="rounded-full border border-line px-2 py-0.5 text-[10px] italic text-muted">
                    {entry.partOfSpeech}
                  </span>
                )}
              </div>
              <ul className="space-y-1 text-ink">
                {entry.definitions.map((def, i) => (
                  <li key={i} className="whitespace-pre-line leading-relaxed">
                    {entry.definitions.length > 1 ? `• ${def}` : def}
                  </li>
                ))}
              </ul>
              {entry.examples && entry.examples.length > 0 && (
                <p className="mt-1.5 border-l-2 border-accent/30 pl-2 text-[11.5px] italic text-muted">
                  Ví dụ: {entry.examples[0]}
                </p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-line p-4 text-center text-[12px] text-muted">
          <BookOpen size={18} className="mx-auto mb-1.5 opacity-60" />
          Chưa tìm thấy mục từ trong StarDict hoặc từ điển trực tuyến. Bạn có thể dùng “AI giải nghĩa ngữ cảnh” hoặc tự nhập nghĩa bên dưới.
        </div>
      )}

      {aiExplain && (
        <div className="rounded-xl border border-accent/30 bg-accent-soft/40 p-3 text-[12.5px] leading-relaxed text-ink">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-accent-text">
            Giải nghĩa theo ngữ cảnh (AI)
          </p>
          <p className="whitespace-pre-line">{aiExplain}</p>
        </div>
      )}

      <div className="space-y-2 rounded-2xl border border-line bg-surface-2/40 p-3">
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
            Nghĩa lưu vào thẻ nhớ FSRS
          </span>
          <textarea
            value={customMeaning}
            onChange={(e) => {
              setCustomMeaning(e.target.value)
              setSaved(false)
            }}
            rows={2}
            placeholder="Nhập nghĩa ngắn gọn để ôn tập theo thuật toán lặp ngắt quãng FSRS…"
            className="w-full resize-none rounded-xl border border-line bg-surface px-3 py-2 text-[12px] text-ink outline-none focus:border-accent/45"
          />
        </label>
        <div className="flex justify-end">
          <Button
            size="sm"
            variant={saved ? 'secondary' : 'primary'}
            icon={saved ? <Check size={14} /> : <BookmarkPlus size={14} />}
            onClick={() => void handleSaveCard()}
          >
            {saved ? 'Đã lưu thẻ FSRS' : 'Lưu vào Sổ từ vựng (FSRS)'}
          </Button>
        </div>
      </div>
    </div>
  )
}
