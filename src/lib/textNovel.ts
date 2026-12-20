import DOMPurify from 'dompurify'
import { db } from '@/lib/db'
import type { FoliateBook, FoliateMetadata, FoliateTocItem } from '@/lib/foliate/view.js'
import { pickFallbackAccent, titleFromBookFileName } from '@/lib/formats'
import type { BookFormat, TextReplaceRule } from '@/lib/types'
import { cleanTitle, uid } from '@/lib/utils'

export interface ReplaceRulePreset {
  id: string
  name: string
  description: string
  pattern: string
  replacement: string
  isRegex: boolean
}

/**
 * Curated Legado-style replacement presets for Vietnamese web novels & "truyện convert".
 */
export const DEFAULT_CONVERT_PRESETS: ReplaceRulePreset[] = [
  {
    id: 'preset-strip-site-ads',
    name: 'Xoá dòng quảng cáo web truyện',
    description: 'Loại bỏ các dòng "Đọc truyện tại...", "Convert bởi...", "Bạn đang đọc truyện tại..."',
    pattern:
      '^\\s*(?:Đọc\\s+truyện\\s+(?:tại|ở)|Bạn\\s+đang\\s+đọc\\s+(?:truyện|tại)|Convert\\s*(?:by|bởi)|Ngu[oồ]n\\s*:|Website\\s*:|Text\\s+lấy\\s+tại).*$',
    replacement: '',
    isRegex: true,
  },
  {
    id: 'preset-clean-punct',
    name: 'Chuẩn hoá dấu câu & khoảng trắng',
    description: 'Xoá khoảng trắng thừa trước dấu phẩy, chấm, hỏi, than và gom dòng trống.',
    pattern: '\\s+([,.;:!?])',
    replacement: '$1',
    isRegex: true,
  },
  {
    id: 'preset-convert-pronouns',
    name: 'Chỉnh xưng hô convert cơ bản ("Hắn ta" → "Hắn")',
    description: 'Giảm từ đệm dư thừa trong văn phong convert Trung–Việt.',
    pattern: '\\bHắn ta\\b',
    replacement: 'Hắn',
    isRegex: true,
  },
]

const DEFAULT_CHAPTER_REGEX =
  /^(?:Chương|Chưong|Hồi|Quyển|Phần|Tiết|Tập|Chapter|Part|Book|Prologue|Epilogue|Lời mở đầu|Lời tựa|Vĩ thanh)\s*(?:[0-9IVXLC]+|[A-Za-zÀ-ỹ0-9_-]+)?(?:\s*[:.\-–—]\s*.*)?$|^第[0-9零一二三四五六七八九十百千万]+[章节回卷集篇].*$/i

export function decodeTextSmart(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    for (const enc of ['windows-1258', 'gb18030', 'windows-1252'] as const) {
      try {
        return new TextDecoder(enc, { fatal: true }).decode(bytes)
      } catch {
        // try next encoding
      }
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  }
}

export async function loadEffectiveReplaceRules(bookId?: string): Promise<TextReplaceRule[]> {
  const all = await db.replaceRules.orderBy('order').toArray()
  return all.filter((r) => r.enabled && (r.bookId === '*' || (bookId && r.bookId === bookId)))
}

export async function seedDefaultConvertPresetsIfEmpty(): Promise<void> {
  const existing = await db.replaceRules.where('bookId').equals('*').count()
  if (existing > 0) return
  const rules: TextReplaceRule[] = DEFAULT_CONVERT_PRESETS.map((p, idx) => ({
    id: p.id,
    bookId: '*',
    name: p.name,
    pattern: p.pattern,
    replacement: p.replacement,
    isRegex: p.isRegex,
    enabled: idx < 2, // enable ad-strip + punctuation tidy by default
    order: idx,
  }))
  await db.replaceRules.bulkPut(rules)
}

export function applyReplaceRules(text: string, rules: TextReplaceRule[]): string {
  let out = text
  for (const rule of rules) {
    if (!rule.enabled || !rule.pattern) continue
    try {
      if (rule.isRegex) {
        const re = new RegExp(rule.pattern, 'gim')
        out = out.replace(re, rule.replacement)
      } else {
        out = out.split(rule.pattern).join(rule.replacement)
      }
    } catch {
      // Ignore malformed user regex cleanly without crashing reader.
    }
  }
  return out.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n')
}

