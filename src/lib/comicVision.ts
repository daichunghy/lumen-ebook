import { chatCompletion } from '@/lib/aiClient'
import type { AiConfig } from '@/lib/aiConfig'

export interface ComicTrimBox {
  top: number
  right: number
  bottom: number
  left: number
}

export interface ComicPanelRect {
  /** Normalized 0..1 coordinates relative to rendered image width & height. */
  x: number
  y: number
  w: number
  h: number
}

export interface MokuroBlock {
  box: [number, number, number, number]
  vertical?: boolean
  lines: string[]
  fontSize?: number
}

export interface MokuroPage {
  version?: string
  img_width: number
  img_height: number
  img_path?: string
  blocks: MokuroBlock[]
}

export interface TranslatedBubble {
  /** Normalized 0..1 coordinates relative to image dimensions. */
  x: number
  y: number
  w: number
  h: number
  original: string
  translation: string
}

/**
 * Computes conservative scanner margin crop percentages (0..0.22 per edge) using offscreen canvas.
 */
export function detectImageTrimBox(img: HTMLImageElement): ComicTrimBox | null {
  const natW = img.naturalWidth
  const natH = img.naturalHeight
  if (!natW || !natH) return null

  const targetW = Math.min(280, natW)
  const targetH = Math.max(1, Math.round((natH / natW) * targetW))
  const canvas = document.createElement('canvas')
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

  ctx.drawImage(img, 0, 0, targetW, targetH)
  const { data } = ctx.getImageData(0, 0, targetW, targetH)

  // Sample border corners to determine whether margins are light (paper/white) or dark (black scan).
  const cornerIdx = (x: number, y: number) => (y * targetW + x) * 4
  const samples = [
    cornerIdx(1, 1),
    cornerIdx(targetW - 2, 1),
    cornerIdx(1, targetH - 2),
    cornerIdx(targetW - 2, targetH - 2),
  ]
  const meanCornerLum =
    samples.reduce((acc, idx) => acc + (data[idx] + data[idx + 1] + data[idx + 2]) / 3, 0) /
    samples.length
  const isLightMargin = meanCornerLum > 180
  const isDarkMargin = meanCornerLum < 45
  if (!isLightMargin && !isDarkMargin) return null

  const isBgPixel = (x: number, y: number) => {
    const i = (y * targetW + x) * 4
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    const sat = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2])
    if (sat > 35) return false
    return isLightMargin ? lum >= 232 : lum <= 28
  }

  const maxTrimX = Math.floor(targetW * 0.2)
  const maxTrimY = Math.floor(targetH * 0.2)
  const rowBlank = (y: number) => {
    let nonBg = 0
    const step = 2
    const limit = Math.floor((targetW / step) * 0.025)
    for (let x = 0; x < targetW; x += step) {
      if (!isBgPixel(x, y)) {
        nonBg += 1
        if (nonBg > limit) return false
      }
    }
    return true
  }
  const colBlank = (x: number) => {
    let nonBg = 0
    const step = 2
    const limit = Math.floor((targetH / step) * 0.025)
    for (let y = 0; y < targetH; y += step) {
      if (!isBgPixel(x, y)) {
        nonBg += 1
        if (nonBg > limit) return false
      }
    }
    return true
  }

  let top = 0
  while (top < maxTrimY && rowBlank(top)) top += 1
  let bottom = 0
  while (bottom < maxTrimY && rowBlank(targetH - 1 - bottom)) bottom += 1
  let left = 0
  while (left < maxTrimX && colBlank(left)) left += 1
  let right = 0
  while (right < maxTrimX && colBlank(targetW - 1 - right)) right += 1

  const box = {
    top: Math.max(0, (top - 2) / targetH),
    right: Math.max(0, (right - 2) / targetW),
    bottom: Math.max(0, (bottom - 2) / targetH),
    left: Math.max(0, (left - 2) / targetW),
  }
  if (box.top + box.right + box.bottom + box.left < 0.03) return null
  return box
}

/**
 * Recursive XY-cut comic/manga panel detector (adapted from Kumiko gutter-detection algorithm).
 * Detects white or black gutters cleanly and sorts panels by reading direction (RTL Manga vs LTR Comic).
 */
