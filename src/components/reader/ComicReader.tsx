import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import {
  ArrowLeft,
  ArrowLeftRight,
  Bookmark as BookmarkIcon,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Crop,
  Download,
  Eye,
  Focus,
  GalleryVerticalEnd,
  Info,
  Keyboard,
  Languages,
  LayoutGrid,
  List,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScanSearch,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react'
import { ShareBookModal } from '@/components/cloud/ShareBookModal'
import { AiPanelTab } from '@/components/reader/AiPanelTab'
import { DictionaryModal } from '@/components/reader/DictionaryModal'
import { MobileReaderDock, ReaderShortcutsModal } from '@/components/reader/ReaderChrome'
import { Button, IconButton, Spinner } from '@/components/ui/Button'
import { Dropdown, type DropdownOption } from '@/components/ui/Dropdown'
import { Modal } from '@/components/ui/Modal'
import { isAiConfigured } from '@/lib/aiConfig'
import type { PdfAgentContext } from '@/lib/aiPdfAgent'
import { useAuth } from '@/lib/authContext'
import { syncBookMetaToCloud } from '@/lib/cloudSync'
import {
  computeComicSpreads,
  findSpreadIndexForPage,
  type ComicArchiveDocument,
} from '@/lib/comic'
import {
  detectComicPanels,
  detectImageTrimBox,
  lookupMokuroPage,
  parseMokuroJson,
  translateComicPageWithAi,
  type ComicPanelRect,
  type ComicTrimBox,
  type MokuroPage,
  type TranslatedBubble,
} from '@/lib/comicVision'
import {
  addReadingTime,
  db,
  downloadBook,
  markOpened,
  saveReadingProgress,
} from '@/lib/db'
import { bookFormat, formatBadgeMeta } from '@/lib/formats'
import { useMediaQuery } from '@/lib/hooks'
import type { Book, Bookmark } from '@/lib/types'
import { useAiProfiles } from '@/lib/useAiProfiles'
import { clamp, cn, formatBytes, formatNumber, isEditableTarget, relativeTime, uid } from '@/lib/utils'

export type ComicViewMode = 'single' | 'spread' | 'webtoon' | 'panel' | 'gallery'
export type ComicFitMode = 'contain' | 'height' | 'width' | 'original'
export type ComicBackdrop = 'oled' | 'dark' | 'paper' | 'light'

interface ComicReaderPrefs {
  viewMode: ComicViewMode
  fitMode: ComicFitMode
  backdrop: ComicBackdrop
  offsetCover: boolean
  webtoonWidth: number
  webtoonGap: number
  brightness: number
  contrast: number
  warmth: number
  grayscale: boolean
  invert: boolean
  autoTrim: boolean
  magnifier: boolean
  autoScrollSpeed: number
  showMokuro: boolean
  showAiBubbles: boolean
}

const COMIC_PREFS_KEY = 'lumen.comic.prefs.v1'

const DEFAULT_COMIC_PREFS: ComicReaderPrefs = {
  viewMode: 'single',
  fitMode: 'contain',
  backdrop: 'oled',
  offsetCover: true,
  webtoonWidth: 820,
  webtoonGap: 0,
  brightness: 1,
  contrast: 1,
  warmth: 0,
  grayscale: false,
  invert: false,
  autoTrim: false,
  magnifier: false,
  autoScrollSpeed: 0,
  showMokuro: true,
  showAiBubbles: true,
}

function readComicPrefs(): ComicReaderPrefs {
  try {
    const raw = window.localStorage.getItem(COMIC_PREFS_KEY)
    if (!raw) return DEFAULT_COMIC_PREFS
    return { ...DEFAULT_COMIC_PREFS, ...(JSON.parse(raw) as Partial<ComicReaderPrefs>) }
  } catch {
    return DEFAULT_COMIC_PREFS
  }
}

const BACKDROP_STYLES: Record<ComicBackdrop, { bg: string; label: string; tone: 'dark' | 'light' }> = {
  oled: { bg: '#070709', label: 'Đen OLED', tone: 'dark' },
  dark: { bg: '#16161d', label: 'Than tối', tone: 'dark' },
  paper: { bg: '#f2eadb', label: 'Giấy ấm', tone: 'light' },
  light: { bg: '#f8f9fb', label: 'Sáng', tone: 'light' },
}

interface ComicReaderProps {
  book: Book
  archive: ComicArchiveDocument
  embedded?: boolean
}

type ComicTab = 'chapters' | 'marks' | 'info' | 'ai'

interface MagnifierLensState {
  src: string
  natW: number
  natH: number
  relX: number
  relY: number
  clientX: number
  clientY: number
  isTouch: boolean
}

export function ComicReader({ book, archive, embedded = false }: ComicReaderProps) {
  const { user } = useAuth()
  const { activeConfig: aiConfig } = useAiProfiles()
  const isCompact = useMediaQuery('(max-width: 767px)')
  const isOwnedLibraryBook = book.ownerId !== 'shared'
  const liveBook = useLiveQuery(
    async () => (isOwnedLibraryBook ? db.books.get(book.id) : undefined),
    [book.id, isOwnedLibraryBook],
  )
  const activeBook = liveBook ?? book
  const fmtMeta = formatBadgeMeta(bookFormat(activeBook))
  const totalPages = Math.max(1, archive.pages.length)

  const bookmarks = useLiveQuery(
    () => db.bookmarks.where('bookId').equals(book.id).toArray(),
    [book.id],
  )
  const bookmarkList = useMemo(
    () => [...(bookmarks ?? [])].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt),
    [bookmarks],
  )

  const initialComicMeta = activeBook.comicMeta ?? archive.metadata?.comicMeta
  const [comicPrefs, setComicPrefs] = useState<ComicReaderPrefs>(() => readComicPrefs())
  const [direction, setDirection] = useState<'rtl' | 'ltr'>(
    () => initialComicMeta?.readingDirection ?? 'ltr',
  )
  const [currentPage, setCurrentPage] = useState(() =>
    clamp(book.progress.page || 1, 1, totalPages),
  )
  const [zoom, setZoom] = useState(1)
  const [hudVisible, setHudVisible] = useState(true)
  const [focusMode, setFocusMode] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelTab, setPanelTab] = useState<ComicTab>('chapters')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [editingPage, setEditingPage] = useState(false)
  const [pageInput, setPageInput] = useState('')
  const touchSwipeRef = useRef<{ x: number; y: number; at: number } | null>(null)
  const lastSwipeAtRef = useRef(0)
  const activeImgRef = useRef<HTMLImageElement | null>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const webtoonContainerRef = useRef<HTMLDivElement>(null)

  // New Pro Comic states: Panel View, Margin Trim, Magnifier, Auto-Scroll, Mokuro, AI Bubbles, Dictionary
  const [panelIndex, setPanelIndex] = useState(0)
  const [panelsByKey, setPanelsByKey] = useState<Record<string, ComicPanelRect[]>>({})
  const [trimBoxes, setTrimBoxes] = useState<Record<number, ComicTrimBox | null>>({})
  const [lens, setLens] = useState<MagnifierLensState | null>(null)
  const [autoScrollPlaying, setAutoScrollPlaying] = useState(false)
  const [externalMokuroJson, setExternalMokuroJson] = useState<string | null>(null)
  const [aiBubblesByPage, setAiBubblesByPage] = useState<Record<number, TranslatedBubble[]>>({})
  const [translatingPage, setTranslatingPage] = useState<number | null>(null)
  const [dictLookup, setDictLookup] = useState<{ word: string; context: string } | null>(null)

  // Track wide landscape double-page scans (from ComicInfo.xml + live naturalWidth detection).
  const [widePages, setWidePages] = useState<Set<number>>(
    () => new Set(initialComicMeta?.doublePages ?? []),
  )

  const mokuroMap = useMemo(() => {
    const raw = externalMokuroJson ?? archive.mokuroJson
    return raw ? parseMokuroJson(raw) : new Map<string, MokuroPage>()
  }, [archive.mokuroJson, externalMokuroJson])

  const updateComicPrefs = useCallback((patch: Partial<ComicReaderPrefs>) => {
    setComicPrefs((prev) => {
      const next = { ...prev, ...patch }
      try {
        window.localStorage.setItem(COMIC_PREFS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])

  const handleImageElementLoaded = useCallback(
    (zeroIndex: number, img: HTMLImageElement) => {
      const w = img.naturalWidth
      const h = img.naturalHeight
      if (zeroIndex === currentPage - 1) {
        activeImgRef.current = img
      }
      if (w > 0 && h > 0 && w / h >= 1.15) {
        setWidePages((prev) => {
          if (prev.has(zeroIndex)) return prev
          const next = new Set(prev)
          next.add(zeroIndex)
          return next
        })
      }
      if (comicPrefs.autoTrim && trimBoxes[zeroIndex] === undefined) {
        const box = detectImageTrimBox(img)
        setTrimBoxes((prev) => ({ ...prev, [zeroIndex]: box }))
      }
      if (comicPrefs.viewMode === 'panel') {
        const key = `${zeroIndex}:${direction}`
        if (!panelsByKey[key]) {
          const detected = detectComicPanels(img, direction)
          setPanelsByKey((prev) => ({ ...prev, [key]: detected }))
        }
      }
    },
    [comicPrefs.autoTrim, comicPrefs.viewMode, currentPage, direction, panelsByKey, trimBoxes],
  )

  const effectiveViewMode: ComicViewMode =
    comicPrefs.viewMode === 'spread' && (isCompact || embedded) ? 'single' : comicPrefs.viewMode

  const currentPanels = useMemo(() => {
    const key = `${currentPage - 1}:${direction}`
    return panelsByKey[key] ?? [{ x: 0, y: 0, w: 1, h: 1 }]
  }, [currentPage, direction, panelsByKey])

  const safePanelIndex = clamp(panelIndex, 0, Math.max(0, currentPanels.length - 1))

  const spreads = useMemo(
    () =>
      computeComicSpreads(totalPages, {
        offsetCover: comicPrefs.offsetCover,
        coverIndex: initialComicMeta?.frontCoverIndex ?? 0,
        widePages,
      }),
    [comicPrefs.offsetCover, initialComicMeta?.frontCoverIndex, totalPages, widePages],
  )

  const currentSpreadIndex = useMemo(
    () => findSpreadIndexForPage(spreads, currentPage - 1),
    [currentPage, spreads],
  )

  // Mark book opened & track active reading time.
  useEffect(() => {
    document.title = `${activeBook.title} — Lumen`
    if (isOwnedLibraryBook) {
      void markOpened(book.id, activeBook.status)
    }
  }, [activeBook.status, activeBook.title, book.id, isOwnedLibraryBook])

  useEffect(() => {
    if (!isOwnedLibraryBook) return
    let lastTick = Date.now()
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') {
        lastTick = Date.now()
        return
      }
      const now = Date.now()
      const delta = Math.round((now - lastTick) / 1000)
      lastTick = now
      if (delta >= 5 && delta <= 120) {
        void addReadingTime(book.id, delta)
      }
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [book.id, isOwnedLibraryBook])

  // Preload adjacent pages smoothly on every page turn.
  useEffect(() => {
    archive.preloadAround(currentPage - 1, 2, effectiveViewMode === 'webtoon' ? 6 : 4)
  }, [archive, currentPage, effectiveViewMode])

  // Debounced progress persistence.
  const saveTimerRef = useRef<number | null>(null)
  useEffect(() => {
    if (!isOwnedLibraryBook) return
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    const percent = totalPages <= 1 ? 1 : clamp(currentPage / totalPages, 0, 1)
    const activeChapter =
      [...archive.toc].reverse().find((ch) => ch.page !== null && ch.page <= currentPage)?.title ??
      null
    saveTimerRef.current = window.setTimeout(() => {
      void saveReadingProgress(book.id, currentPage, percent, 0, {
        chapterLabel: activeChapter,
      }).then(() => {
        if (user) void syncBookMetaToCloud(book.id, user.uid).catch(() => undefined)
      })
    }, 650)
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    }
  }, [archive.toc, book.id, currentPage, isOwnedLibraryBook, totalPages, user])

  const jumpToPage = useCallback(
    (targetOneBased: number) => {
      const clamped = clamp(Math.round(targetOneBased), 1, totalPages)
      setCurrentPage(clamped)
      setPanelIndex(0)
      if (effectiveViewMode === 'webtoon') {
        const el = webtoonContainerRef.current?.querySelector<HTMLElement>(
          `[data-comic-page="${clamped}"]`,
        )
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    },
    [effectiveViewMode, setCurrentPage, setPanelIndex, totalPages],
  )

  const stepPage = useCallback(
    (delta: 1 | -1) => {
      if (effectiveViewMode === 'panel') {
        const target = safePanelIndex + delta
        if (target >= 0 && target < currentPanels.length) {
          setPanelIndex(target)
          return
        }
        const nextPage = clamp(currentPage + delta, 1, totalPages)
        if (nextPage !== currentPage) {
          setCurrentPage(nextPage)
          if (delta < 0) {
            const prevKey = `${nextPage - 1}:${direction}`
            const prevCount = panelsByKey[prevKey]?.length ?? 1
            setPanelIndex(Math.max(0, prevCount - 1))
          } else {
            setPanelIndex(0)
          }
        }
        return
      }
      if (effectiveViewMode === 'spread') {
        const nextIdx = clamp(currentSpreadIndex + delta, 0, spreads.length - 1)
        const slot = spreads[nextIdx]
        if (slot) setCurrentPage(slot.pages[0] + 1)
        return
      }
      setCurrentPage((p) => clamp(p + delta, 1, totalPages))
    },
    [
      currentPage,
      currentPanels.length,
      currentSpreadIndex,
      direction,
      effectiveViewMode,
      panelsByKey,
      safePanelIndex,
      setCurrentPage,
      setPanelIndex,
      spreads,
      totalPages,
    ],
  )

  const stepVisualLeft = useCallback(() => {
    // In Manga RTL, moving LEFT advances to the NEXT page!
    stepPage(direction === 'rtl' ? 1 : -1)
  }, [direction, stepPage])

  const stepVisualRight = useCallback(() => {
    // In Manga RTL, moving RIGHT goes to the PREVIOUS page!
    stepPage(direction === 'rtl' ? -1 : 1)
  }, [direction, stepPage])

  const toggleDirection = useCallback(() => {
    setDirection((prev) => {
      const next: 'rtl' | 'ltr' = prev === 'rtl' ? 'ltr' : 'rtl'
      toast.info(
        next === 'rtl'
          ? 'Chiều đọc Manga: Phải → Trái (RTL)'
          : 'Chiều đọc Comic: Trái → Phải (LTR)',
      )
      if (isOwnedLibraryBook) {
        const updatedMeta = {
          ...(activeBook.comicMeta ?? { isManga: next === 'rtl', readingDirection: next }),
          readingDirection: next,
        }
        void db.books.update(book.id, { comicMeta: updatedMeta, updatedAt: Date.now() })
      }
      return next
    })
  }, [activeBook.comicMeta, book.id, isOwnedLibraryBook, setDirection])

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
        setFullscreen(true)
      } else {
        await document.exitFullscreen()
        setFullscreen(false)
      }
    } catch {
      // ignore
    }
  }

  const currentBookmark = useMemo(
    () => bookmarkList.find((b) => b.page === currentPage),
    [bookmarkList, currentPage],
  )

  const handleToggleBookmark = useCallback(async () => {
    if (!isOwnedLibraryBook) {
      toast.info('Lưu truyện vào thư viện để sử dụng dấu trang.')
      return
    }
    if (currentBookmark) {
      await db.bookmarks.delete(currentBookmark.id)
      toast.info(`Đã bỏ dấu trang ${currentPage}`)
    } else {
      const bm: Bookmark = {
        id: uid(),
        bookId: book.id,
        page: currentPage,
        label: `Trang ${currentPage}`,
        createdAt: Date.now(),
      }
      await db.bookmarks.add(bm)
      toast.success(`Đã đánh dấu trang ${currentPage}`)
    }
    if (user) void syncBookMetaToCloud(book.id, user.uid).catch(() => undefined)
  }, [book.id, currentBookmark, currentPage, isOwnedLibraryBook, user])

  // Webtoon smooth Auto-Scroll loop (#4)
  useEffect(() => {
    if (effectiveViewMode !== 'webtoon' || comicPrefs.autoScrollSpeed <= 0 || !autoScrollPlaying) {
      return
    }
    const container = webtoonContainerRef.current
    if (!container) return
    let raf = 0
    let last = performance.now()
    const pxPerSec = 45 * comicPrefs.autoScrollSpeed
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      container.scrollTop += pxPerSec * dt
      if (container.scrollTop + container.clientHeight >= container.scrollHeight - 2) {
        setAutoScrollPlaying(false)
        return
      }
      raf = window.requestAnimationFrame(step)
    }
    raf = window.requestAnimationFrame(step)
    const pauseOnUser = () => setAutoScrollPlaying(false)
    container.addEventListener('wheel', pauseOnUser, { passive: true })
    container.addEventListener('touchstart', pauseOnUser, { passive: true })
    return () => {
      window.cancelAnimationFrame(raf)
      container.removeEventListener('wheel', pauseOnUser)
      container.removeEventListener('touchstart', pauseOnUser)
    }
  }, [autoScrollPlaying, comicPrefs.autoScrollSpeed, effectiveViewMode])

  const handleTranslateActivePage = useCallback(async () => {
    if (!isAiConfigured(aiConfig)) {
      toast.info('Hãy cấu hình AI (có Vision như Gemini / GPT-4o) trong Trợ lý AI hoặc Cài đặt.')
      setPanelTab('ai')
      setPanelOpen(true)
      return
    }
    const img = activeImgRef.current
    if (!img || !img.naturalWidth) {
      toast.info('Đang tải ảnh trang này, thử lại sau giây lát.')
      return
    }
    const targetPage = currentPage
    setTranslatingPage(targetPage)
    try {
      const bubbles = await translateComicPageWithAi(
        aiConfig,
        img,
        aiConfig.targetLang || 'Tiếng Việt',
        direction,
      )
      setAiBubblesByPage((prev) => ({ ...prev, [targetPage - 1]: bubbles }))
      updateComicPrefs({ showAiBubbles: true })
      if (bubbles.length === 0) {
        toast.info('Không phát hiện lời thoại nổi bật trên trang này.')
      } else {
        toast.success(`Đã dịch ${bubbles.length} khung thoại trên trang ${targetPage}`)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể dịch lời thoại trang này.')
    } finally {
      setTranslatingPage(null)
    }
  }, [
    aiConfig,
    currentPage,
    direction,
    setAiBubblesByPage,
    setPanelOpen,
    setPanelTab,
    setTranslatingPage,
    updateComicPrefs,
  ])

  // Keyboard shortcuts.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return
      if (event.key === 'ArrowLeft') {
        if (effectiveViewMode !== 'webtoon' && effectiveViewMode !== 'gallery') {
          event.preventDefault()
          stepVisualLeft()
        }
      } else if (event.key === 'ArrowRight') {
        if (effectiveViewMode !== 'webtoon' && effectiveViewMode !== 'gallery') {
          event.preventDefault()
          stepVisualRight()
        }
      } else if (event.key === ' ' && effectiveViewMode !== 'webtoon') {
        event.preventDefault()
        stepPage(event.shiftKey ? -1 : 1)
      } else if (event.key.toLowerCase() === 'd') {
        event.preventDefault()
        toggleDirection()
      } else if (event.key.toLowerCase() === 'm') {
        event.preventDefault()
        updateComicPrefs({ magnifier: !comicPrefs.magnifier })
        setLens(null)
      } else if (event.key.toLowerCase() === 'o') {
        event.preventDefault()
        updateComicPrefs({ offsetCover: !comicPrefs.offsetCover })
      } else if (event.key === '1') {
        updateComicPrefs({ viewMode: 'single' })
      } else if (event.key === '2') {
        updateComicPrefs({ viewMode: 'spread' })
      } else if (event.key === '3') {
        updateComicPrefs({ viewMode: 'webtoon' })
      } else if (event.key === '4') {
        updateComicPrefs({ viewMode: 'gallery' })
      } else if (event.key === '5') {
        updateComicPrefs({ viewMode: 'panel' })
        setPanelIndex(0)
      } else if (event.key.toLowerCase() === 'v') {
        event.preventDefault()
        const order: ComicViewMode[] = ['single', 'spread', 'webtoon', 'panel', 'gallery']
        const next = order[(order.indexOf(comicPrefs.viewMode) + 1) % order.length]
        updateComicPrefs({ viewMode: next })
      } else if (event.key.toLowerCase() === 'b') {
        event.preventDefault()
        void handleToggleBookmark()
      } else if (event.key.toLowerCase() === 'f') {
        event.preventDefault()
        void toggleFullscreen()
      } else if (event.key.toLowerCase() === 'z') {
        event.preventDefault()
        setFocusMode((prev) => {
          const next = !prev
          setHudVisible(!next)
          return next
        })
      } else if (event.key === '+' || event.key === '=') {
        setZoom((z) => clamp(Math.round((z + 0.15) * 100) / 100, 0.5, 3))
      } else if (event.key === '-') {
        setZoom((z) => clamp(Math.round((z - 0.15) * 100) / 100, 0.5, 3))
      } else if (event.key === '0') {
        setZoom(1)
      } else if (event.key === 'Escape') {
        setSettingsOpen(false)
        setPanelOpen(false)
        setLens(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    comicPrefs.magnifier,
    comicPrefs.offsetCover,
    comicPrefs.viewMode,
    effectiveViewMode,
    handleToggleBookmark,
    stepPage,
    stepVisualLeft,
    stepVisualRight,
    toggleDirection,
    updateComicPrefs,
  ])

  const imageFilterStyle: CSSProperties = useMemo(() => {
    const parts: string[] = []
    if (comicPrefs.brightness !== 1) parts.push(`brightness(${comicPrefs.brightness})`)
    if (comicPrefs.contrast !== 1) parts.push(`contrast(${comicPrefs.contrast})`)
    if (comicPrefs.warmth > 0) parts.push(`sepia(${(comicPrefs.warmth * 0.4).toFixed(2)})`)
    if (comicPrefs.grayscale) parts.push('grayscale(1)')
    if (comicPrefs.invert) parts.push('invert(0.92) hue-rotate(180deg)')
    return parts.length > 0 ? { filter: parts.join(' ') } : {}
  }, [
    comicPrefs.brightness,
    comicPrefs.contrast,
    comicPrefs.grayscale,
    comicPrefs.invert,
    comicPrefs.warmth,
  ])

  const backdropMeta = BACKDROP_STYLES[comicPrefs.backdrop]
  const immersive = isCompact || focusMode
  const chromeBusy = settingsOpen || shortcutsOpen || panelOpen || shareOpen || editingPage
  const showChrome = !immersive || hudVisible || chromeBusy
  const progressPercent =
    totalPages > 1 ? ((currentPage - 1) / (totalPages - 1)) * 100 : 100
  const activeSlot = spreads[currentSpreadIndex] ?? { pages: [currentPage - 1], isWideSpread: false }
  const orderedSpreadPages =
    direction === 'rtl' && activeSlot.pages.length === 2
      ? [activeSlot.pages[1], activeSlot.pages[0]]
      : activeSlot.pages

  const togglePanelTab = (tab: ComicTab) => {
    if (panelOpen && panelTab === tab) {
      setPanelOpen(false)
    } else {
      setPanelTab(tab)
      setPanelOpen(true)
    }
  }

  useEffect(() => {
    const t = longPressTimerRef.current
    return () => {
      if (t) window.clearTimeout(t)
    }
  }, [])

  const updateLensFromClientPoint = (img: HTMLImageElement, clientX: number, clientY: number, isTouch: boolean) => {
    const rect = img.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0 || !img.naturalWidth) return
    const relX = clamp((clientX - rect.left) / rect.width, 0, 1)
    const relY = clamp((clientY - rect.top) / rect.height, 0, 1)
    setLens({
      src: img.currentSrc || img.src,
      natW: rect.width,
      natH: rect.height,
      relX,
      relY,
      clientX,
      clientY,
      isTouch,
    })
  }

  const handleComicTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return
    const touch = e.touches[0]
    touchSwipeRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      at: Date.now(),
    }
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current)
    const cx = touch.clientX
    const cy = touch.clientY
    longPressTimerRef.current = window.setTimeout(() => {
      const img = activeImgRef.current
      if (img) updateLensFromClientPoint(img, cx, cy, true)
    }, 350)
  }

  const handleComicTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return
    const touch = e.touches[0]
    if (longPressTimerRef.current && touchSwipeRef.current) {
      const dist = Math.hypot(touch.clientX - touchSwipeRef.current.x, touch.clientY - touchSwipeRef.current.y)
      if (dist > 14 && !lens) {
        window.clearTimeout(longPressTimerRef.current)
        longPressTimerRef.current = null
      }
    }
    if (lens && activeImgRef.current) {
      updateLensFromClientPoint(activeImgRef.current, touch.clientX, touch.clientY, true)
    }
  }

  const handleComicTouchEnd = (e: React.TouchEvent) => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    if (lens) {
      setLens(null)
      touchSwipeRef.current = null
      lastSwipeAtRef.current = Date.now()
      return
    }
    const start = touchSwipeRef.current
    touchSwipeRef.current = null
    if (!start || e.changedTouches.length !== 1 || zoom > 1.05) return
    const dx = e.changedTouches[0].clientX - start.x
    const dy = e.changedTouches[0].clientY - start.y
    const dt = Date.now() - start.at
    if (dt < 550 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      lastSwipeAtRef.current = Date.now()
      if (dx < 0) stepVisualRight()
      else stepVisualLeft()
    }
  }

  const handleComicSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() - lastSwipeAtRef.current < 350) return
    const rect = e.currentTarget.getBoundingClientRect()
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width)
    if (relX < 0.25) stepVisualLeft()
    else if (relX > 0.75) stepVisualRight()
    else if (immersive) setHudVisible((v) => !v)
  }

  const activeMokuroPage = useMemo(() => {
    if (!comicPrefs.showMokuro || mokuroMap.size === 0) return undefined
    const entry = archive.pages[currentPage - 1]
    if (!entry) return undefined
    return lookupMokuroPage(mokuroMap, entry.name, currentPage - 1)
  }, [archive.pages, comicPrefs.showMokuro, currentPage, mokuroMap])

  const activeAiBubbles = comicPrefs.showAiBubbles ? aiBubblesByPage[currentPage - 1] : undefined

  const moreOptions: DropdownOption[] = [
    {
      label: 'Trang đơn',
      icon: <BookOpen size={14} />,
      checked: comicPrefs.viewMode === 'single',
      onSelect: () => updateComicPrefs({ viewMode: 'single' }),
    },
    {
      label: 'Trang đôi thông minh',
      icon: <Columns2 size={14} />,
      checked: comicPrefs.viewMode === 'spread',
      onSelect: () => updateComicPrefs({ viewMode: 'spread' }),
    },
    {
      label: 'Đọc từng khung tranh (Panel)',
      icon: <ScanSearch size={14} />,
      checked: comicPrefs.viewMode === 'panel',
      onSelect: () => {
        setPanelIndex(0)
        updateComicPrefs({ viewMode: 'panel' })
      },
    },
    {
      label: 'Cuộn Webtoon liền mạch',
      icon: <GalleryVerticalEnd size={14} />,
      checked: comicPrefs.viewMode === 'webtoon',
      onSelect: () => updateComicPrefs({ viewMode: 'webtoon' }),
    },
    {
      label: 'Lưới trang (Gallery)',
      icon: <LayoutGrid size={14} />,
      checked: comicPrefs.viewMode === 'gallery',
      onSelect: () => updateComicPrefs({ viewMode: 'gallery' }),
    },
    {
      label: translatingPage === currentPage ? 'AI đang dịch thoại…' : 'AI Dịch thoại trang này',
      icon: <Languages size={14} />,
      onSelect: () => void handleTranslateActivePage(),
      separatorBefore: true,
    },
    {
      label: comicPrefs.magnifier ? 'Tắt kính lúp (M)' : 'Bật kính lúp soi chi tiết (M)',
      icon: <ZoomIn size={14} />,
      checked: comicPrefs.magnifier,
      onSelect: () => {
        updateComicPrefs({ magnifier: !comicPrefs.magnifier })
        setLens(null)
      },
    },
    {
      label: comicPrefs.autoTrim ? 'Tắt cắt viền trắng' : 'Tự động cắt viền trắng',
      icon: <Crop size={14} />,
      checked: comicPrefs.autoTrim,
      onSelect: () => updateComicPrefs({ autoTrim: !comicPrefs.autoTrim }),
    },
    {
      label: direction === 'rtl' ? 'Đổi sang Comic (Trái → Phải)' : 'Đổi sang Manga (Phải → Trái)',
      icon: <ArrowLeftRight size={14} />,
      onSelect: toggleDirection,
      separatorBefore: true,
    },
    {
      label: focusMode ? 'Thoát đọc tối giản (Z)' : 'Chế độ đọc tối giản (Z)',
      icon: <Focus size={14} />,
      checked: focusMode,
      onSelect: () => {
        const next = !focusMode
        setFocusMode(next)
        setHudVisible(!next)
      },
    },
    {
      label: fullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình (F)',
      icon: fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />,
      onSelect: () => void toggleFullscreen(),
    },
    {
      label: 'Phím tắt trình đọc',
      icon: <Keyboard size={14} />,
      onSelect: () => setShortcutsOpen(true),
    },
    ...(isOwnedLibraryBook && !embedded
      ? [
          {
            label: 'Mở đọc song song (2 sách)',
            icon: <Columns2 size={14} />,
            onSelect: () => window.location.assign(`#/parallel?left=${book.id}`),
            separatorBefore: true,
          },
          {
            label: 'Chia sẻ link truyện',
            icon: <Share2 size={14} />,
            onSelect: () => setShareOpen(true),
          },
        ]
      : []),
    {
      label: `Tải tệp ${fmtMeta.label} xuống`,
      icon: <Download size={14} />,
      onSelect: () => void downloadBook(activeBook),
      separatorBefore: !isOwnedLibraryBook,
    },
  ]

  const agentContext: PdfAgentContext = useMemo(
    () => ({
      book: activeBook,
      numPages: totalPages,
      currentPage,
      toc: archive.toc,
      getPageText: async (page: number) => {
        const entry = archive.pages[clamp(page - 1, 0, totalPages - 1)]
        return [
          `Truyện tranh: ${activeBook.title}`,
          activeBook.series ? `Bộ truyện: ${activeBook.series} ${activeBook.seriesIndex ? `#${activeBook.seriesIndex}` : ''}` : '',
          `Tác giả: ${activeBook.author}`,
          activeBook.description ? `Tóm tắt nội dung: ${activeBook.description}` : '',
          `Trang ${page}/${totalPages} (${entry?.name ?? ''})`,
        ]
          .filter(Boolean)
          .join('\n')
      },
      searchPages: async () => [],
      jumpToPage,
      addBookmark: async (page: number, label: string) => {
        if (!isOwnedLibraryBook) return
        await db.bookmarks.add({
          id: uid(),
          bookId: book.id,
          page: clamp(page, 1, totalPages),
          label: label.trim() || `Trang ${page}`,
          createdAt: Date.now(),
        })
        if (user) void syncBookMetaToCloud(book.id, user.uid).catch(() => undefined)
      },
      startTranslation: () => undefined,
      transformPageBlocks: async () => ({ updatedBlocks: 0 }),
      restoreOriginal: async () => undefined,
      getTranslationStatus: () => ({
        translatedCount: 0,
        totalPages,
        lang: aiConfig.targetLang || 'Tiếng Việt',
        display: 'original',
        running: false,
      }),
    }),
    [activeBook, aiConfig.targetLang, archive.pages, archive.toc, book.id, currentPage, isOwnedLibraryBook, jumpToPage, totalPages, user],
  )

  return (
    <div
      className={cn(
        'reader-shell relative flex flex-col overflow-hidden select-none',
        embedded ? 'h-full' : 'h-dvh',
      )}
      data-reader-theme={backdropMeta.tone === 'dark' ? 'night' : 'light'}
      data-tone={backdropMeta.tone}
      data-focus={focusMode ? 'true' : 'false'}
      data-chrome={immersive ? 'overlay' : 'inline'}
      style={{
        background: backdropMeta.bg,
        ['--warmth' as string]: String(comicPrefs.warmth),
      }}
    >
      {/* Unified Top Bar: clean on mobile (Back + Title + Bookmark + More), spacious on desktop */}
      <header
        className={cn(
          'reader-surface z-30 flex h-[calc(54px+env(safe-area-inset-top))] shrink-0 items-center gap-1 border-b px-1.5 pt-[env(safe-area-inset-top)] transition-all duration-300 sm:gap-1.5 sm:px-3',
          immersive && 'absolute inset-x-0 top-0 border-b-0 shadow-[0_20px_50px_-36px_rgba(0,0,0,0.75)]',
          immersive && !showChrome && 'pointer-events-none -translate-y-[110%] opacity-0',
        )}
      >
        {!embedded && (
          <Link
            to="/"
            className="reader-btn h-10 w-10 shrink-0"
            title="Quay lại thư viện"
            aria-label="Quay lại thư viện"
          >
            <ArrowLeft size={19} />
          </Link>
        )}

        <IconButton
          className="reader-btn hidden h-9 w-9 shrink-0 md:inline-flex"
          label="Chương & thông tin truyện"
          active={panelOpen && panelTab !== 'ai'}
          data-active={panelOpen && panelTab !== 'ai'}
          onClick={() => togglePanelTab(archive.toc.length > 0 ? 'chapters' : 'info')}
        >
          <List size={17} />
        </IconButton>

        <div className="min-w-0 flex-1 pr-1">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                'hidden shrink-0 rounded-full border px-1.5 py-0.5 text-[8.5px] font-bold tracking-wider sm:inline-flex',
                fmtMeta.badgeClass,
              )}
            >
              {fmtMeta.label}
            </span>
            <h1 className="truncate font-display text-[13.5px] font-semibold leading-tight tracking-[-0.01em]">
              {activeBook.title}
            </h1>
          </div>
          <p className="mt-0.5 truncate text-[10.5px] reader-muted">
            {direction === 'rtl' ? 'Manga (RTL)' : 'Comic (LTR)'} · Trang{' '}
            {formatNumber(currentPage)} / {formatNumber(totalPages)}
            {effectiveViewMode === 'panel' && currentPanels.length > 1
              ? ` · Khung ${safePanelIndex + 1}/${currentPanels.length}`
              : ''}
          </p>
        </div>

        {/* Desktop View Mode Pill Switcher (hidden in embedded split-screen to preserve title legibility) */}
        {!embedded && (
          <div className="hidden items-center rounded-full border border-[var(--reader-line)] bg-[var(--reader-hover)]/60 p-0.5 lg:flex">
            {(
              [
                { id: 'single', label: 'Đơn', icon: BookOpen },
                { id: 'spread', label: 'Đôi', icon: Columns2 },
                { id: 'panel', label: 'Khung', icon: ScanSearch },
                { id: 'webtoon', label: 'Webtoon', icon: GalleryVerticalEnd },
                { id: 'gallery', label: 'Lưới', icon: LayoutGrid },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  if (opt.id === 'panel') setPanelIndex(0)
                  updateComicPrefs({ viewMode: opt.id })
                }}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition',
                  comicPrefs.viewMode === opt.id
                    ? 'bg-accent text-white shadow-xs'
                    : 'reader-muted hover:text-current',
                )}
              >
                <opt.icon size={12} />
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Desktop controls (on mobile these live cleanly in MobileReaderDock!) */}
        <button
          type="button"
          onClick={toggleDirection}
          title="Đổi chiều đọc Manga RTL / Comic LTR (D)"
          className={cn(
            'reader-btn hidden h-9 shrink-0 items-center gap-1 border px-2.5 text-[11px] font-semibold md:inline-flex',
            direction === 'rtl'
              ? 'border-violet-500/40 bg-violet-500/15 text-violet-400'
              : 'border-[var(--reader-line)] bg-[var(--reader-hover)]/60',
          )}
        >
          <ArrowLeftRight size={13} />
          <span>{direction === 'rtl' ? 'RTL' : 'LTR'}</span>
        </button>

        <button
          type="button"
          onClick={() => togglePanelTab('ai')}
          aria-label="Trợ lý AI"
          data-active={panelOpen && panelTab === 'ai'}
          className={cn(
            'reader-btn hidden h-9 shrink-0 items-center gap-1.5 border px-2.5 text-[11.5px] font-semibold md:inline-flex',
            panelOpen && panelTab === 'ai'
              ? 'border-accent/40 bg-accent-soft text-accent-text'
              : 'border-[var(--reader-line)] bg-[var(--reader-hover)]/70',
          )}
        >
          <Sparkles size={14} className="text-accent-text" />
          <span>AI</span>
        </button>

        <IconButton
          className="reader-btn hidden h-9 w-9 md:inline-flex"
          label="Cài đặt hiển thị & bộ lọc ảnh"
          active={settingsOpen}
          data-active={settingsOpen}
          onClick={() => setSettingsOpen(true)}
        >
          <Settings2 size={17} />
        </IconButton>

        {/* Always-accessible Bookmark & More Menu */}
        <IconButton
          className={cn('reader-btn h-9 w-9 shrink-0', currentBookmark && 'text-accent')}
          label={currentBookmark ? 'Bỏ dấu trang (B)' : 'Đánh dấu trang (B)'}
          onClick={() => void handleToggleBookmark()}
        >
          <BookmarkIcon size={17} fill={currentBookmark ? 'currentColor' : 'none'} />
        </IconButton>

        <Dropdown
          label="Tuỳ chọn khác"
          options={moreOptions}
          trigger={<MoreHorizontal size={18} />}
          triggerClassName="reader-btn h-9 w-9 shrink-0 justify-center rounded-full"
          menuClassName="w-64"
        />
      </header>

      {/* Main Content Area */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* 1. Single Page Mode */}
        {effectiveViewMode === 'single' && (
          <div
            className="relative flex min-w-0 flex-1 items-center justify-center overflow-auto"
            onClick={handleComicSurfaceClick}
            onTouchStart={handleComicTouchStart}
            onTouchMove={handleComicTouchMove}
            onTouchEnd={handleComicTouchEnd}
            onPointerMove={(e) => {
              if (!comicPrefs.magnifier || e.pointerType === 'touch') return
              if (activeImgRef.current) {
                updateLensFromClientPoint(activeImgRef.current, e.clientX, e.clientY, false)
              }
            }}
            onPointerLeave={() => {
              if (lens && !lens.isTouch) setLens(null)
            }}
            onDoubleClick={() => setZoom((z) => (z > 1.05 ? 1 : 1.75))}
          >
            <ComicPageImage
              key={currentPage - 1}
              archive={archive}
              pageIndex={currentPage - 1}
              fitMode={comicPrefs.fitMode}
              zoom={zoom}
              immersive={immersive}
              filterStyle={imageFilterStyle}
              trimBox={comicPrefs.autoTrim ? trimBoxes[currentPage - 1] ?? null : null}
              mokuroPage={activeMokuroPage}
              aiBubbles={activeAiBubbles}
              onLookupMokuro={(text) =>
                setDictLookup({ word: text, context: `Trang ${currentPage} · ${activeBook.title}` })
              }
              onImageReady={handleImageElementLoaded}
            />
            <ComicNavButtons
              onLeft={stepVisualLeft}
              onRight={stepVisualRight}
              direction={direction}
            />
          </div>
        )}

        {/* 1b. Guided Panel View Mode (#5) */}
        {effectiveViewMode === 'panel' && (
          <ComicGuidedPanelStage
            archive={archive}
            pageIndex={currentPage - 1}
            direction={direction}
            panels={currentPanels}
            panelIndex={safePanelIndex}
            filterStyle={imageFilterStyle}
            mokuroPage={activeMokuroPage}
            aiBubbles={activeAiBubbles}
            onLookupMokuro={(text) =>
              setDictLookup({ word: text, context: `Trang ${currentPage} · ${activeBook.title}` })
            }
            onImageReady={handleImageElementLoaded}
            onLeft={stepVisualLeft}
            onRight={stepVisualRight}
            onCenterTap={() => {
              if (immersive) setHudVisible((v) => !v)
            }}
          />
        )}

        {/* 2. Smart Double-Page Spread Mode */}
        {effectiveViewMode === 'spread' && (
          <div
            className="relative flex min-w-0 flex-1 items-center justify-center overflow-auto p-2"
            onClick={handleComicSurfaceClick}
            onTouchStart={handleComicTouchStart}
            onTouchMove={handleComicTouchMove}
            onTouchEnd={handleComicTouchEnd}
            onDoubleClick={() => setZoom((z) => (z > 1.05 ? 1 : 1.6))}
          >
            <div
              className="flex items-center justify-center gap-0.5 transition-transform duration-150"
              style={{
                transform: zoom !== 1 ? `scale(${zoom})` : undefined,
                transformOrigin: 'center center',
              }}
            >
              {orderedSpreadPages.map((pageIdx) => (
                <ComicPageImage
                  key={pageIdx}
                  archive={archive}
                  pageIndex={pageIdx}
                  fitMode={orderedSpreadPages.length === 2 ? 'height' : comicPrefs.fitMode}
                  zoom={1}
                  spreadHalf={orderedSpreadPages.length === 2}
                  immersive={immersive}
                  filterStyle={imageFilterStyle}
                  trimBox={comicPrefs.autoTrim ? trimBoxes[pageIdx] ?? null : null}
                  onImageReady={handleImageElementLoaded}
                />
              ))}
            </div>
            {activeSlot.isWideSpread && (
              <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-black/65 px-2.5 py-0.5 text-[10px] font-medium text-white/90 backdrop-blur">
                Trang đôi toàn khổ
              </span>
            )}
            <ComicNavButtons
              onLeft={stepVisualLeft}
              onRight={stepVisualRight}
              direction={direction}
            />
          </div>
        )}

        {/* 3. Webtoon / Long-Strip Vertical Mode */}
        {effectiveViewMode === 'webtoon' && (
          <div
            ref={webtoonContainerRef}
            className="min-w-0 flex-1 overflow-y-auto"
            onClick={() => {
              if (immersive) setHudVisible((v) => !v)
            }}
          >
            <div
              className="mx-auto flex flex-col items-center py-2"
              style={{
                maxWidth: `${comicPrefs.webtoonWidth}px`,
                gap: `${comicPrefs.webtoonGap}px`,
              }}
            >
              {archive.pages.map((page) => (
                <WebtoonPageItem
                  key={page.index}
                  archive={archive}
                  pageIndex={page.index}
                  filterStyle={imageFilterStyle}
                  trimBox={comicPrefs.autoTrim ? trimBoxes[page.index] ?? null : null}
                  onVisible={(p) => setCurrentPage(p)}
                  onImageReady={handleImageElementLoaded}
                />
              ))}
            </div>
          </div>
        )}

        {/* 4. Page Gallery / Thumbnail Overview Mode */}
        {effectiveViewMode === 'gallery' && (
          <div className="min-w-0 flex-1 overflow-y-auto p-3 pt-[calc(64px+env(safe-area-inset-top))] pb-[calc(124px+env(safe-area-inset-bottom))] md:p-6">
            <div className="mx-auto grid max-w-[1280px] grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {archive.pages.map((page) => (
                <GalleryThumbCard
                  key={page.index}
                  archive={archive}
                  pageIndex={page.index}
                  active={page.index + 1 === currentPage}
                  onSelect={() => {
                    setCurrentPage(page.index + 1)
                    updateComicPrefs({ viewMode: 'single' })
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Floating Toggle Bar for AI Speech-Bubble Translation */}
        {aiBubblesByPage[currentPage - 1] && aiBubblesByPage[currentPage - 1].length > 0 && (
          <div className="reader-surface absolute left-3 top-[calc(62px+env(safe-area-inset-top))] z-20 flex items-center gap-1.5 rounded-full border border-[var(--reader-line)] px-2.5 py-1 text-[11px] shadow-md backdrop-blur-md">
            <Languages size={12} className="text-accent-text" />
            <button
              type="button"
              onClick={() => updateComicPrefs({ showAiBubbles: !comicPrefs.showAiBubbles })}
              className="font-semibold hover:underline"
            >
              {comicPrefs.showAiBubbles ? 'Ẩn bong bóng dịch' : 'Hiện bong bóng dịch'}
            </button>
          </div>
        )}

        {/* Webtoon Auto-Scroll Pill (#4) */}
        {effectiveViewMode === 'webtoon' && comicPrefs.autoScrollSpeed > 0 && (
          <div className="reader-surface absolute bottom-16 right-4 z-25 flex items-center gap-1.5 rounded-full border border-[var(--reader-line)] px-2.5 py-1.5 text-[11px] shadow-lg backdrop-blur-xl md:bottom-14">
            <button
              type="button"
              onClick={() => setAutoScrollPlaying((p) => !p)}
              aria-label={autoScrollPlaying ? 'Tạm dừng cuộn' : 'Tiếp tục cuộn'}
              className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-white"
            >
              {autoScrollPlaying ? <Pause size={12} /> : <Play size={12} className="ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() =>
                updateComicPrefs({
                  autoScrollSpeed: comicPrefs.autoScrollSpeed >= 3 ? 1 : comicPrefs.autoScrollSpeed + 1,
                })
              }
              className="px-1.5 font-semibold tabular-nums"
              title="Đổi tốc độ cuộn Webtoon"
            >
              {comicPrefs.autoScrollSpeed}×
            </button>
            <button
              type="button"
              onClick={() => {
                setAutoScrollPlaying(false)
                updateComicPrefs({ autoScrollSpeed: 0 })
              }}
              aria-label="Tắt tự động cuộn"
              className="flex h-6 w-6 items-center justify-center rounded-full reader-muted hover:text-current"
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* Circular 2.4x Magnifier Lens Overlay (#4) */}
        {lens && <ComicMagnifierLens lens={lens} />}

        {/* Eye-care warmth overlay */}
        <div className="reader-warmth" aria-hidden="true" />

        {/* Minimal focus progress indicator when HUD is hidden */}
        {immersive && !showChrome && (
          <>
            <div
              className="reader-focus-progress"
              style={{ transform: `scaleX(${progressPercent / 100})` }}
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={() => setHudVisible(true)}
              className="reader-focus-pill"
              aria-label="Hiện thanh điều khiển"
            >
              <span className="tabular-nums">
                {formatNumber(currentPage)}
                <span className="opacity-50"> / {formatNumber(totalPages)}</span>
              </span>
              <span className="reader-focus-pill-track" aria-hidden="true">
                <span style={{ width: `${progressPercent}%` }} />
              </span>
            </button>
          </>
        )}

        {/* Mobile Thumb-Zone Bottom Dock */}
        <MobileReaderDock
          visible={showChrome}
          progressPercent={progressPercent}
          rangeMin={1}
          rangeMax={totalPages}
          rangeValue={currentPage}
          rangeDir={direction}
          onRangeChange={(val) => jumpToPage(val)}
          progressLabel={`${currentPage}/${totalPages}`}
          onTapProgress={() => togglePanelTab(archive.toc.length > 0 ? 'chapters' : 'info')}
          onPrev={stepVisualLeft}
          onNext={stepVisualRight}
          prevLabel={direction === 'rtl' ? 'Trang tiếp theo' : 'Trang trước'}
          nextLabel={direction === 'rtl' ? 'Trang trước' : 'Trang tiếp theo'}
          actions={[
            {
              id: 'chapters',
              label: 'Chương',
              icon: <List size={17} />,
              active: panelOpen && panelTab !== 'ai',
              onClick: () => togglePanelTab(archive.toc.length > 0 ? 'chapters' : 'info'),
            },
            {
              id: 'gallery',
              label: effectiveViewMode === 'gallery' ? 'Đọc trang' : 'Lưới',
              icon:
                effectiveViewMode === 'gallery' ? (
                  <BookOpen size={17} />
                ) : (
                  <LayoutGrid size={17} />
                ),
              active: effectiveViewMode === 'gallery',
              onClick: () =>
                updateComicPrefs({
                  viewMode: effectiveViewMode === 'gallery' ? 'single' : 'gallery',
                }),
            },
            {
              id: 'dir',
              label: direction === 'rtl' ? 'RTL' : 'LTR',
              icon: <ArrowLeftRight size={17} />,
              active: direction === 'rtl',
              onClick: toggleDirection,
            },
            {
              id: 'settings',
              label: 'Giao diện',
              icon: <Settings2 size={17} />,
              active: settingsOpen,
              onClick: () => setSettingsOpen(true),
            },
            {
              id: 'ai',
              label: 'AI',
              icon: <Sparkles size={17} />,
              active: panelOpen && panelTab === 'ai',
              onClick: () => togglePanelTab('ai'),
            },
          ]}
        />

        {/* Backdrop Scrim for Mobile Panel */}
        {panelOpen && (
          <div
            className="absolute inset-0 z-40 bg-black/45 backdrop-blur-[2px] animate-fade md:hidden"
            onClick={() => setPanelOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Unified Right Side Panel */}
        <aside
          className={cn(
            'reader-panel absolute inset-y-0 right-0 z-50 flex w-[90vw] max-w-[390px] flex-col border-l pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
            panelOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full',
          )}
          aria-label="Bảng điều hướng truyện"
          aria-hidden={!panelOpen}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--reader-line)] px-4 py-3">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] reader-muted">
                {fmtMeta.label} · {direction === 'rtl' ? 'Manga RTL' : 'Comic LTR'}
              </p>
              <p className="mt-0.5 truncate font-display text-[14px] font-semibold">
                Trang {formatNumber(currentPage)} / {formatNumber(totalPages)}
              </p>
            </div>
            <IconButton
              className="reader-btn h-8 w-8 shrink-0"
              label="Đóng bảng"
              onClick={() => setPanelOpen(false)}
            >
              <X size={16} />
            </IconButton>
          </div>

          <div className="no-scrollbar flex shrink-0 border-b border-[var(--reader-line)]">
            {(
              [
                { id: 'chapters', label: 'Chương', icon: List },
                { id: 'marks', label: 'Dấu trang', icon: BookmarkIcon },
                { id: 'info', label: 'Thông tin', icon: Info },
                { id: 'ai', label: 'AI', icon: Sparkles },
              ] as const
            ).map((t) => {
              const active = panelTab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  data-active={active}
                  onClick={() => setPanelTab(t.id)}
                  className="reader-tab relative flex flex-1 flex-col items-center gap-1 py-2.5 transition-colors hover:text-[var(--reader-ink)]"
                >
                  <t.icon size={14.5} strokeWidth={active ? 2.2 : 1.75} />
                  <span className="text-[9.5px] font-medium">{t.label}</span>
                </button>
              )
            })}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
              {panelTab === 'chapters' && (
                <div className="space-y-1.5">
                  {archive.toc.length > 0 ? (
                    archive.toc.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          if (ch.page) jumpToPage(ch.page)
                          if (isCompact) setPanelOpen(false)
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[12px] transition hover:bg-[var(--reader-hover)]"
                      >
                        <span className="truncate font-medium">{ch.title}</span>
                        <span className="ml-2 shrink-0 text-[10.5px] tabular-nums reader-muted">
                          Tr. {ch.page}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] reader-muted">
                        Tệp truyện không chia thư mục chương. Nhảy nhanh tới bất kỳ trang nào:
                      </p>
                      <div className="grid grid-cols-4 gap-1.5">
                        {archive.pages.map((p) => (
                          <button
                            key={p.index}
                            type="button"
                            onClick={() => {
                              jumpToPage(p.index + 1)
                              if (isCompact) setPanelOpen(false)
                            }}
                            className={cn(
                              'h-8 rounded-lg border text-[11.5px] font-medium tabular-nums transition',
                              p.index + 1 === currentPage
                                ? 'border-accent bg-accent text-white'
                                : 'border-[var(--reader-line)] hover:bg-[var(--reader-hover)]',
                            )}
                          >
                            {p.index + 1}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {panelTab === 'marks' && (
                <div className="space-y-2.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<BookmarkIcon size={13} />}
                    onClick={() => void handleToggleBookmark()}
                    className="w-full justify-center"
                  >
                    {currentBookmark ? `Bỏ dấu trang ${currentPage}` : `Đánh dấu trang ${currentPage}`}
                  </Button>
                  {bookmarkList.length === 0 ? (
                    <p className="py-6 text-center text-[11.5px] reader-muted">
                      Chưa có dấu trang nào. Nhấn phím B để lưu trang yêu thích.
                    </p>
                  ) : (
                    bookmarkList.map((bm) => (
                      <div
                        key={bm.id}
                        className="flex items-center gap-2 rounded-xl border border-[var(--reader-line)] p-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            jumpToPage(bm.page)
                            if (isCompact) setPanelOpen(false)
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-[12px] font-medium">{bm.label}</p>
                          <p className="text-[10px] reader-muted">
                            Trang {bm.page} · {relativeTime(bm.createdAt)}
                          </p>
                        </button>
                        <IconButton
                          className="reader-btn h-7 w-7 text-red-500"
                          label="Xoá dấu trang"
                          onClick={async () => {
                            await db.bookmarks.delete(bm.id)
                            if (user) void syncBookMetaToCloud(book.id, user.uid).catch(() => undefined)
                          }}
                        >
                          <Trash2 size={13} />
                        </IconButton>
                      </div>
                    ))
                  )}
                </div>
              )}

              {panelTab === 'info' && (
                <div className="space-y-3 text-[12px]">
                  <div className="rounded-2xl border border-[var(--reader-line)] bg-[var(--reader-hover)]/40 p-3.5 space-y-1.5">
                    <p className="font-semibold text-[13.5px]">{activeBook.title}</p>
                    {activeBook.series && (
                      <p className="text-[11.5px] text-accent">
                        Bộ truyện: {activeBook.series}
                        {activeBook.seriesIndex ? ` #${activeBook.seriesIndex}` : ''}
                      </p>
                    )}
                    <p className="reader-muted">Tác giả / Hoạ sĩ: {activeBook.author}</p>
                    {activeBook.publisher && (
                      <p className="reader-muted">NXB: {activeBook.publisher}</p>
                    )}
                    <p className="reader-muted">
                      Định dạng: {fmtMeta.longLabel} ({archive.container.toUpperCase()}) ·{' '}
                      {formatNumber(totalPages)} trang · {formatBytes(activeBook.size)}
                    </p>
                    <p className="reader-muted">
                      Phát hiện trang đôi toàn khổ: {widePages.size} trang
                    </p>
                  </div>
                  {activeBook.description && (
                    <div className="rounded-2xl border border-[var(--reader-line)] p-3">
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] reader-muted">
                        Giới thiệu (ComicInfo.xml)
                      </p>
                      <p className="leading-relaxed reader-muted">{activeBook.description}</p>
                    </div>
                  )}
                  {activeBook.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {activeBook.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full border border-[var(--reader-line)] bg-[var(--reader-hover)] px-2.5 py-0.5 text-[10.5px]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {panelTab === 'ai' && (
                <AiPanelTab
                  bookId={book.id}
                  numPages={totalPages}
                  currentPage={currentPage}
                  agentContext={agentContext}
                  attachedSelection={null}
                  onClearAttachedSelection={() => undefined}
                  onConversationChanged={() => {
                    if (user) void syncBookMetaToCloud(book.id, user.uid).catch(() => undefined)
                  }}
                  onJumpPage={jumpToPage}
                  onSwitchToReflow={() => undefined}
                  translationLang={aiConfig.targetLang || 'Tiếng Việt'}
                  onTranslationLangChange={() => undefined}
                  translatedCount={0}
                  translationDisplay="original"
                  translationJob={null}
                  onTranslatePage={() => undefined}
                  onTranslateBook={() => undefined}
                  onTogglePauseTranslation={() => undefined}
                  onCancelTranslation={() => undefined}
                  onClearTranslations={() => undefined}
                  hidePdfTranslation
                />
              )}
            </div>
          </aside>
      </div>

      {/* Desktop Bottom Scrubber Bar (hidden on mobile where MobileReaderDock lives) */}
      <footer
        className={cn(
          'reader-surface z-30 hidden h-[44px] shrink-0 items-center gap-3 border-t px-5 transition-all duration-200 md:flex',
          immersive && 'absolute inset-x-0 bottom-0 border-t-0 shadow-[0_-18px_45px_-28px_rgba(0,0,0,0.55)]',
          immersive && !showChrome && 'pointer-events-none translate-y-full opacity-0',
        )}
      >
        <button
          type="button"
          onClick={stepVisualLeft}
          className="reader-btn h-7 w-7 shrink-0"
          aria-label={direction === 'rtl' ? 'Trang tiếp theo' : 'Trang trước'}
        >
          <ChevronLeft size={15} />
        </button>

        <input
          type="range"
          min={1}
          max={totalPages}
          value={currentPage}
          dir={direction}
          onChange={(e) => jumpToPage(Number(e.target.value))}
          aria-label="Thanh chuyển trang truyện"
          className="h-1.5 flex-1 cursor-pointer accent-[var(--accent)]"
        />

        {editingPage ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const parsed = Number.parseInt(pageInput, 10)
              if (Number.isFinite(parsed)) jumpToPage(parsed)
              setEditingPage(false)
            }}
          >
            <input
              type="number"
              min={1}
              max={totalPages}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => setEditingPage(false)}
              autoFocus
              className="reader-input h-7 w-16 rounded-lg px-2 text-center text-[11px] font-semibold tabular-nums outline-none"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setPageInput(String(currentPage))
              setEditingPage(true)
            }}
            className="shrink-0 rounded-full border border-[var(--reader-line)] px-2.5 py-1 text-[11px] font-semibold tabular-nums hover:bg-[var(--reader-hover)]"
            title="Nhấn để nhập số trang"
          >
            {currentPage} / {totalPages}
          </button>
        )}

        <button
          type="button"
          onClick={stepVisualRight}
          className="reader-btn h-7 w-7 shrink-0"
          aria-label={direction === 'rtl' ? 'Trang trước' : 'Trang tiếp theo'}
        >
          <ChevronRight size={15} />
        </button>
      </footer>

      {/* Comic / Manga Display & Filter Settings Modal */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Cài đặt đọc Truyện tranh / Manga"
        description="Tối ưu chế độ xem, hướng đọc RTL/LTR, trang đôi và bộ lọc hình ảnh."
        size="sm"
      >
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
              Chế độ xem
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'single', label: 'Trang đơn', icon: BookOpen },
                  { id: 'spread', label: 'Trang đôi thông minh', icon: Columns2 },
                  { id: 'panel', label: 'Từng khung tranh', icon: ScanSearch },
                  { id: 'webtoon', label: 'Cuộn Webtoon', icon: GalleryVerticalEnd },
                  { id: 'gallery', label: 'Lưới trang', icon: LayoutGrid },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (opt.id === 'panel') setPanelIndex(0)
                    updateComicPrefs({ viewMode: opt.id })
                  }}
                  className={cn(
                    'flex items-center gap-2 rounded-xl border px-3 py-2 text-[11.5px] font-medium transition',
                    comicPrefs.viewMode === opt.id
                      ? 'border-accent bg-accent-soft text-accent-text'
                      : 'border-line bg-surface-2/60 text-muted hover:text-ink',
                  )}
                >
                  <opt.icon size={14} />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                Chiều đọc (D)
              </p>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => setDirection('rtl')}
                  className={cn(
                    'h-8 rounded-lg border text-[11px] font-semibold',
                    direction === 'rtl'
                      ? 'border-accent bg-accent-soft text-accent-text'
                      : 'border-line bg-surface-2 text-muted',
                  )}
                >
                  Manga (RTL)
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('ltr')}
                  className={cn(
                    'h-8 rounded-lg border text-[11px] font-semibold',
                    direction === 'ltr'
                      ? 'border-accent bg-accent-soft text-accent-text'
                      : 'border-line bg-surface-2 text-muted',
                  )}
                >
                  Comic (LTR)
                </button>
              </div>
            </div>
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                Khớp khung ảnh
              </p>
              <select
                value={comicPrefs.fitMode}
                onChange={(e) => updateComicPrefs({ fitMode: e.target.value as ComicFitMode })}
                className="h-8 w-full rounded-lg border border-line bg-surface-2 px-2 text-[11.5px] text-ink outline-none"
              >
                <option value="contain">Vừa màn hình</option>
                <option value="height">Vừa chiều cao</option>
                <option value="width">Vừa chiều rộng</option>
                <option value="original">Kích thước gốc</option>
              </select>
            </div>
          </div>

          <label className="flex items-center justify-between rounded-xl border border-line bg-surface-2/50 px-3 py-2 text-[11.5px]">
            <span>Tách riêng trang bìa khi đọc 2 trang (O)</span>
            <input
              type="checkbox"
              checked={comicPrefs.offsetCover}
              onChange={(e) => updateComicPrefs({ offsetCover: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between rounded-xl border border-line bg-surface-2/50 px-3 py-2 text-[11.5px]">
              <span className="inline-flex items-center gap-1.5">
                <Crop size={13} className="text-muted" />
                Cắt viền trắng
              </span>
              <input
                type="checkbox"
                checked={comicPrefs.autoTrim}
                onChange={(e) => updateComicPrefs({ autoTrim: e.target.checked })}
                className="h-4 w-4 accent-[var(--accent)]"
              />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-line bg-surface-2/50 px-3 py-2 text-[11.5px]">
              <span className="inline-flex items-center gap-1.5">
                <ZoomIn size={13} className="text-muted" />
                Kính lúp (M)
              </span>
              <input
                type="checkbox"
                checked={comicPrefs.magnifier}
                onChange={(e) => {
                  updateComicPrefs({ magnifier: e.target.checked })
                  setLens(null)
                }}
                className="h-4 w-4 accent-[var(--accent)]"
              />
            </label>
          </div>

          <div className="space-y-2 rounded-2xl border border-line bg-surface-2/50 p-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                <Eye size={13} className="text-muted" />
                Lớp chữ Manga (.mokuro) & Dịch AI
              </span>
              <div className="flex items-center gap-2">
                {mokuroMap.size > 0 && (
                  <label className="inline-flex items-center gap-1 text-[11px] text-muted">
                    <input
                      type="checkbox"
                      checked={comicPrefs.showMokuro}
                      onChange={(e) => updateComicPrefs({ showMokuro: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                    Hiện chữ
                  </label>
                )}
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[10.5px] font-medium text-ink hover:border-accent/40">
                  <Upload size={11} />
                  Nạp .mokuro
                  <input
                    type="file"
                    accept=".mokuro,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (!file) return
                      void file.text().then((txt) => {
                        setExternalMokuroJson(txt)
                        updateComicPrefs({ showMokuro: true })
                        toast.success(`Đã nạp dữ liệu chữ từ ${file.name}`)
                      })
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button
                size="sm"
                variant="secondary"
                icon={<Languages size={13} />}
                onClick={() => {
                  setSettingsOpen(false)
                  void handleTranslateActivePage()
                }}
              >
                {translatingPage === currentPage ? 'Đang dịch…' : 'AI Dịch thoại trang hiện tại'}
              </Button>
              {aiBubblesByPage[currentPage - 1]?.length ? (
                <label className="inline-flex items-center gap-1 text-[11px] text-muted">
                  <input
                    type="checkbox"
                    checked={comicPrefs.showAiBubbles}
                    onChange={(e) => updateComicPrefs({ showAiBubbles: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                  Hiện bong bóng dịch
                </label>
              ) : null}
            </div>
          </div>

          {comicPrefs.viewMode === 'webtoon' && (
            <div className="space-y-2.5 rounded-2xl border border-line bg-surface-2/50 p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted">Tự động cuộn Webtoon</span>
                <div className="flex gap-1">
                  {[0, 1, 2, 3].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => {
                        updateComicPrefs({ autoScrollSpeed: spd })
                        setAutoScrollPlaying(spd > 0)
                      }}
                      className={cn(
                        'rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold',
                        comicPrefs.autoScrollSpeed === spd
                          ? 'border-accent bg-accent-soft text-accent-text'
                          : 'border-line bg-surface text-muted',
                      )}
                    >
                      {spd === 0 ? 'Tắt' : `${spd}×`}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-muted">
                  <span>Độ rộng dải Webtoon</span>
                  <span className="tabular-nums">{comicPrefs.webtoonWidth}px</span>
                </div>
                <input
                  type="range"
                  min={480}
                  max={1280}
                  step={20}
                  value={comicPrefs.webtoonWidth}
                  onChange={(e) => updateComicPrefs({ webtoonWidth: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </label>
              <label className="block space-y-1">
                <div className="flex justify-between text-[11px] text-muted">
                  <span>Khoảng cách giữa các trang</span>
                  <span className="tabular-nums">{comicPrefs.webtoonGap}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={4}
                  value={comicPrefs.webtoonGap}
                  onChange={(e) => updateComicPrefs({ webtoonGap: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </label>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
              Màu nền khung đọc
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {(Object.keys(BACKDROP_STYLES) as ComicBackdrop[]).map((key) => {
                const b = BACKDROP_STYLES[key]
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => updateComicPrefs({ backdrop: key })}
                    className={cn(
                      'rounded-xl border px-2 py-2 text-[10.5px] font-medium transition',
                      comicPrefs.backdrop === key
                        ? 'border-accent ring-1 ring-accent/40'
                        : 'border-line',
                    )}
                    style={{
                      background: b.bg,
                      color: b.tone === 'dark' ? '#e5e7eb' : '#18181b',
                    }}
                  >
                    {b.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2.5 rounded-2xl border border-line bg-surface-2/50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-ink">Bộ lọc ảnh scan</span>
              <button
                type="button"
                onClick={() =>
                  updateComicPrefs({
                    brightness: 1,
                    contrast: 1,
                    warmth: 0,
                    grayscale: false,
                    invert: false,
                  })
                }
                className="inline-flex items-center gap-1 text-[10.5px] text-accent hover:underline"
              >
                <RotateCcw size={11} /> Đặt lại
              </button>
            </div>
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-muted">
                <span>Độ sáng</span>
                <span className="tabular-nums">{Math.round(comicPrefs.brightness * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.3}
                step={0.05}
                value={comicPrefs.brightness}
                onChange={(e) => updateComicPrefs({ brightness: Number(e.target.value) })}
                className="w-full accent-[var(--accent)]"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-muted">
                <span>Độ tương phản (rõ nét bản scan)</span>
                <span className="tabular-nums">{Math.round(comicPrefs.contrast * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.5}
                step={0.05}
                value={comicPrefs.contrast}
                onChange={(e) => updateComicPrefs({ contrast: Number(e.target.value) })}
                className="w-full accent-[var(--accent)]"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-muted">
                <span>Ánh sáng ấm (dịu mắt ban đêm)</span>
                <span className="tabular-nums">
                  {comicPrefs.warmth === 0 ? 'Tắt' : `${Math.round(comicPrefs.warmth * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={comicPrefs.warmth}
                onChange={(e) => updateComicPrefs({ warmth: Number(e.target.value) })}
                className="w-full accent-[var(--accent)]"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                variant={comicPrefs.grayscale ? 'primary' : 'secondary'}
                onClick={() => updateComicPrefs({ grayscale: !comicPrefs.grayscale })}
              >
                Đen trắng
              </Button>
              <Button
                size="sm"
                variant={comicPrefs.invert ? 'primary' : 'secondary'}
                onClick={() => updateComicPrefs({ invert: !comicPrefs.invert })}
              >
                Đảo màu đêm
              </Button>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Minus size={12} />}
                  onClick={() => setZoom((z) => clamp(Math.round((z - 0.15) * 100) / 100, 0.5, 3))}
                />
                <span className="w-10 text-center text-[11px] tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Plus size={12} />}
                  onClick={() => setZoom((z) => clamp(Math.round((z + 0.15) * 100) / 100, 0.5, 3))}
                />
              </div>
            </div>
          </div>
        </div>
      </Modal>

      <ReaderShortcutsModal
        open={shortcutsOpen}
        mode="comic"
        onClose={() => setShortcutsOpen(false)}
      />

      <ShareBookModal book={shareOpen ? activeBook : null} onClose={() => setShareOpen(false)} />

      <DictionaryModal
        open={Boolean(dictLookup)}
        word={dictLookup?.word ?? ''}
        context={dictLookup?.context ?? ''}
        bookId={book.id}
        bookTitle={activeBook.title}
        page={currentPage}
        onClose={() => setDictLookup(null)}
      />
    </div>
  )
}

function ComicNavButtons({
  onLeft,
  onRight,
  direction,
}: {
  onLeft: () => void
  onRight: () => void
  direction: 'rtl' | 'ltr'
}) {
  return (
    <>
      <button
        type="button"
        aria-label={direction === 'rtl' ? 'Trang tiếp theo' : 'Trang trước'}
        onClick={(e) => {
          e.stopPropagation()
          onLeft()
        }}
        className="absolute inset-y-12 left-0 z-20 hidden w-12 items-center justify-start pl-2 opacity-0 transition hover:opacity-100 focus:opacity-100 md:flex"
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur">
          <ChevronLeft size={18} />
        </span>
      </button>
      <button
        type="button"
        aria-label={direction === 'rtl' ? 'Trang trước' : 'Trang tiếp theo'}
        onClick={(e) => {
          e.stopPropagation()
          onRight()
        }}
        className="absolute inset-y-12 right-0 z-20 hidden w-12 items-center justify-end pr-2 opacity-0 transition hover:opacity-100 focus:opacity-100 md:flex"
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur">
          <ChevronRight size={18} />
        </span>
      </button>
    </>
  )
}

function ComicMagnifierLens({ lens }: { lens: MagnifierLensState }) {
  const size = 180
  const zoomFactor = 2.4
  const topOffset = lens.isTouch ? lens.clientY - size - 24 : lens.clientY - size / 2
  const left = clamp(lens.clientX - size / 2, 8, Math.max(8, window.innerWidth - size - 8))
  const top = clamp(topOffset, 8, Math.max(8, window.innerHeight - size - 8))

  const bgW = lens.natW * zoomFactor
  const bgH = lens.natH * zoomFactor
  const bgX = size / 2 - lens.relX * bgW
  const bgY = size / 2 - lens.relY * bgH

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-50 rounded-full border-2 border-white/85 shadow-[0_14px_40px_rgba(0,0,0,0.65)] ring-1 ring-black/30"
      style={{
        width: size,
        height: size,
        left,
        top,
        backgroundColor: '#0c0d11',
        backgroundImage: `url("${lens.src}")`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${bgW}px ${bgH}px`,
        backgroundPosition: `${bgX}px ${bgY}px`,
      }}
    />
  )
}

function ComicPageOverlays({
  mokuroPage,
  aiBubbles,
  onLookupMokuro,
}: {
  mokuroPage?: MokuroPage
  aiBubbles?: TranslatedBubble[]
  onLookupMokuro?: (word: string) => void
}) {
  if (!mokuroPage && (!aiBubbles || aiBubbles.length === 0)) return null
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {mokuroPage &&
        mokuroPage.img_width > 0 &&
        mokuroPage.img_height > 0 &&
        mokuroPage.blocks.map((blk, i) => {
          const [x1, y1, x2, y2] = blk.box
          const left = (x1 / mokuroPage.img_width) * 100
          const top = (y1 / mokuroPage.img_height) * 100
          const width = ((x2 - x1) / mokuroPage.img_width) * 100
          const height = ((y2 - y1) / mokuroPage.img_height) * 100
          const text = blk.lines.join(' ').trim()
          if (!text) return null
          return (
            <button
              key={`mk-${i}`}
              type="button"
              title={`Tra từ: ${text}`}
              onClick={(e) => {
                e.stopPropagation()
                onLookupMokuro?.(text)
              }}
              className="pointer-events-auto absolute rounded border border-transparent text-transparent transition hover:border-amber-400/75 hover:bg-amber-400/15 focus:border-amber-400"
              style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
            >
              <span className="sr-only">{text}</span>
            </button>
          )
        })}

      {aiBubbles &&
        aiBubbles.map((b, i) => (
          <div
            key={`ai-b-${i}`}
            title={b.original || b.translation}
            className="pointer-events-auto absolute flex items-center justify-center rounded-xl border border-black/15 bg-white/92 p-1 text-center text-[11px] font-semibold leading-tight text-zinc-900 shadow-md backdrop-blur-xs"
            style={{
              left: `${b.x * 100}%`,
              top: `${b.y * 100}%`,
              width: `${b.w * 100}%`,
              minHeight: `${b.h * 100}%`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {b.translation}
          </div>
        ))}
    </div>
  )
}

function ComicGuidedPanelStage({
  archive,
  pageIndex,
  direction,
  panels,
  panelIndex,
  filterStyle,
  mokuroPage,
  aiBubbles,
  onLookupMokuro,
  onImageReady,
  onLeft,
  onRight,
  onCenterTap,
}: {
  archive: ComicArchiveDocument
  pageIndex: number
  direction: 'rtl' | 'ltr'
  panels: ComicPanelRect[]
  panelIndex: number
  filterStyle: CSSProperties
  mokuroPage?: MokuroPage
  aiBubbles?: TranslatedBubble[]
  onLookupMokuro?: (text: string) => void
  onImageReady: (index: number, img: HTMLImageElement) => void
  onLeft: () => void
  onRight: () => void
  onCenterTap: () => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [stageSize, setStageSize] = useState({ w: 800, h: 600 })
  const [natSize, setNatSize] = useState({ w: 800, h: 1200 })

  useEffect(() => {
    let cancelled = false
    void archive.getPageUrl(pageIndex).then((u) => {
      if (!cancelled) setUrl(u)
    })
    return () => {
      cancelled = true
    }
  }, [archive, pageIndex])

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const update = () => setStageSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  const panel = panels[clamp(panelIndex, 0, Math.max(0, panels.length - 1))] ?? {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  }

  // Compute exact panel camera transform inside stageSize
  const baseScale = Math.min(stageSize.w / Math.max(1, natSize.w), stageSize.h / Math.max(1, natSize.h))
  const imgW = natSize.w * baseScale
  const imgH = natSize.h * baseScale
  const pw = Math.max(10, panel.w * imgW)
  const ph = Math.max(10, panel.h * imgH)
  const zoomScale = clamp(Math.min(stageSize.w / pw, stageSize.h / ph) * 0.9, 1, 2.8)
  const cx = (panel.x + panel.w / 2) * imgW
  const cy = (panel.y + panel.h / 2) * imgH
  const tx = stageSize.w / 2 - cx * zoomScale
  const ty = stageSize.h / 2 - cy * zoomScale

  return (
    <div
      ref={stageRef}
      className="relative min-w-0 flex-1 overflow-hidden"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width)
        if (relX < 0.25) onLeft()
        else if (relX > 0.75) onRight()
        else onCenterTap()
      }}
    >
      {!url ? (
        <div className="flex h-full w-full items-center justify-center">
          <Spinner className="h-6 w-6" />
        </div>
      ) : (
        <div
          className="relative transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{
            width: imgW,
            height: imgH,
            transformOrigin: '0 0',
            transform: `translate3d(${tx}px, ${ty}px, 0) scale(${zoomScale})`,
          }}
        >
          <img
            src={url}
            alt={`Trang ${pageIndex + 1} khung ${panelIndex + 1}`}
            draggable={false}
            className="block h-full w-full select-none object-contain"
            style={filterStyle}
            onLoad={(e) => {
              setNatSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
              onImageReady(pageIndex, e.currentTarget)
            }}
          />
          <ComicPageOverlays
            mokuroPage={mokuroPage}
            aiBubbles={aiBubbles}
            onLookupMokuro={onLookupMokuro}
          />
        </div>
      )}
      {panels.length > 1 && (
        <span className="pointer-events-none absolute bottom-16 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-black/70 px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-white backdrop-blur md:bottom-3">
          Khung {panelIndex + 1} / {panels.length}
        </span>
      )}
      <ComicNavButtons onLeft={onLeft} onRight={onRight} direction={direction} />
    </div>
  )
}

function ComicPageImage({
  archive,
  pageIndex,
  fitMode,
  zoom,
  spreadHalf = false,
  immersive = false,
  filterStyle,
  trimBox = null,
  mokuroPage,
  aiBubbles,
  onLookupMokuro,
  onImageReady,
}: {
  archive: ComicArchiveDocument
  pageIndex: number
  fitMode: ComicFitMode
  zoom: number
  spreadHalf?: boolean
  immersive?: boolean
  filterStyle: CSSProperties
  trimBox?: ComicTrimBox | null
  mokuroPage?: MokuroPage
  aiBubbles?: TranslatedBubble[]
  onLookupMokuro?: (word: string) => void
  onImageReady: (index: number, img: HTMLImageElement) => void
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    void archive
      .getPageUrl(pageIndex)
      .then((res) => {
        if (!cancelled) {
          setError(false)
          setUrl(res)
        }
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [archive, pageIndex])

  if (error) {
    return (
      <div className="flex h-[60vh] w-[420px] max-w-full flex-col items-center justify-center rounded-2xl border border-white/10 bg-black/30 p-6 text-center text-[12px] text-white/70">
        Không thể giải mã hình ảnh trang {pageIndex + 1}
      </div>
    )
  }

  if (!url) {
    return (
      <div className="flex h-[65vh] w-[420px] max-w-full items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    )
  }

  const maxH = immersive ? 'max-h-dvh' : 'max-h-[calc(100dvh-104px)]'
  const fullH = immersive ? 'h-dvh' : 'h-[calc(100dvh-104px)]'
  const sizeClass = spreadHalf
    ? `${maxH} max-w-[49vw] w-auto h-auto object-contain`
    : fitMode === 'height'
      ? `${fullH} w-auto max-w-none object-contain`
      : fitMode === 'width'
        ? 'w-full max-w-[1100px] h-auto'
        : fitMode === 'original'
          ? 'max-w-none h-auto'
          : `${maxH} max-w-full w-auto h-auto object-contain`

  const trimClip = trimBox
    ? `inset(${(trimBox.top * 100).toFixed(2)}% ${(trimBox.right * 100).toFixed(2)}% ${(trimBox.bottom * 100).toFixed(2)}% ${(trimBox.left * 100).toFixed(2)}%)`
    : undefined
  const trimBoost = trimBox
    ? Math.min(1.28, 1 / Math.max(0.68, 1 - Math.max(trimBox.left + trimBox.right, trimBox.top + trimBox.bottom)))
    : 1
  const totalScale = zoom * trimBoost

  return (
    <div
      className="relative inline-block transition-transform duration-150"
      style={{
        transform: totalScale !== 1 ? `scale(${totalScale})` : undefined,
        transformOrigin: 'center center',
      }}
    >
      <img
        src={url}
        alt={`Trang ${pageIndex + 1}`}
        draggable={false}
        decoding="async"
        onLoad={(e) => onImageReady(pageIndex, e.currentTarget)}
        className={cn('block', sizeClass)}
        style={{
          ...filterStyle,
          clipPath: trimClip,
        }}
      />
      <ComicPageOverlays
        mokuroPage={mokuroPage}
        aiBubbles={aiBubbles}
        onLookupMokuro={onLookupMokuro}
      />
    </div>
  )
}

function WebtoonPageItem({
  archive,
  pageIndex,
  filterStyle,
  trimBox = null,
  onVisible,
  onImageReady,
}: {
  archive: ComicArchiveDocument
  pageIndex: number
  filterStyle: CSSProperties
  trimBox?: ComicTrimBox | null
  onVisible: (oneBasedPage: number) => void
  onImageReady: (index: number, img: HTMLImageElement) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [shouldLoad, setShouldLoad] = useState(pageIndex < 5)
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const loadObs = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true)
        }
      },
      { rootMargin: '900px 0px' },
    )
    const activeObs = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onVisible(pageIndex + 1)
        }
      },
      { threshold: 0.45 },
    )
    loadObs.observe(el)
    activeObs.observe(el)
    return () => {
      loadObs.disconnect()
      activeObs.disconnect()
    }
  }, [onVisible, pageIndex])

  useEffect(() => {
    if (!shouldLoad) return
    let cancelled = false
    void archive
      .getPageUrl(pageIndex)
      .then((res) => {
        if (!cancelled) setUrl(res)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [archive, pageIndex, shouldLoad])

  const trimClip = trimBox
    ? `inset(${(trimBox.top * 100).toFixed(2)}% ${(trimBox.right * 100).toFixed(2)}% ${(trimBox.bottom * 100).toFixed(2)}% ${(trimBox.left * 100).toFixed(2)}%)`
    : undefined

  return (
    <div ref={ref} data-comic-page={pageIndex + 1} className="w-full">
      {url ? (
        <img
          src={url}
          alt={`Trang ${pageIndex + 1}`}
          draggable={false}
          decoding="async"
          loading="lazy"
          onLoad={(e) => onImageReady(pageIndex, e.currentTarget)}
          className="block h-auto w-full"
          style={{
            ...filterStyle,
            clipPath: trimClip,
          }}
        />
      ) : (
        <div className="flex min-h-[60vh] w-full items-center justify-center bg-black/15">
          <Spinner className="h-5 w-5" />
        </div>
      )}
    </div>
  )
}

function GalleryThumbCard({
  archive,
  pageIndex,
  active,
  onSelect,
}: {
  archive: ComicArchiveDocument
  pageIndex: number
  active: boolean
  onSelect: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(pageIndex < 12)
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || visible) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          obs.disconnect()
        }
      },
      { rootMargin: '300px 0px' },
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    void archive
      .getPageUrl(pageIndex)
      .then((res) => {
        if (!cancelled) setUrl(res)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [archive, pageIndex, visible])

  return (
    <button
      ref={ref}
      type="button"
      onClick={onSelect}
      className={cn(
        'group relative overflow-hidden rounded-xl border bg-black/25 text-left transition',
        active
          ? 'border-accent ring-2 ring-accent/50'
          : 'border-white/10 hover:border-white/30',
      )}
    >
      <div className="aspect-[2/3] w-full overflow-hidden">
        {url ? (
          <img
            src={url}
            alt={`Trang ${pageIndex + 1}`}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Spinner className="h-4 w-4" />
          </div>
        )}
      </div>
      <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-white backdrop-blur">
        {pageIndex + 1}
      </span>
    </button>
  )
}
