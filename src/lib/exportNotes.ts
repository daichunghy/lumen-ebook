import type { Book, Bookmark, Highlight } from '@/lib/types'
import { HIGHLIGHT_COLORS } from '@/lib/utils'

export function downloadTextFile(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function yamlValue(raw: string): string {
  return JSON.stringify(raw)
}

const normalizeLines = (value: string) => value.replace(/\r\n?/g, '\n')
const oneLine = (value: string) => normalizeLines(value).replace(/\s+/g, ' ').trim()

function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}[\]<>#+&|~]/g, '\\$&')
    .replace(/^([ ]{0,3})([-+=!])(?=[ \t]|$)/, '$1\\$2')
    .replace(/^([ ]{0,3}[0-9]{1,9})([.)])(?=[ \t]|$)/, '$1\\$2')
}

function quoteText(value: string): string[] {
  return normalizeLines(value).split('\n').map((line) => {
    if (!line.trim()) return '>'
    const indent = line.match(/^[ \t]+/)?.[0] ?? ''
    const encoded = indent.replace(/ /g, '&#32;').replace(/\t/g, '&#9;')
    const content = line.slice(indent.length)
    // Separator-only lines would turn a quote into a heading or horizontal rule.
    const literal = /^(?:={2,}|-{2,})[ \t]*$/.test(content) ? `\\${content}` : escapeMarkdown(content)
    return `> ${encoded}${literal}`
  })
}

export function notesMarkdownFilename(title: string): string {
  const portable = Array.from(title.normalize('NFC'), (char) => {
    const code = char.charCodeAt(0)
    return code < 32 || code === 127 || /[\\/:*?"<>|]/.test(char) ? ' ' : char
  }).join('')
  const stem = Array.from(oneLine(portable)).slice(0, 48).join('').replace(/[. ]+$/g, '')
  return `${stem || 'Lumen'} - Ghi chu.md`
}

export function slugifyFilename(title: string): string {
  return (
    title
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 60) || 'lumen-notes'
  )
}

/**
 * Generates Obsidian / Notion / Readwise compatible Markdown with YAML frontmatter & callouts.
 */
export function exportBookNotesMarkdown(
  book: Book,
  highlights: Highlight[],
  bookmarks: Bookmark[],
  locator: 'page' | 'section' = 'page',
): string {
  const exportedIso = new Date().toISOString()
  const tags = ['lumen-ebook', ...book.tags].map((t) => `  - ${yamlValue(t)}`).join('\n')

  const lines: string[] = [
    '---',
    `title: ${yamlValue(book.title)}`,
    `author: ${yamlValue(book.author)}`,
    `format: "${book.format ?? 'pdf'}"`,
    `progress: ${Math.round((book.progress.percent ?? 0) * 100)}%`,
    `exported: "${exportedIso}"`,
    'tags:',
    tags,
    '---',
    '',
    `# ${escapeMarkdown(oneLine(book.title))}`,
    '',
    `> **Tác giả:** ${escapeMarkdown(oneLine(book.author))} · **Tiến độ:** ${Math.round((book.progress.percent ?? 0) * 100)}%`,
    '',
  ]

  if (highlights.length > 0) {
    lines.push(`## Trích dẫn & Ghi chú (${highlights.length})`, '')
    const sorted = [...highlights].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
    for (const hl of sorted) {
      const colorLabel = HIGHLIGHT_COLORS[hl.color]?.label ?? hl.color
      const loc = `${locator === 'section' ? 'Phần' : 'Trang'} ${hl.page}`
      lines.push(`> [!quote] ${loc} · ${colorLabel}`)
      lines.push(...quoteText(hl.text))
      lines.push('')
      if (hl.note.trim()) {
        lines.push('**Ghi chú:**', '', ...quoteText(hl.note), '')
      }
      lines.push('---', '')
    }
  }

  if (bookmarks.length > 0) {
    lines.push(`## Dấu trang (${bookmarks.length})`, '')
    const sortedBm = [...bookmarks].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
    for (const bm of sortedBm) {
      lines.push(`- **${locator === 'section' ? 'Phần' : 'Trang'} ${bm.page}:** ${escapeMarkdown(oneLine(bm.label || 'Dấu trang'))}`)
    }
    lines.push('')
  }

  if (highlights.length === 0 && bookmarks.length === 0) {
    lines.push('*Cuốn sách này chưa có highlight hoặc dấu trang nào.*', '')
  }

  return lines.join('\n')
}