export function detectComicPanels(
  img: HTMLImageElement,
  direction: 'rtl' | 'ltr',
): ComicPanelRect[] {
  const natW = img.naturalWidth
  const natH = img.naturalHeight
  if (!natW || !natH) return [{ x: 0, y: 0, w: 1, h: 1 }]

  const W = Math.min(360, natW)
  const H = Math.max(1, Math.round((natH / natW) * W))
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return [{ x: 0, y: 0, w: 1, h: 1 }]

  ctx.drawImage(img, 0, 0, W, H)
  const { data } = ctx.getImageData(0, 0, W, H)

  // Determine dominant gutter polarity (bright white vs black) from outer perimeter
  let lightCount = 0
  let totalPerim = 0
  for (let x = 0; x < W; x += 2) {
    for (const y of [1, H - 2]) {
      const i = (y * W + x) * 4
      if (data[i] > 215 && data[i + 1] > 215 && data[i + 2] > 215) lightCount += 1
      totalPerim += 1
    }
  }
  const darkGutter = lightCount < totalPerim * 0.4

  const isInk = new Uint8Array(W * H)
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      isInk[y * W + x] = darkGutter ? (lum > 42 ? 1 : 0) : lum < 228 ? 1 : 0
    }
  }

  const trimRegion = (x0: number, y0: number, x1: number, y1: number) => {
    let lx0 = x0
    let lx1 = x1
    let ly0 = y0
    let ly1 = y1
    const rowHasInk = (y: number) => {
      let count = 0
      const thresh = Math.max(2, Math.floor((lx1 - lx0) * 0.02))
      for (let x = lx0; x < lx1; x += 1) {
        if (isInk[y * W + x]) {
          count += 1
          if (count >= thresh) return true
        }
      }
      return false
    }
    const colHasInk = (x: number) => {
      let count = 0
      const thresh = Math.max(2, Math.floor((ly1 - ly0) * 0.02))
      for (let y = ly0; y < ly1; y += 1) {
        if (isInk[y * W + x]) {
          count += 1
          if (count >= thresh) return true
        }
      }
      return false
    }
    while (ly0 < ly1 - 8 && !rowHasInk(ly0)) ly0 += 1
    while (ly1 > ly0 + 8 && !rowHasInk(ly1 - 1)) ly1 -= 1
    while (lx0 < lx1 - 8 && !colHasInk(lx0)) lx0 += 1
    while (lx1 > lx0 + 8 && !colHasInk(lx1 - 1)) lx1 -= 1
    return [lx0, ly0, lx1, ly1] as const
  }

  const minPanelW = Math.max(28, Math.floor(W * 0.16))
  const minPanelH = Math.max(28, Math.floor(H * 0.12))
  const minGutter = 3
  const rawBoxes: [number, number, number, number][] = []

  const splitBox = (rx0: number, ry0: number, rx1: number, ry1: number, depth: number) => {
    const [x0, y0, x1, y1] = trimRegion(rx0, ry0, rx1, ry1)
    if (x1 - x0 < minPanelW || y1 - y0 < minPanelH) return
    if (depth >= 6) {
      rawBoxes.push([x0, y0, x1, y1])
      return
    }

    // 1. Try horizontal gutter split first (creates reading rows)
    const hGaps: [number, number][] = []
    let gapStart = -1
    const hNoiseThresh = Math.max(2, Math.floor((x1 - x0) * 0.015))
    for (let y = y0 + minPanelH; y <= y1 - minPanelH; y += 1) {
      let ink = 0
      for (let x = x0; x < x1; x += 1) {
        if (isInk[y * W + x]) ink += 1
      }
      if (ink <= hNoiseThresh) {
        if (gapStart === -1) gapStart = y
      } else if (gapStart !== -1) {
        if (y - gapStart >= minGutter) hGaps.push([gapStart, y])
        gapStart = -1
      }
    }
    if (gapStart !== -1 && y1 - gapStart >= minGutter) hGaps.push([gapStart, y1])

    if (hGaps.length > 0) {
      let cursor = y0
      for (const [gs, ge] of hGaps) {
        if (gs - cursor >= minPanelH) splitBox(x0, cursor, x1, gs, depth + 1)
        cursor = ge
      }
      if (y1 - cursor >= minPanelH) splitBox(x0, cursor, x1, y1, depth + 1)
      return
    }

    // 2. Try vertical gutter split inside this row
    const vGaps: [number, number][] = []
    gapStart = -1
    const vNoiseThresh = Math.max(2, Math.floor((y1 - y0) * 0.015))
    for (let x = x0 + minPanelW; x <= x1 - minPanelW; x += 1) {
      let ink = 0
      for (let y = y0; y < y1; y += 1) {
        if (isInk[y * W + x]) ink += 1
      }
      if (ink <= vNoiseThresh) {
        if (gapStart === -1) gapStart = x
      } else if (gapStart !== -1) {
        if (x - gapStart >= minGutter) vGaps.push([gapStart, x])
        gapStart = -1
      }
    }
    if (gapStart !== -1 && x1 - gapStart >= minGutter) vGaps.push([gapStart, x1])

    if (vGaps.length > 0) {
      const cols: [number, number][] = []
      let cursor = x0
      for (const [gs, ge] of vGaps) {
        if (gs - cursor >= minPanelW) cols.push([cursor, gs])
        cursor = ge
      }
      if (x1 - cursor >= minPanelW) cols.push([cursor, x1])
      if (direction === 'rtl') cols.reverse()
      for (const [cx0, cx1] of cols) {
        splitBox(cx0, y0, cx1, y1, depth + 1)
      }
      return
    }

    rawBoxes.push([x0, y0, x1, y1])
  }

  splitBox(0, 0, W, H, 0)

  if (rawBoxes.length === 0) {
    return [{ x: 0, y: 0, w: 1, h: 1 }]
  }

  const pad = 4
  return rawBoxes.map(([x0, y0, x1, y1]) => {
    const px0 = Math.max(0, x0 - pad)
    const py0 = Math.max(0, y0 - pad)
    const px1 = Math.min(W, x1 + pad)
    const py1 = Math.min(H, y1 + pad)
    return {
      x: px0 / W,
      y: py0 / H,
      w: (px1 - px0) / W,
      h: (py1 - py0) / H,
    }
  })
}