export interface ChapterChunk {
  title: string
  html: string
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function paragraphsToHtml(lines: string[], title?: string): string {
  const parts: string[] = []
  if (title) {
    parts.push(`<h2 data-lumen-sec="0">${escapeHtml(title)}</h2>`)
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    parts.push(`<p>${escapeHtml(line)}</p>`)
  }
  return parts.join('\n')
}

export function splitTxtIntoChapters(text: string, customPattern?: RegExp): ChapterChunk[] {
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const matcher = customPattern ?? DEFAULT_CHAPTER_REGEX

  const chapters: { title: string; lines: string[] }[] = []
  let current: { title: string; lines: string[] } = { title: 'Mở đầu', lines: [] }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (trimmed.length >= 2 && trimmed.length <= 110 && matcher.test(trimmed)) {
      if (current.lines.some((l) => l.trim().length > 0)) {
        chapters.push(current)
      }
      current = { title: trimmed, lines: [] }
    } else {
      current.lines.push(rawLine)
    }
  }
  if (current.lines.some((l) => l.trim().length > 0) || chapters.length === 0) {
    chapters.push(current)
  }

  // If no headings found and text is very large, slice cleanly into readable ~12k-char parts
  const expanded: ChapterChunk[] = []
  for (const ch of chapters) {
    const totalLen = ch.lines.reduce((acc, l) => acc + l.length + 1, 0)
    if (totalLen <= 22_000) {
      expanded.push({
        title: ch.title,
        html: paragraphsToHtml(ch.lines, ch.title),
      })
      continue
    }
    let partIdx = 1
    let buf: string[] = []
    let bufLen = 0
    for (const line of ch.lines) {
      buf.push(line)
      bufLen += line.length + 1
      if (bufLen >= 12_000 && line.trim() === '') {
        const partTitle = partIdx === 1 ? ch.title : `${ch.title} (${partIdx})`
        expanded.push({ title: partTitle, html: paragraphsToHtml(buf, partTitle) })
        buf = []
        bufLen = 0
        partIdx += 1
      }
    }
    if (buf.length > 0) {
      const partTitle = partIdx === 1 ? ch.title : `${ch.title} (${partIdx})`
      expanded.push({ title: partTitle, html: paragraphsToHtml(buf, partTitle) })
    }
  }

  return expanded
}

function renderInlineMarkdown(text: string): string {
  let out = escapeHtml(text)
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
  )
  return out
}

