import { chatCompletion } from '@/lib/aiClient'
import type { AiConfig } from '@/lib/aiConfig'
import type { PdfAgentContext } from '@/lib/aiPdfAgent'
import { db } from '@/lib/db'
import { clamp } from '@/lib/utils'

export interface XrayCharacter {
  name: string
  role: string
  description: string
  firstPage?: number
}

export interface XrayPlace {
  name: string
  description: string
}

export interface XrayTerm {
  term: string
  definition: string
}

export interface XrayTimelineItem {
  page?: number
  event: string
}

export interface XrayData {
  upToPage: number
  summary: string
  characters: XrayCharacter[]
  places: XrayPlace[]
  terms: XrayTerm[]
  timeline: XrayTimelineItem[]
}

export interface MindmapNode {
  label: string
  note?: string
  children?: MindmapNode[]
}

function stripJsonFences(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
}

function parseJsonObject<T>(raw: string): T {
  const cleaned = stripJsonFences(raw)
  try {
    return JSON.parse(cleaned) as T
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T
    }
    throw new Error('AI chưa trả về cấu trúc JSON hợp lệ.')
  }
}

async function sampleBookTextUpTo(
  ctx: PdfAgentContext,
  upToPage: number,
  maxChars = 14_000,
): Promise<string> {
  const limitPage = clamp(upToPage, 1, Math.max(1, ctx.numPages))
  // Always sample strictly within 1..limitPage to prevent any spoiler beyond current reading position.
  const maxPagesToSample = Math.min(10, limitPage)
  const chosen = new Set<number>()
  if (limitPage <= maxPagesToSample) {
    for (let p = 1; p <= limitPage; p += 1) chosen.add(p)
  } else {
    chosen.add(1)
    chosen.add(limitPage)
    if (limitPage > 2) chosen.add(limitPage - 1)
    const step = (limitPage - 1) / (maxPagesToSample - 1)
    for (let i = 1; i < maxPagesToSample - 1; i += 1) {
      chosen.add(clamp(Math.round(1 + i * step), 1, limitPage))
    }
  }

  const ordered = Array.from(chosen).sort((a, b) => a - b)
  const parts: string[] = []
  let total = 0
  for (const p of ordered) {
    const raw = (await ctx.getPageText(p)).trim()
    if (!raw) continue
    const slice = raw.slice(0, 1800)
    parts.push(`[Trang ${p}]\n${slice}`)
    total += slice.length
    if (total >= maxChars) break
  }
  return parts.join('\n\n')
}

export async function loadCachedXray(bookId: string): Promise<XrayData | null> {
  const rec = await db.xrayCache.get(`${bookId}:xray`)
  if (!rec) return null
  try {
    return JSON.parse(rec.dataJson) as XrayData
  } catch {
    return null
  }
}

export async function loadCachedMindmap(bookId: string): Promise<{ page: number; root: MindmapNode } | null> {
  const rec = await db.xrayCache.get(`${bookId}:mindmap`)
  if (!rec) return null
  try {
    return { page: rec.upToPage, root: JSON.parse(rec.dataJson) as MindmapNode }
  } catch {
    return null
  }
}