export function parseMokuroJson(rawJson: string): Map<string, MokuroPage> {
  const map = new Map<string, MokuroPage>()
  try {
    const parsed = JSON.parse(rawJson) as {
      pages?: MokuroPage[]
    }
    const list = Array.isArray(parsed?.pages) ? parsed.pages : []
    list.forEach((page, idx) => {
      if (!page || !Array.isArray(page.blocks)) return
      const cleanPath = (page.img_path || '').replace(/\\/g, '/').toLowerCase()
      if (cleanPath) {
        map.set(cleanPath, page)
        const base = cleanPath.split('/').pop()
        if (base) map.set(base, page)
      }
      map.set(`#${idx}`, page)
    })
  } catch {
    // ignore invalid mokuro json
  }
  return map
}

export function lookupMokuroPage(
  map: Map<string, MokuroPage>,
  pageName: string,
  zeroBasedIndex: number,
): MokuroPage | undefined {
  const clean = pageName.replace(/\\/g, '/').toLowerCase()
  const base = clean.split('/').pop() ?? ''
  return map.get(clean) ?? (base ? map.get(base) : undefined) ?? map.get(`#${zeroBasedIndex}`)
}

function imageElementToJpegDataUrl(img: HTMLImageElement, maxDim = 1280): string {
  const natW = img.naturalWidth || 800
  const natH = img.naturalHeight || 1200
  const scale = Math.min(1, maxDim / Math.max(natW, natH))
  const w = Math.max(1, Math.round(natW * scale))
  const h = Math.max(1, Math.round(natH * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Không thể chụp trang ảnh cho AI Vision.')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  return canvas.toDataURL('image/jpeg', 0.85)
}

/**
 * Uses any configured Vision-capable LLM (Gemini / GPT-4o / OpenRouter / Ollama Vision)
 * to detect speech bubbles & captions on the active comic page and return translated overlays.
 */
export async function translateComicPageWithAi(
  config: AiConfig,
  img: HTMLImageElement,
  targetLang: string,
  direction: 'rtl' | 'ltr',
): Promise<TranslatedBubble[]> {
  const dataUrl = imageElementToJpegDataUrl(img, 1280)
  const orderHint = direction === 'rtl' ? 'từ phải sang trái, trên xuống dưới' : 'từ trái sang phải, trên xuống dưới'
  const prompt = `Hãy tìm tất cả bong bóng thoại, hộp dẫn truyện và chữ hiệu ứng quan trọng trong trang truyện tranh này (${orderHint}), đọc nguyên văn và dịch tự nhiên sang ${targetLang}.
Trả về DUY NHẤT một mảng JSON hợp lệ theo mẫu:
[{"box":[ymin,xmin,ymax,xmax],"original":"nguyên văn","translation":"bản dịch tự nhiên"}]
Trong đó ymin, xmin, ymax, xmax là số nguyên chuẩn hoá từ 0 đến 1000 tính theo toàn khung ảnh.`

  const result = await chatCompletion(
    config,
    [
      {
        role: 'system',
        content:
          'Bạn là chuyên gia biên dịch Manga/Comic. Luôn trả lời đúng định dạng JSON Array thuần, không bọc markdown nếu có thể.',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
        ],
      },
    ],
    { stream: false, jsonMode: true, temperature: 0.25 },
  )

  const raw = result.content.trim()
  const jsonText = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    const start = jsonText.indexOf('[')
    const end = jsonText.lastIndexOf(']')
    if (start >= 0 && end > start) {
      parsed = JSON.parse(jsonText.slice(start, end + 1))
    } else {
      throw new Error('AI chưa trả về danh sách tọa độ lời thoại hợp lệ (hãy dùng model có Vision như Gemini / GPT-4o).')
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown[] }).items)
      ? (parsed as { items: unknown[] }).items
      : []

  const bubbles: TranslatedBubble[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as { box?: unknown; original?: unknown; translation?: unknown }
    if (!Array.isArray(rec.box) || rec.box.length < 4) continue
    const [ymin, xmin, ymax, xmax] = rec.box.map(Number)
    if (![ymin, xmin, ymax, xmax].every(Number.isFinite)) continue
    const trans = typeof rec.translation === 'string' ? rec.translation.trim() : ''
    if (!trans) continue
    const x = Math.max(0, Math.min(0.95, xmin / 1000))
    const y = Math.max(0, Math.min(0.95, ymin / 1000))
    const w = Math.max(0.08, Math.min(1 - x, (xmax - xmin) / 1000))
    const h = Math.max(0.05, Math.min(1 - y, (ymax - ymin) / 1000))
    bubbles.push({
      x,
      y,
      w,
      h,
      original: typeof rec.original === 'string' ? rec.original.trim() : '',
      translation: trans,
    })
  }
  return bubbles
}
