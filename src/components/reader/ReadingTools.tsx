import { useEffect, useMemo, useState } from 'react'
import { Pause, Play, RotateCcw, SkipBack, SkipForward, X, Zap } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { buildBionicSegments, extractReadableWords, splitOrp } from '@/lib/readingEnhancers'
import { clamp, cn } from '@/lib/utils'

/**
 * Translucent dyslexia/focus reading ruler band that follows pointer height or drag handle.
 */
export function ReadingRulerOverlay({ enabled }: { enabled: boolean }) {
  const [yPercent, setYPercent] = useState(46)

  useEffect(() => {
    if (!enabled) return
    const onMove = (e: MouseEvent) => {
      const pct = clamp((e.clientY / Math.max(1, window.innerHeight)) * 100, 12, 86)
      setYPercent(pct)
    }
    window.addEventListener('mousemove', onMove, { passive: true })
    return () => window.removeEventListener('mousemove', onMove)
  }, [enabled])

  if (!enabled) return null

  return (
    <div className="pointer-events-none fixed inset-0 z-25 select-none" aria-hidden="true">
      <div
        className="absolute inset-x-0 top-0 bg-black/22 transition-[height] duration-75"
        style={{ height: `calc(${yPercent}% - 34px)` }}
      />
      <div
        className="absolute inset-x-0 h-[68px] border-y border-accent/45 bg-transparent shadow-[0_0_24px_rgba(0,0,0,0.08)]"
        style={{ top: `calc(${yPercent}% - 34px)` }}
      />
      <div
        className="absolute inset-x-0 bottom-0 bg-black/22 transition-[top] duration-75"
        style={{ top: `calc(${yPercent}% + 34px)` }}
      />
      {/* Touch drag handle on right edge */}
      <div
        role="slider"
        aria-label="Kéo thước kẻ dòng đọc"
        aria-valuemin={12}
        aria-valuemax={86}
        aria-valuenow={Math.round(yPercent)}
        tabIndex={-1}
        onTouchMove={(e) => {
          if (e.touches[0]) {
            setYPercent(clamp((e.touches[0].clientY / Math.max(1, window.innerHeight)) * 100, 12, 86))
          }
        }}
        className="pointer-events-auto absolute right-2 flex h-9 w-5 -translate-y-1/2 cursor-ns-resize items-center justify-center rounded-full border border-accent/40 bg-surface/85 shadow-md backdrop-blur md:hidden"
        style={{ top: `${yPercent}%` }}
      >
        <span className="h-3.5 w-0.5 rounded-full bg-accent" />
      </div>
    </div>
  )
}

/**
 * Renders plain text with Bionic fixation bolding (used by ReflowView).
 */
export function BionicText({ text }: { text: string }) {
  const segments = useMemo(() => buildBionicSegments(text), [text])
  return (
    <>
      {segments.map((seg, i) => (
        <span key={i}>
          {seg.bold && <strong className="font-bold">{seg.bold}</strong>}
          {seg.rest}
        </span>
      ))}
    </>
  )
}

interface RsvpModalProps {
  open: boolean
  title: string
  text: string
  onClose: () => void
}

/**
 * Spritz-style Optimal Recognition Point (ORP) speed reader modal (150–800 WPM).
 */
export function RsvpSpeedReaderModal({ open, title, text, onClose }: RsvpModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Đọc nhanh RSVP"
      description={title}
      size="md"
    >
      {open && <RsvpBody key={text.slice(0, 64)} text={text} />}
    </Modal>
  )
}