export async function generateBookXray(
  config: AiConfig,
  ctx: PdfAgentContext,
  upToPage: number,
  signal?: AbortSignal,
): Promise<XrayData> {
  const safeLimit = clamp(upToPage, 1, Math.max(1, ctx.numPages))
  const textSample = await sampleBookTextUpTo(ctx, safeLimit)
  const lang = config.targetLang || 'Tiếng Việt'

  const prompt = `Sách: "${ctx.book.title}" (${ctx.book.author}).
QUY TẮC TUYỆT ĐỐI: Chỉ tóm tắt và liệt kê thông tin xuất hiện TRONG ĐOẠN TRÍCH từ trang 1 đến hết trang ${safeLimit}/${ctx.numPages}. TUYỆT ĐỐI KHÔNG tiết lộ bất kỳ tình tiết nào sau trang ${safeLimit}.
Hãy trả lời bằng ${lang} dưới dạng JSON thuần đúng cấu trúc sau:
{
  "summary": "Tóm tắt mạch truyện/nội dung đến trang ${safeLimit} (2-4 câu)",
  "characters": [{"name":"Tên","role":"Vai trò","description":"Mô tả ngắn đến thời điểm hiện tại","firstPage":1}],
  "places": [{"name":"Địa danh/Bối cảnh","description":"Mô tả ngắn"}],
  "terms": [{"term":"Khái niệm/Thuật ngữ","definition":"Giải thích ngắn"}],
  "timeline": [{"page":1,"event":"Sự kiện chính"}]
}

Dữ liệu sách (trang 1..${safeLimit}):
${textSample || `Tiêu đề: ${ctx.book.title}\nMô tả: ${ctx.book.description || '(Không có văn bản trích xuất)'}`}`

  const res = await chatCompletion(
    config,
    [
      {
        role: 'system',
        content: 'Bạn là trợ lý phân tích X-Ray không tiết lộ nội dung (spoiler-free). Luôn xuất JSON hợp lệ.',
      },
      { role: 'user', content: prompt },
    ],
    { stream: false, jsonMode: true, temperature: 0.25, signal },
  )

  const parsed = parseJsonObject<Partial<XrayData>>(res.content)
  const data: XrayData = {
    upToPage: safeLimit,
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
    characters: Array.isArray(parsed.characters) ? parsed.characters.slice(0, 12) : [],
    places: Array.isArray(parsed.places) ? parsed.places.slice(0, 10) : [],
    terms: Array.isArray(parsed.terms) ? parsed.terms.slice(0, 12) : [],
    timeline: Array.isArray(parsed.timeline) ? parsed.timeline.slice(0, 10) : [],
  }

  await db.xrayCache.put({
    id: `${ctx.book.id}:xray`,
    bookId: ctx.book.id,
    kind: 'xray',
    upToPage: safeLimit,
    dataJson: JSON.stringify(data),
    updatedAt: Date.now(),
  })

  return data
}

export async function generateChapterMindmap(
  config: AiConfig,
  ctx: PdfAgentContext,
  page: number,
  signal?: AbortSignal,
): Promise<MindmapNode> {
  const safePage = clamp(page, 1, Math.max(1, ctx.numPages))
  const pagesToRead = Array.from(
    new Set([safePage, clamp(safePage + 1, 1, ctx.numPages), clamp(safePage + 2, 1, ctx.numPages)]),
  )
  const chunks: string[] = []
  for (const p of pagesToRead) {
    const t = (await ctx.getPageText(p)).trim()
    if (t) chunks.push(`[Trang ${p}]\n${t.slice(0, 2200)}`)
  }
  const activeToc =
    [...(ctx.toc ?? [])].reverse().find((item) => item.page !== null && item.page <= safePage)?.title ||
    `Trang ${safePage}`

  const lang = config.targetLang || 'Tiếng Việt'
  const prompt = `Tạo sơ đồ tư duy (Mindmap) dạng cây phân cấp 3 tầng cho phần "${activeToc}" của sách "${ctx.book.title}" bằng ${lang}.
Trả về JSON thuần đúng cấu trúc:
{
  "label": "Chủ đề trung tâm (tối đa 5 từ)",
  "note": "Ý chính bao quát",
  "children": [
    {
      "label": "Nhánh chính 1 (ngắn gọn)",
      "note": "Giải thích chi tiết",
      "children": [{"label":"Ý nhỏ 1","note":"Chi tiết"}]
    }
  ]
}
Tối đa 5 nhánh chính, mỗi nhánh tối đa 3 ý nhỏ.

Nội dung nguồn:
${chunks.join('\n\n') || ctx.book.description || ctx.book.title}`

  const res = await chatCompletion(
    config,
    [
      {
        role: 'system',
        content: 'Bạn là chuyên gia tổng hợp kiến thức thành sơ đồ tư duy cô đọng. Luôn xuất JSON hợp lệ.',
      },
      { role: 'user', content: prompt },
    ],
    { stream: false, jsonMode: true, temperature: 0.3, signal },
  )

  const parsed = parseJsonObject<MindmapNode>(res.content)
  const root: MindmapNode = {
    label: parsed.label || activeToc,
    note: parsed.note,
    children: Array.isArray(parsed.children) ? parsed.children.slice(0, 6) : [],
  }

  await db.xrayCache.put({
    id: `${ctx.book.id}:mindmap`,
    bookId: ctx.book.id,
    kind: 'mindmap',
    upToPage: safePage,
    dataJson: JSON.stringify(root),
    updatedAt: Date.now(),
  })

  return root
}
