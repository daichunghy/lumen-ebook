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

function escapeYaml(raw: string): string {
  return raw.replace(/"/g, '\\"')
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
): string {
  const exportedIso = new Date().toISOString()
  const tags = ['lumen-ebook', ...book.tags].map((t) => `  - "${escapeYaml(t)}"`).join('\n')

  const lines: string[] = [
    '---',
    `title: "${escapeYaml(book.title)}"`,
    `author: "${escapeYaml(book.author)}"`,
    `format: "${book.format ?? 'pdf'}"`,
    `progress: ${Math.round((book.progress.percent ?? 0) * 100)}%`,
    `exported: "${exportedIso}"`,
    'tags:',
    tags,
    '---',
    '',
    `# ${book.title}`,
    '',
    `> **Tác giả:** ${book.author} · **Tiến độ:** ${Math.round((book.progress.percent ?? 0) * 100)}%`,
    '',
  ]

  if (highlights.length > 0) {
    lines.push(`## Trích dẫn & Ghi chú (${highlights.length})`, '')
    const sorted = [...highlights].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
    for (const hl of sorted) {
      const colorLabel = HIGHLIGHT_COLORS[hl.color]?.label ?? hl.color
      const loc = `Trang ${hl.page}`
      lines.push(`> [!quote] ${loc} · ${colorLabel}`)
      for (const line of hl.text.split(/\r?\n/)) {
        lines.push(`> ${line}`)
      }
      lines.push('')
      if (hl.note.trim()) {
        lines.push(`**Ghi chú:** ${hl.note.trim()}`, '')
      }
      lines.push('---', '')
    }
  }

  if (bookmarks.length > 0) {
    lines.push(`## Dấu trang (${bookmarks.length})`, '')
    const sortedBm = [...bookmarks].sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
    for (const bm of sortedBm) {
      lines.push(`- **Trang ${bm.page}:** ${bm.label || 'Dấu trang'}`)
    }
    lines.push('')
  }

  if (highlights.length === 0 && bookmarks.length === 0) {
    lines.push('*Cuốn sách này chưa có highlight hoặc dấu trang nào.*', '')
  }

  return lines.join('\n')
}