function RsvpBody({ text }: { text: string }) {
  const words = useMemo(() => extractReadableWords(text), [text])
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [wpm, setWpm] = useState(320)

  useEffect(() => {
    if (!playing || words.length === 0) return
    const currentWord = words[index] ?? ''
    const baseMs = Math.round(60_000 / wpm)
    const punctuationPause = /[.!?…]$/.test(currentWord) ? 2.1 : /[,;:]$/.test(currentWord) ? 1.45 : 1
    const delay = Math.round(baseMs * punctuationPause)

    const timer = window.setTimeout(() => {
      if (index + 1 >= words.length) {
        setPlaying(false)
      } else {
        setIndex((i) => i + 1)
      }
    }, delay)
    return () => window.clearTimeout(timer)
  }, [index, playing, words, wpm])

  if (words.length === 0) {
    return (
      <p className="py-8 text-center text-[13px] text-muted">
        Trang này chưa đủ văn bản để phát RSVP.
      </p>
    )
  }

  const word = words[clamp(index, 0, words.length - 1)] ?? ''
  const orp = splitOrp(word)
  const pct = Math.round(((index + 1) / words.length) * 100)

  return (
    <div className="space-y-5">
      <div className="relative flex h-36 flex-col items-center justify-center rounded-2xl border border-line bg-surface-2/80 px-4">
        <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
          <span className="h-2.5 w-0.5 rounded-full bg-rose-500/70" />
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <span className="h-2.5 w-0.5 rounded-full bg-rose-500/70" />
        </div>

        <div className="flex w-full items-baseline justify-center font-display text-[32px] font-semibold tracking-tight sm:text-[40px]">
          <span className="flex-1 text-right text-ink">{orp.before}</span>
          <span className="text-rose-500">{orp.pivot}</span>
          <span className="flex-1 text-left text-ink">{orp.after}</span>
        </div>
      </div>

      <div className="space-y-1.5">
        <input
          type="range"
          min={0}
          max={Math.max(0, words.length - 1)}
          value={index}
          onChange={(e) => {
            setPlaying(false)
            setIndex(Number(e.target.value))
          }}
          className="w-full accent-[var(--accent)]"
          aria-label="Vị trí từ RSVP"
        />
        <div className="flex justify-between text-[11px] tabular-nums text-muted">
          <span>
            Từ {index + 1} / {words.length}
          </span>
          <span>{pct}%</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <IconButton
            label="Lùi 10 từ"
            size="sm"
            onClick={() => setIndex((i) => Math.max(0, i - 10))}
          >
            <SkipBack size={15} />
          </IconButton>
          <Button
            size="sm"
            icon={playing ? <Pause size={14} /> : <Play size={14} />}
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? 'Tạm dừng' : 'Phát'}
          </Button>
          <IconButton
            label="Tiến 10 từ"
            size="sm"
            onClick={() => setIndex((i) => Math.min(words.length - 1, i + 10))}
          >
            <SkipForward size={15} />
          </IconButton>
          <IconButton
            label="Về đầu đoạn"
            size="sm"
            onClick={() => {
              setPlaying(false)
              setIndex(0)
            }}
          >
            <RotateCcw size={14} />
          </IconButton>
        </div>

        <label className="flex items-center gap-2 text-[12px] font-medium text-ink">
          <Zap size={13} className="text-accent-text" />
          <input
            type="range"
            min={150}
            max={800}
            step={25}
            value={wpm}
            onChange={(e) => setWpm(Number(e.target.value))}
            className="w-28 accent-[var(--accent)]"
          />
          <span className="w-16 text-right tabular-nums text-muted">{wpm} từ/ph</span>
        </label>
      </div>
    </div>
  )
}

export function AutoScrollFloatingBar({
  speed,
  playing,
  mobileDockVisible,
  onTogglePlaying,
  onCycleSpeed,
  onClose,
}: {
  speed: number
  playing: boolean
  mobileDockVisible: boolean
  onTogglePlaying: () => void
  onCycleSpeed: () => void
  onClose: () => void
}) {
  if (speed <= 0) return null
  return (
    <div
      className={cn(
        'reader-surface fixed right-4 z-30 flex items-center gap-1.5 rounded-full border border-[var(--reader-line)] px-2.5 py-1.5 text-[11px] shadow-lg backdrop-blur-xl transition-[bottom] duration-300 md:bottom-14',
        mobileDockVisible
          ? 'bottom-[calc(120px+env(safe-area-inset-bottom))]'
          : 'bottom-[calc(18px+env(safe-area-inset-bottom))]',
      )}
    >
      <button
        type="button"
        onClick={onTogglePlaying}
        aria-label={playing ? 'Tạm dừng cuộn' : 'Tiếp tục cuộn'}
        className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-white"
      >
        {playing ? <Pause size={12} /> : <Play size={12} className="ml-0.5" />}
      </button>
      <button
        type="button"
        onClick={onCycleSpeed}
        title="Đổi tốc độ cuộn"
        className="px-1.5 font-semibold tabular-nums"
      >
        {speed}×
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="Tắt tự động cuộn"
        className="flex h-6 w-6 items-center justify-center rounded-full reader-muted hover:text-current"
      >
        <X size={12} />
      </button>
    </div>
  )
}
