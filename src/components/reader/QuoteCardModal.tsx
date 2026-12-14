import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Copy, Download, Palette } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { slugifyFilename } from '@/lib/exportNotes'
import { cn } from '@/lib/utils'

type QuoteCardThemeId = 'ivory' | 'midnight' | 'sunset' | 'minimal'

const QUOTE_THEMES: Record<
  QuoteCardThemeId,
  {
    label: string
    bgTop: string
    bgBottom: string
    cardBg: string
    ink: string
    muted: string
    accent: string
    border: string
  }
> = {
  ivory: {
    label: 'Giấy Ngà',
    bgTop: '#f5efe2',
    bgBottom: '#eadfcb',
    cardBg: '#fdfaf3',
    ink: '#221f1a',
    muted: '#786e5e',
    accent: '#9a5b25',
    border: 'rgba(120,110,94,0.22)',
  },
  midnight: {
    label: 'Đêm Mực',
    bgTop: '#0d1017',
    bgBottom: '#161b26',
    cardBg: '#121621',
    ink: '#f1f3f8',
    muted: '#9ca3b5',
    accent: '#eab308',
    border: 'rgba(255,255,255,0.12)',
  },
  sunset: {
    label: 'Hoàng Hôn',
    bgTop: '#2e1a29',
    bgBottom: '#5c2d38',
    cardBg: 'rgba(24, 15, 23, 0.78)',
    ink: '#fff7f4',
    muted: '#e0b7b0',
    accent: '#fb923c',
    border: 'rgba(255,255,255,0.16)',
  },
  minimal: {
    label: 'Tối Giản',
    bgTop: '#f3f4f6',
    bgBottom: '#e5e7eb',
    cardBg: '#ffffff',
    ink: '#111827',
    muted: '#6b7280',
    accent: '#2563eb',
    border: 'rgba(17,24,39,0.1)',
  },
}

interface QuoteCardModalProps {
  open: boolean
  quote: string
  note?: string
  bookTitle: string
  author: string
  locationLabel?: string
  onClose: () => void
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split(/\r?\n/)
  const lines: string[] = []
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      lines.push('')
      continue
    }
    let current = words[0]
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate
      } else {
        lines.push(current)
        current = words[i]
      }
    }
    lines.push(current)
  }
  return lines
}

