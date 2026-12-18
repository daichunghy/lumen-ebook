import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildNotesMarkdown, notesMarkdownFilename } from '../src/lib/notesMarkdown.ts'

const entry = (extra) => ({page: 1, createdAt: 1, text: 'Đọc sách', note: '', ...extra})

test('keeps all lines of a quotation and its blank line together', () => {
  const md = buildNotesMarkdown('Đọc', 'Lê Đức', [entry({text: 'Dòng đầu\r\n\r\nDòng hai'})])
  assert.match(md, /### Trang 1\n\n> Dòng đầu\n>\n> Dòng hai\n$/)
  assert.doesNotMatch(md, /\r/)
})

test('exports notes as text, without promoting their Markdown markers to structure', () => {
  const md = buildNotesMarkdown('Chương #1\nđọc', 'Lê\nĐức', [
    entry({text: '*Chú thích*', note: '# nhớ\n- mục hai\nMột [ví dụ](liên-kết)'})
  ])
  assert.ok(md.startsWith('# Ghi chú & Highlight — Chương \\#1 đọc\n'))
  assert.ok(md.includes('> **Tác giả:** Lê Đức\n'))
  assert.ok(md.includes('> \\*Chú thích\\*\n'))
  assert.ok(md.includes('**Ghi chú:**\n\n> \\# nhớ\n> \\- mục hai\n> Một \\[ví dụ\\](liên\\-kết)'))
})

test('sorts pages and same-page notes without mutating the stored order', () => {
  const source = [
    entry({page: 2, text: 'last'}), entry({page: 1, createdAt: 2, text: 'middle'}),
    entry({page: 1, createdAt: 1, text: 'first'}),
  ]
  const md = buildNotesMarkdown('Title', 'Author', source)
  assert.deepEqual([...md.matchAll(/^> (first|middle|last)$/gm)].map(x => x[1]), ['first','middle','last'])
  assert.deepEqual(source.map(x => x.text), ['last','middle','first'])
})

test('omits the note heading when the note is only whitespace', () => {
  const md = buildNotesMarkdown('Đọc', 'Tác giả', [entry({note: ' \n\t'})])
  assert.ok(!md.includes('**Ghi chú:**'))
  assert.ok(md.includes('> **Số đoạn đã lưu:** 1'))
})

test('handles an empty collection without inventing a page', () => {
  const md = buildNotesMarkdown('Đọc', 'Tác giả', [])
  assert.match(md, /Số đoạn đã lưu:\*\* 0\n$/)
  assert.doesNotMatch(md, /### Trang/)
})

test('produces portable filenames without damaging Vietnamese or splitting emoji', () => {
  assert.equal(notesMarkdownFilename('  Sá/ch: #1...  '), 'Sá ch #1 - Ghi chu.md')
  assert.equal(notesMarkdownFilename('/??<>\u0000...'), 'Lumen - Ghi chu.md')
  assert.equal(notesMarkdownFilename('a'.repeat(47) + '📚tail'), 'a'.repeat(47) + '📚 - Ghi chu.md')
})

test('uses a section locator for ebooks whose pagination can change', () => {
  const md = buildNotesMarkdown('Book', 'Author', [entry({page: 4})], 'section')
  assert.match(md, /### Phần 4/)
  assert.doesNotMatch(md, /### Trang 4/)
})

test('keeps character references and ordered-list delimiters literal', () => {
  const md = buildNotesMarkdown('Sách &amp;', 'Lê &#169;', [
    entry({text: '1) chữ &copy; và mục (giữa)', note: '12) &#x1f4da;\n2)'})
  ])
  assert.ok(md.startsWith('# Ghi chú & Highlight — Sách \\&amp;\n'))
  assert.ok(md.includes('> **Tác giả:** Lê \\&\\#169;\n'))
  assert.ok(md.includes('> 1\\) chữ \\&copy; và mục (giữa)\n'))
  assert.ok(md.includes('> 12\\) \\&\\#x1f4da;\n> 2\\)\n'))
})

test('exports indented notes and highlights as quoted text, not Markdown code', () => {
  const md = buildNotesMarkdown('Sách', 'Tác giả', [
    entry({ text: 'Trích đoạn\n    # Nhớ &amp;', note: '\t1) Đọc thêm\n   \nKết thúc' })
  ])
  assert.ok(md.includes('> Trích đoạn\n> &#32;&#32;&#32;&#32;\\# Nhớ \\&amp;'))
  assert.ok(md.includes('> &#9;1\\) Đọc thêm\n>\n> Kết thúc'))
})
