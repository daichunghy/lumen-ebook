import { useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, ArrowLeftRight, BookOpen, Columns2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/lib/authContext'
import { getBooksForOwner } from '@/lib/db'
import { useMediaQuery } from '@/lib/hooks'
import { EmbeddedBookReader } from '@/pages/ReaderPage'
import { clamp, cn } from '@/lib/utils'

export function ParallelReaderPage() {
  const { ownerId } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const isCompact = useMediaQuery('(max-width: 767px)')
  const containerRef = useRef<HTMLDivElement>(null)

  const books = useLiveQuery(() => getBooksForOwner(ownerId), [ownerId])
  const bookList = useMemo(() => books ?? [], [books])

  const paramLeft = searchParams.get('left')
  const paramRight = searchParams.get('right')

  const leftId = useMemo(() => {
    if (paramLeft && bookList.some((b) => b.id === paramLeft)) return paramLeft
    return bookList[0]?.id ?? ''
  }, [bookList, paramLeft])

  const rightId = useMemo(() => {
    if (paramRight && bookList.some((b) => b.id === paramRight)) return paramRight
    return bookList[1]?.id ?? bookList[0]?.id ?? ''
  }, [bookList, paramRight])

  const [splitPercent, setSplitPercent] = useState(50)
  const [mobileSide, setMobileSide] = useState<'left' | 'right'>('left')

  const updatePair = (nextLeft: string, nextRight: string) => {
    const next = new URLSearchParams()
    if (nextLeft) next.set('left', nextLeft)
    if (nextRight) next.set('right', nextRight)
    setSearchParams(next, { replace: true })
  }

  const handleSwap = () => {
    updatePair(rightId, leftId)
  }

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const target = containerRef.current
    if (!target) return
    const onMove = (moveEvent: PointerEvent) => {
      const rect = target.getBoundingClientRect()
      if (rect.width <= 0) return
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100
      setSplitPercent(clamp(Math.round(pct * 10) / 10, 30, 70))
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-shell">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface/90 px-2.5 backdrop-blur-xl sm:px-4">
        <Link
          to="/"
          aria-label="Quay lại thư viện"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/[0.06] hover:text-ink"
        >
          <ArrowLeft size={17} />
        </Link>

        <span className="hidden items-center gap-1.5 text-[12px] font-semibold text-ink lg:inline-flex">
          <Columns2 size={14} className="text-accent-text" />
          Đọc song song
        </span>

        {bookList.length > 0 ? (
          isCompact ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <select
                value={mobileSide === 'left' ? leftId : rightId}
                onChange={(e) =>
                  mobileSide === 'left'
                    ? updatePair(e.target.value, rightId)
                    : updatePair(leftId, e.target.value)
                }
                aria-label={mobileSide === 'left' ? 'Chọn sách bên trái' : 'Chọn sách bên phải'}
                className="h-8 min-w-0 flex-1 truncate rounded-full border border-line bg-surface-2 px-3 text-[12px] font-medium text-ink outline-none"
              >
                {bookList.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
              <select
                value={leftId}
                onChange={(e) => updatePair(e.target.value, rightId)}
                aria-label="Chọn sách bên trái"
                className="h-8 min-w-0 flex-1 truncate rounded-full border border-line bg-surface-2 px-3 text-[11.5px] font-medium text-ink outline-none"
              >
                {bookList.map((b) => (
                  <option key={b.id} value={b.id}>
                    Trái: {b.title}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleSwap}
                title="Đổi vị trí 2 sách"
                aria-label="Đổi vị trí 2 sách"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-ink-soft transition hover:border-accent/40 hover:text-ink"
              >
                <ArrowLeftRight size={13} />
              </button>

              <select
                value={rightId}
                onChange={(e) => updatePair(leftId, e.target.value)}
                aria-label="Chọn sách bên phải"
                className="h-8 min-w-0 flex-1 truncate rounded-full border border-line bg-surface-2 px-3 text-[11.5px] font-medium text-ink outline-none"
              >
                {bookList.map((b) => (
                  <option key={b.id} value={b.id}>
                    Phải: {b.title}
                  </option>
                ))}
              </select>
            </div>
          )
        ) : (
          <div className="flex-1 text-[12px] text-muted">Thư viện chưa có sách</div>
        )}

        {isCompact && bookList.length > 0 && (
          <div className="flex shrink-0 items-center rounded-full border border-line bg-surface-2 p-0.5 text-[10.5px] font-semibold">
            <button
              type="button"
              onClick={() => setMobileSide('left')}
              className={cn(
                'rounded-full px-2.5 py-1 transition',
                mobileSide === 'left' ? 'bg-accent text-white' : 'text-muted',
              )}
            >
              Trái
            </button>
            <button
              type="button"
              onClick={() => setMobileSide('right')}
              className={cn(
                'rounded-full px-2.5 py-1 transition',
                mobileSide === 'right' ? 'bg-accent text-white' : 'text-muted',
              )}
            >
              Phải
            </button>
          </div>
        )}
      </header>

      {bookList.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <BookOpen size={32} className="text-muted opacity-60" />
          <h1 className="mt-3 font-display text-[19px] font-semibold text-ink">
            Chưa có sách để đọc song song
          </h1>
          <p className="mt-1 max-w-md text-[13px] text-muted">
            Thêm ít nhất 1–2 cuốn sách (bản dịch & nguyên tác, sách giáo trình & vở ghi...) vào Thư viện để đối chiếu cạnh nhau.
          </p>
          <Link to="/" className="mt-4">
            <Button size="sm">Về Thư viện</Button>
          </Link>
        </div>
      ) : isCompact ? (
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <div className={cn('h-full w-full', mobileSide !== 'left' && 'hidden')}>
            {leftId && <EmbeddedBookReader bookId={leftId} />}
          </div>
          <div className={cn('h-full w-full', mobileSide !== 'right' && 'hidden')}>
            {rightId && <EmbeddedBookReader bookId={rightId} />}
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className="min-w-0 overflow-hidden"
            style={{ width: `${splitPercent}%` }}
          >
            {leftId && <EmbeddedBookReader bookId={leftId} />}
          </div>

          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Kéo để chia tỉ lệ 2 khung đọc"
            title="Kéo để đổi độ rộng (nhấn đúp để chia đều 50/50)"
            onPointerDown={startResize}
            onDoubleClick={() => setSplitPercent(50)}
            className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-line/80 transition hover:bg-accent/55"
          >
            <span className="h-8 w-0.5 rounded-full bg-muted/60 group-hover:bg-white" />
          </div>

          <div
            className="min-w-0 flex-1 overflow-hidden"
            style={{ width: `${100 - splitPercent}%` }}
          >
            {rightId && <EmbeddedBookReader bookId={rightId} />}
          </div>
        </div>
      )}
    </div>
  )
}