export function QuoteCardModal({
  open,
  quote,
  note = '',
  bookTitle,
  author,
  locationLabel = '',
  onClose,
}: QuoteCardModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [themeId, setThemeId] = useState<QuoteCardThemeId>('ivory')

  useEffect(() => {
    if (!open) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const theme = QUOTE_THEMES[themeId]
    const W = 1080
    const padX = 96
    const innerPad = 68
    const textMaxW = W - (padX + innerPad) * 2

    ctx.font = '500 40px "Noto Serif", Georgia, serif'
    const cleanQuote = quote.trim().slice(0, 720)
    const quoteLines = wrapCanvasText(ctx, cleanQuote, textMaxW).slice(0, 14)

    ctx.font = '400 28px "Be Vietnam Pro", system-ui, sans-serif'
    const noteLines = note.trim() ? wrapCanvasText(ctx, note.trim().slice(0, 260), textMaxW).slice(0, 4) : []

    const lineH = 62
    const noteLineH = 42
    const contentH =
      180 +
      quoteLines.length * lineH +
      (noteLines.length > 0 ? 52 + noteLines.length * noteLineH : 0) +
      190
    const H = Math.max(920, contentH + 140)
    canvas.width = W
    canvas.height = H

    const bgGrad = ctx.createLinearGradient(0, 0, W, H)
    bgGrad.addColorStop(0, theme.bgTop)
    bgGrad.addColorStop(1, theme.bgBottom)
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, W, H)

    // Editorial card container
    const cardX = padX
    const cardY = 84
    const cardW = W - padX * 2
    const cardH = H - 168
    const radius = 36
    ctx.beginPath()
    ctx.roundRect(cardX, cardY, cardW, cardH, radius)
    ctx.fillStyle = theme.cardBg
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = theme.border
    ctx.stroke()

    // Decorative quotation mark
    ctx.fillStyle = theme.accent
    ctx.font = '700 108px Georgia, serif'
    ctx.fillText('“', cardX + innerPad, cardY + 132)

    // Quote text
    ctx.fillStyle = theme.ink
    ctx.font = '500 40px "Noto Serif", Georgia, serif'
    let cursorY = cardY + 188
    for (const line of quoteLines) {
      ctx.fillText(line, cardX + innerPad, cursorY)
      cursorY += lineH
    }

    if (noteLines.length > 0) {
      cursorY += 20
      ctx.fillStyle = theme.accent
      ctx.fillRect(cardX + innerPad, cursorY - 22, 4, noteLines.length * noteLineH)
      ctx.fillStyle = theme.muted
      ctx.font = 'italic 27px "Be Vietnam Pro", system-ui, sans-serif'
      for (const nLine of noteLines) {
        ctx.fillText(nLine, cardX + innerPad + 22, cursorY)
        cursorY += noteLineH
      }
    }

    // Footer divider & book colophon
    const footY = cardY + cardH - 128
    ctx.strokeStyle = theme.border
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(cardX + innerPad, footY)
    ctx.lineTo(cardX + cardW - innerPad, footY)
    ctx.stroke()

    ctx.fillStyle = theme.ink
    ctx.font = '700 28px "Be Vietnam Pro", system-ui, sans-serif'
    ctx.fillText(bookTitle.slice(0, 44), cardX + innerPad, footY + 52)

    ctx.fillStyle = theme.muted
    ctx.font = '400 23px "Be Vietnam Pro", system-ui, sans-serif'
    const sub = [author, locationLabel].filter(Boolean).join(' · ')
    ctx.fillText(sub.slice(0, 56), cardX + innerPad, footY + 90)

    ctx.fillStyle = theme.accent
    ctx.font = '700 22px "Be Vietnam Pro", system-ui, sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText('LUMEN', cardX + cardW - innerPad, footY + 72)
    ctx.textAlign = 'left'
  }, [author, bookTitle, locationLabel, note, open, quote, themeId])

  const handleDownloadPng = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${slugifyFilename(bookTitle)}-quote.png`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1500)
      toast.success('Đã tải ảnh trích dẫn (.png)')
    }, 'image/png')
  }

  const handleCopyPng = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.toBlob(async (blob) => {
      if (!blob) return
      try {
        if (navigator.clipboard && 'ClipboardItem' in window) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
          toast.success('Đã sao chép ảnh thẻ trích dẫn vào khay nhớ tạm')
          return
        }
      } catch {
        // Fallback below
      }
      handleDownloadPng()
    }, 'image/png')
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Thẻ ảnh trích dẫn"
      description="Tuỳ chọn giao diện WeRead-style và xuất ảnh PNG sắc nét."
      size="md"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
            <Palette size={13} /> Phong cách:
          </span>
          {(Object.keys(QUOTE_THEMES) as QuoteCardThemeId[]).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setThemeId(id)}
              className={cn(
                'rounded-full border px-3 py-1 text-[11.5px] font-semibold transition',
                themeId === id
                  ? 'border-accent bg-accent-soft text-accent-text'
                  : 'border-line bg-surface-2 text-muted hover:text-ink',
              )}
            >
              {QUOTE_THEMES[id].label}
            </button>
          ))}
        </div>

        <div className="flex justify-center overflow-hidden rounded-2xl border border-line bg-surface-2 p-3">
          <canvas
            ref={canvasRef}
            className="max-h-[420px] w-auto rounded-xl shadow-md"
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="secondary" icon={<Copy size={14} />} onClick={handleCopyPng}>
            Sao chép ảnh
          </Button>
          <Button size="sm" icon={<Download size={14} />} onClick={handleDownloadPng}>
            Tải ảnh PNG
          </Button>
        </div>
      </div>
    </Modal>
  )
}