export function markdownToChapters(mdText: string): {
  title?: string
  chapters: ChapterChunk[]
} {
  const lines = mdText.replace(/\r\n/g, '\n').split('\n')
  let docTitle: string | undefined
  const chapters: { title: string; blocks: string[] }[] = []
  let current: { title: string; blocks: string[] } = { title: 'Nội dung', blocks: [] }
  let inCode = false
  let codeBuf: string[] = []

  const flushCode = () => {
    if (codeBuf.length > 0) {
      current.blocks.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`)
      codeBuf = []
    }
  }

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        flushCode()
        inCode = false
      } else {
        inCode = true
      }
      continue
    }
    if (inCode) {
      codeBuf.push(line)
      continue
    }

    const hMatch = line.match(/^(#{1,4})\s+(.+)$/)
    if (hMatch) {
      const level = hMatch[1].length
      const heading = hMatch[2].trim()
      if (level === 1 && !docTitle) docTitle = heading
      if (level <= 2 && current.blocks.length > 0) {
        chapters.push(current)
        current = { title: heading, blocks: [`<h${level}>${escapeHtml(heading)}</h${level}>`] }
      } else {
        if (chapters.length === 0 && current.blocks.length === 0) current.title = heading
        current.blocks.push(`<h${level}>${escapeHtml(heading)}</h${level}>`)
      }
      continue
    }

    const trimmed = line.trim()
    if (!trimmed) continue
    if (/^[-*_]{3,}$/.test(trimmed)) {
      current.blocks.push('<hr />')
    } else if (trimmed.startsWith('> ')) {
      current.blocks.push(`<blockquote><p>${renderInlineMarkdown(trimmed.slice(2))}</p></blockquote>`)
    } else if (/^[-*+]\s+/.test(trimmed)) {
      current.blocks.push(`<p>• ${renderInlineMarkdown(trimmed.replace(/^[-*+]\s+/, ''))}</p>`)
    } else {
      current.blocks.push(`<p>${renderInlineMarkdown(trimmed)}</p>`)
    }
  }
  flushCode()
  if (current.blocks.length > 0 || chapters.length === 0) {
    chapters.push(current)
  }

  return {
    title: docTitle,
    chapters: chapters.map((c) => ({
      title: c.title,
      html: DOMPurify.sanitize(c.blocks.join('\n')),
    })),
  }
}

function splitHtmlByHeadings(cleanHtml: string, fallbackTitle: string): ChapterChunk[] {
  const doc = new DOMParser().parseFromString(`<div>${cleanHtml}</div>`, 'text/html')
  const container = doc.body.firstElementChild
  if (!container) return [{ title: fallbackTitle, html: cleanHtml }]

  const chapters: { title: string; nodes: string[] }[] = []
  let current: { title: string; nodes: string[] } = { title: fallbackTitle, nodes: [] }

  for (const child of Array.from(container.children)) {
    const tag = child.tagName.toLowerCase()
    const text = (child.textContent ?? '').trim()
    if ((tag === 'h1' || tag === 'h2') && text.length > 0) {
      if (current.nodes.length > 0) chapters.push(current)
      current = { title: text.slice(0, 120), nodes: [child.outerHTML] }
    } else {
      current.nodes.push(child.outerHTML)
    }
  }
  if (current.nodes.length > 0) chapters.push(current)

  if (chapters.length === 0) {
    return [{ title: fallbackTitle, html: cleanHtml || '<p>(Trống)</p>' }]
  }
  return chapters.map((c) => ({ title: c.title, html: c.nodes.join('\n') }))
}

function wrapHtmlDocument(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
</head>
<body>
${bodyHtml}
</body>
</html>`
}

export function buildVirtualFoliateBook(params: {
  title: string
  author?: string
  language?: string
  description?: string | null
  chapters: ChapterChunk[]
}): FoliateBook {
  const metadata: FoliateMetadata = {
    title: params.title,
    author: params.author || 'Không rõ tác giả',
    language: params.language || 'vi',
    description: params.description ?? undefined,
  }

  const urls: string[] = []
  const docsCache = new Map<number, string>()

  const sections = params.chapters.map((ch, idx) => {
    const fullHtml = wrapHtmlDocument(ch.title, ch.html)
    docsCache.set(idx, fullHtml)
    const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    urls.push(url)
    return {
      id: String(idx),
      load: async () => url,
      createDocument: async () => new DOMParser().parseFromString(fullHtml, 'text/html'),
      size: Math.max(256, blob.size),
    }
  })

  const toc: FoliateTocItem[] = params.chapters.map((ch, idx) => ({
    label: ch.title || `Phần ${idx + 1}`,
    href: String(idx),
  }))

  return {
    metadata,
    sections,
    toc,
    resolveHref: (href: string) => {
      const [a, b] = href.split('#')
      const idx = Number.parseInt(a, 10)
      const safeIdx = Number.isFinite(idx) ? idx : 0
      return {
        index: safeIdx,
        anchor: (doc: Document) => (b ? doc.getElementById(b) : doc.body),
      }
    },
    splitTOCHref: (href: string): [string, string | null] => {
      const [a, b] = href.split('#')
      return [a || '0', b ?? null]
    },
    getTOCFragment: (doc: Document) => doc.body,
    getCover: () => Promise.resolve(null),
    destroy: () => {
      for (const u of urls) URL.revokeObjectURL(u)
      docsCache.clear()
    },
  }
}

export async function openTextNovelBook(
  blob: Blob,
  fileName: string,
  format: BookFormat,
  bookId?: string,
): Promise<FoliateBook> {
  const baseTitle = titleFromBookFileName(fileName)

  if (format === 'docx') {
    const mammoth = await import('mammoth')
    const arrayBuffer = await blob.arrayBuffer()
    const res = await mammoth.convertToHtml({ arrayBuffer })
    const clean = DOMPurify.sanitize(res.value || '<p>(Tài liệu trống)</p>')
    const doc = new DOMParser().parseFromString(clean, 'text/html')
    const h1Title = doc.querySelector('h1')?.textContent?.trim()
    const chapters = splitHtmlByHeadings(clean, h1Title || baseTitle)
    return buildVirtualFoliateBook({
      title: cleanTitle(h1Title || '') || baseTitle,
      chapters,
    })
  }

  if (format === 'html') {
    const rawHtml = decodeTextSmart(await blob.arrayBuffer())
    const parsed = new DOMParser().parseFromString(rawHtml, 'text/html')
    const metaAuthor =
      parsed.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() || undefined
    const metaTitle =
      parsed.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
      parsed.querySelector('title')?.textContent?.trim() ||
      ''
    const isAlreadyClipped = parsed.querySelector('meta[name="lumen-clipped"]') !== null

    let title = cleanTitle(metaTitle) || baseTitle
    let author = metaAuthor
    let contentHtml = ''

    if (!isAlreadyClipped) {
      const { Readability } = await import('@mozilla/readability')
      const reader = new Readability(parsed.cloneNode(true) as Document)
      const article = reader.parse()
      if (article?.content) {
        if (article.title) title = cleanTitle(article.title) || title
        if (article.byline) author = article.byline.trim()
        contentHtml = article.content
      }
    }

    if (!contentHtml) {
      contentHtml = parsed.body?.innerHTML || rawHtml
    }
    const clean = DOMPurify.sanitize(contentHtml)
    const chapters = splitHtmlByHeadings(clean, title)
    return buildVirtualFoliateBook({ title, author, chapters })
  }

  const rules = await loadEffectiveReplaceRules(bookId)
  const rawText = decodeTextSmart(await blob.arrayBuffer())
  const processed = applyReplaceRules(rawText, rules)

  if (format === 'md') {
    const md = markdownToChapters(processed)
    return buildVirtualFoliateBook({
      title: cleanTitle(md.title || '') || baseTitle,
      chapters: md.chapters,
    })
  }

  // Plain TXT novel
  const chapters = splitTxtIntoChapters(processed)
  const sampleSnippet = processed.slice(0, 320).replace(/\s+/g, ' ').trim()
  return buildVirtualFoliateBook({
    title: baseTitle,
    description: sampleSnippet || null,
    chapters,
  })
}

export async function extractTextNovelInfo(file: File, format: BookFormat) {
  const foliate = await openTextNovelBook(file, file.name, format)
  try {
    const title =
      cleanTitle(typeof foliate.metadata?.title === 'string' ? foliate.metadata.title : '') ||
      titleFromBookFileName(file.name)
    const author =
      typeof foliate.metadata?.author === 'string'
        ? foliate.metadata.author
        : 'Không rõ tác giả'
    const description =
      typeof foliate.metadata?.description === 'string'
        ? foliate.metadata.description.slice(0, 500)
        : null
    return {
      format,
      title,
      author,
      publisher: null,
      description,
      series: null,
      seriesIndex: null,
      subject: null,
      language: 'vi',
      pageCount: Math.max(1, foliate.sections.length),
      cover: '',
      accent: pickFallbackAccent(title),
      tags: [] as string[],
    }
  } finally {
    foliate.destroy?.()
  }
}

export async function clipUrlToHtmlFile(
  rawUrl: string,
  fetchFn: (url: string) => Promise<{ html: string; finalUrl: string }>,
): Promise<{ file: File; title: string; author: string; excerpt: string; wordCount: number }> {
  const { html, finalUrl } = await fetchFn(rawUrl)
  const doc = new DOMParser().parseFromString(html, 'text/html')
  // Fix relative links/images against finalUrl
  const baseEl = doc.createElement('base')
  baseEl.href = finalUrl
  doc.head.prepend(baseEl)

  const { Readability } = await import('@mozilla/readability')
  const reader = new Readability(doc)
  const article = reader.parse()
  if (!article || !article.content) {
    throw new Error('Không thể trích xuất nội dung bài viết từ liên kết này.')
  }

  const title = cleanTitle(article.title || '') || new URL(finalUrl).hostname
  const author = article.byline?.trim() || new URL(finalUrl).hostname
  const sanitized = DOMPurify.sanitize(article.content)
  const plainText = (article.textContent || '').replace(/\s+/g, ' ').trim()
  const wordCount = plainText ? plainText.split(/\s+/).length : 0

  const packedHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="lumen-clipped" content="1" />
  <meta name="author" content="${escapeHtml(author)}" />
  <meta name="source" content="${escapeHtml(finalUrl)}" />
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <article>
    <h1>${escapeHtml(title)}</h1>
    <p><em>Nguồn: ${escapeHtml(author)} · ${escapeHtml(finalUrl)}</em></p>
    ${sanitized}
  </article>
</body>
</html>`

  const safeName =
    title
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .slice(0, 64) || `article-${uid().slice(0, 6)}`
  const file = new File([packedHtml], `${safeName}.html`, { type: 'text/html' })
  return {
    file,
    title,
    author,
    excerpt: plainText.slice(0, 240),
    wordCount,
  }
}
