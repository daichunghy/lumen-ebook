import type { PDFDocumentProxy } from 'pdfjs-dist'
import { db } from '@/lib/db'
import { RENDER_PRIORITY, schedulePdfTask } from '@/lib/pdfScheduler'
import type { OcrPageRecord } from '@/lib/types'

let workerPromise: Promise<import('tesseract.js').Worker> | null = null
let activeLang = 'vie+eng'
let activeProgressCb: ((pct: number) => void) | null = null

async function getOcrWorker(lang: string, onProgress?: (pct: number) => void) {
  activeProgressCb = onProgress ?? null
  if (workerPromise && activeLang === lang) {
    return workerPromise
  }
  if (workerPromise) {
    const old = await workerPromise.catch(() => null)
    await old?.terminate().catch(() => undefined)
    workerPromise = null
  }
  activeLang = lang
  workerPromise = (async () => {
    const Tesseract = await import('tesseract.js')
    const worker = await Tesseract.createWorker(lang, 1, {
      logger: (msg) => {
        if (typeof msg.progress === 'number' && msg.status === 'recognizing text') {
          activeProgressCb?.(Math.round(msg.progress * 100))
        }
      },
    })
    return worker
  })()
  return workerPromise
}

export async function terminateOcrWorker(): Promise<void> {
  if (!workerPromise) return
  const worker = await workerPromise.catch(() => null)
  workerPromise = null
  await worker?.terminate().catch(() => undefined)
}

export async function getCachedOcrPage(
  bookId: string,
  pageNumber: number,
): Promise<OcrPageRecord | undefined> {
  return db.ocrPages.get(`${bookId}:${pageNumber}`)
}

export async function getCachedOcrPagesMap(bookId: string): Promise<Map<number, string>> {
  const rows = await db.ocrPages.where('bookId').equals(bookId).toArray()
  const map = new Map<number, string>()
  for (const row of rows) {
    map.set(row.page, row.text)
  }
  return map
}

/**
 * Renders a PDF page to an offscreen canvas (2.0x) and extracts Vietnamese + English text
 * completely inside the browser via Tesseract.js, caching the result locally in IndexedDB.
 */
export async function ocrPdfPage(
  doc: PDFDocumentProxy,
  bookId: string,
  pageNumber: number,
  options: {
    lang?: string
    force?: boolean
    onProgress?: (percent: number) => void
  } = {},
): Promise<OcrPageRecord> {
  const lang = options.lang || 'vie+eng'
  const recordId = `${bookId}:${pageNumber}`
  if (!options.force) {
    const existing = await db.ocrPages.get(recordId)
    if (existing && existing.text.trim().length > 0) {
      return existing
    }
  }

  options.onProgress?.(5)
  const canvas = document.createElement('canvas')
  try {
    await schedulePdfTask(async () => {
      const page = await doc.getPage(pageNumber)
      try {
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(2.2, Math.max(1.5, 1600 / Math.max(1, base.width)))
        canvas.width = Math.max(1, Math.floor(base.width * scale))
        canvas.height = Math.max(1, Math.floor(base.height * scale))
        await page.render({
          canvas,
          viewport: base,
          intent: 'display',
          background: '#ffffff',
          transform: [scale, 0, 0, scale, 0, 0],
        }).promise
      } finally {
        page.cleanup()
      }
    }, RENDER_PRIORITY.VISIBLE)

    const worker = await getOcrWorker(lang, options.onProgress)
    const result = await worker.recognize(canvas)
    const text = (result.data.text || '').replace(/\n{3,}/g, '\n\n').trim()

    const record: OcrPageRecord = {
      id: recordId,
      bookId,
      page: pageNumber,
      lang,
      text,
      updatedAt: Date.now(),
    }
    await db.ocrPages.put(record)
    options.onProgress?.(100)
    return record
  } finally {
    canvas.width = 1
    canvas.height = 1
    activeProgressCb = null
  }
}
