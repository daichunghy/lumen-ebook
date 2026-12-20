import type { ComicArchiveDocument, ComicPageEntry } from '@/lib/comic'
import { renderImageBlobToCover, titleFromBookFileName } from '@/lib/formats'
import type { TocItem } from '@/lib/types'
import { uid } from '@/lib/utils'

interface DjVuPageLike {
  init: () => DjVuPageLike
  getWidth: () => number
  getHeight: () => number
  getImageData: (rotate?: boolean) => ImageData
  reset: () => void
}

interface DjVuBookmarkLike {
  description?: string
  url?: string
  children?: DjVuBookmarkLike[]
}

interface DjVuDocumentLike {
  getPagesQuantity: () => number
  getContents: () => DjVuBookmarkLike[] | null
  getPageNumberByUrl: (url: string) => number | null
  getPage: (oneBasedNumber: number) => Promise<DjVuPageLike>
}

interface DjVuDocumentCtor {
  new (buffer: ArrayBuffer): DjVuDocumentLike
}

async function loadDjVuDocumentCtor(): Promise<DjVuDocumentCtor> {
  // @ts-expect-error Untyped pure-ESM source inside djvujs-dist
  const mod = await import('djvujs-dist/library/src/DjVuDocument.js')
  return (mod.default ?? mod) as DjVuDocumentCtor
}

function imageDataToBlob(imageData: ImageData): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, imageData.width)
  canvas.height = Math.max(1, imageData.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return Promise.reject(new Error('Không thể khởi tạo Canvas cho DjVu.'))
  ctx.putImageData(imageData, 0, 0)
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Không thể xuất ảnh trang DjVu.'))),
      'image/webp',
      0.88,
    )
  })
}

function mapDjVuBookmarks(
  doc: DjVuDocumentLike,
  items: DjVuBookmarkLike[] | null | undefined,
  depth = 0,
): TocItem[] {
  if (!items || items.length === 0) return []
  return items.map((item) => {
    const pageNum = item.url ? doc.getPageNumberByUrl(item.url) : null
    return {
      id: uid(),
      title: item.description?.trim() || (pageNum ? `Trang ${pageNum}` : 'Mục lục'),
      page: pageNum ?? null,
      depth,
      children: mapDjVuBookmarks(doc, item.children, depth + 1),
    }
  })
}

export async function extractDjVuInfo(file: File) {
  const DjVuDocument = await loadDjVuDocumentCtor()
  const buffer = await file.arrayBuffer()
  const doc = new DjVuDocument(buffer)
  const totalPages = Math.max(1, doc.getPagesQuantity())

  let coverBlob: Blob | null = null
  try {
    const first = await doc.getPage(1)
    const imgData = first.getImageData(true)
    coverBlob = await imageDataToBlob(imgData)
    first.reset()
  } catch {
    coverBlob = null
  }

  const title = titleFromBookFileName(file.name)
  const { cover, accent } = await renderImageBlobToCover(coverBlob, title)

  return {
    format: 'djvu' as const,
    title,
    author: 'Không rõ tác giả',
    publisher: null,
    description: null,
    series: null,
    seriesIndex: null,
    subject: 'DjVu',
    language: null,
    pageCount: totalPages,
    cover,
    accent,
    tags: ['DjVu'],
    comicMeta: {
      isManga: false,
      readingDirection: 'ltr' as const,
      blackAndWhite: false,
      frontCoverIndex: 0,
    },
  }
}

export async function openDjVuArchive(
  blob: Blob,
  fileName: string,
): Promise<ComicArchiveDocument> {
  const DjVuDocument = await loadDjVuDocumentCtor()
  const buffer = await blob.arrayBuffer()
  const doc = new DjVuDocument(buffer)
  const totalPages = Math.max(1, doc.getPagesQuantity())
  const toc = mapDjVuBookmarks(doc, doc.getContents())

  const pages: ComicPageEntry[] = Array.from({ length: totalPages }, (_, index) => ({
    index,
    name: `${fileName} — Trang ${index + 1}`,
    mimeType: 'image/webp',
    size: 0,
  }))

  const blobCache = new Map<number, Blob>()
  const urlCache = new Map<number, string>()
  const inflight = new Map<number, Promise<Blob>>()
  const CACHE_LIMIT = 18

  const evictIfNeeded = () => {
    while (urlCache.size > CACHE_LIMIT) {
      const oldestKey = urlCache.keys().next().value
      if (oldestKey === undefined) break
      const oldUrl = urlCache.get(oldestKey)
      urlCache.delete(oldestKey)
      blobCache.delete(oldestKey)
      if (oldUrl) URL.revokeObjectURL(oldUrl)
    }
  }

  const loadPageBlob = async (index: number): Promise<Blob> => {
    const safeIdx = Math.max(0, Math.min(totalPages - 1, index))
    const cachedBlob = blobCache.get(safeIdx)
    if (cachedBlob) return cachedBlob

    const pending = inflight.get(safeIdx)
    if (pending) return pending

    const task = (async () => {
      const pageObj = await doc.getPage(safeIdx + 1)
      const imgData = pageObj.getImageData(true)
      const pageBlob = await imageDataToBlob(imgData)
      pageObj.reset()
      pages[safeIdx].size = pageBlob.size
      blobCache.set(safeIdx, pageBlob)
      return pageBlob
    })().finally(() => {
      inflight.delete(safeIdx)
    })

    inflight.set(safeIdx, task)
    return task
  }

  const getPageUrl = async (index: number): Promise<string> => {
    const safeIdx = Math.max(0, Math.min(totalPages - 1, index))
    const existing = urlCache.get(safeIdx)
    if (existing) {
      urlCache.delete(safeIdx)
      urlCache.set(safeIdx, existing)
      return existing
    }
    const pageBlob = await loadPageBlob(safeIdx)
    const url = URL.createObjectURL(pageBlob)
    urlCache.set(safeIdx, url)
    evictIfNeeded()
    return url
  }

  return {
    container: 'djvu',
    pages,
    metadata: null,
    toc,
    loadPageBlob,
    getPageUrl,
    preloadAround: (center: number, radiusBefore = 1, radiusAfter = 2) => {
      const start = Math.max(0, center - radiusBefore)
      const end = Math.min(totalPages - 1, center + radiusAfter)
      for (let i = start; i <= end; i += 1) {
        if (!urlCache.has(i) && !inflight.has(i)) {
          void getPageUrl(i).catch(() => undefined)
        }
      }
    },
    destroy: () => {
      for (const u of urlCache.values()) URL.revokeObjectURL(u)
      urlCache.clear()
      blobCache.clear()
      inflight.clear()
    },
  }
}
