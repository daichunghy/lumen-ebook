import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) return next(pathToFileURL(resolve('src', specifier.slice(2) + '.ts')).href, context)
  return next(specifier, context)
} })
const {exportBookNotesMarkdown, notesMarkdownFilename} = await import('../src/lib/exportNotes.ts')
const book = {title:'Sách "Đọc"\n# injected',author:'Tác giả',format:'epub',tags:['a'],progress:{percent:0.5}}
const highlights = [{page:2,createdAt:1,color:'yellow',text:'Dòng 1\r\n    # tiêu đề\n\n1) a &amp;',note:'# nhớ\n- mục hai\nngày 2026-12-19'}]
const bookmarks = [{page:3,createdAt:1,label:'Dấu [đọc]'}]
test('preserves frontmatter, quote callout, bookmarks and section labels',()=>{
 const md=exportBookNotesMarkdown(book,highlights,bookmarks,'section')
 assert.match(md,/title: "Sách \\\"Đọc\\\"\\n# injected"/)
 assert.match(md,/> \[!quote\] Phần 2/)
 assert.ok(md.includes('> Dòng 1\n> &#32;&#32;&#32;&#32;\\# tiêu đề\n>\n> 1\\) a \\&amp;'))
 assert.ok(md.includes('> \\# nhớ\n> \\- mục hai\n> ngày 2026-12-19'))
 assert.ok(md.includes('- **Phần 3:** Dấu \\[đọc\\]'))
 assert.ok(!md.includes('\r'))
})
test('uses page labels by default and keeps input order',()=>{
 const src=[{...highlights[0],page:4},{...highlights[0],page:1}]
 const md=exportBookNotesMarkdown(book,src,[])
 assert.ok(md.indexOf('Trang 1') < md.indexOf('Trang 4'))
 assert.deepEqual(src.map(h=>h.page),[4,1])
})
test('normalizes unsafe filenames without splitting emoji',()=>{
 assert.equal(notesMarkdownFilename('Sá/ch: #1...'), 'Sá ch #1 - Ghi chu.md')
 assert.equal(notesMarkdownFilename('a'.repeat(47)+'📚tail'), 'a'.repeat(47)+'📚 - Ghi chu.md')
 assert.equal(notesMarkdownFilename('/??<>\0...'), 'Lumen - Ghi chu.md')
})

test('renders lines of equals signs and hyphens as literal quote text', () => {
  const md = exportBookNotesMarkdown(book, [{
    ...highlights[0],
    text: 'Mở đầu\n===\n\n---\n\nngày 2026-12-19',
    note: 'Ghi chú\n--\n\n     ====\n\n! Đọc tiếp!',
  }], bookmarks, 'section')
  assert.ok(md.includes('> Mở đầu\n> \\===\n>\n> \\---\n>\n> ngày 2026-12-19'))
  assert.ok(md.includes('> Ghi chú\n> \\--\n>\n> &#32;&#32;&#32;&#32;&#32;\\====\n>\n> \\! Đọc tiếp!'))
})
