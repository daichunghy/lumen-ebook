import { useState } from 'react'
import { FileText, Globe, Link2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/lib/authContext'
import { uploadBookToCloud } from '@/lib/cloudSync'
import { fetchWithCorsRelay } from '@/lib/fetchProxy'
import { importBookFile } from '@/lib/library'
import { clipUrlToHtmlFile } from '@/lib/textNovel'
import { cn, uid } from '@/lib/utils'

interface WebClipperModalProps {
  open: boolean
  onClose: () => void
  onImported?: (bookId: string) => void
}

type ClipTab = 'url' | 'paste'
type PasteFormat = 'txt' | 'md' | 'html'

export function WebClipperModal({ open, onClose, onImported }: WebClipperModalProps) {
  const { user, ownerId } = useAuth()
  const [tab, setTab] = useState<ClipTab>('url')

  const [urlInput, setUrlInput] = useState('')
  const [fetching, setFetching] = useState(false)
  const [preview, setPreview] = useState<{
    file: File
    title: string
    author: string
    excerpt: string
    wordCount: number
  } | null>(null)

  const [pasteTitle, setPasteTitle] = useState('')
  const [pasteAuthor, setPasteAuthor] = useState('')
  const [pasteFormat, setPasteFormat] = useState<PasteFormat>('txt')
  const [pasteText, setPasteText] = useState('')
  const [saving, setSaving] = useState(false)

  const handleExtractUrl = async () => {
    const raw = urlInput.trim()
    if (!raw) {
      toast.error('Hãy nhập đường dẫn bài viết hoặc trang truyện.')
      return
    }
    let normalizedUrl = raw
    if (!/^https?:\/\//i.test(normalizedUrl)) {
      normalizedUrl = `https://${normalizedUrl}`
    }
    try {
      new URL(normalizedUrl)
    } catch {
      toast.error('Đường dẫn URL không hợp lệ.')
      return
    }

    setFetching(true)
    setPreview(null)
    try {
      const clipped = await clipUrlToHtmlFile(normalizedUrl, async (target) => {
        const { response, finalUrl } = await fetchWithCorsRelay(target)
        if (!response.ok) {
          throw new Error(`Máy chủ trả về mã lỗi HTTP ${response.status}.`)
        }
        const html = await response.text()
        return { html, finalUrl }
      })
      setPreview(clipped)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Không thể tải và trích xuất nội dung từ URL.',
      )
    } finally {
      setFetching(false)
    }
  }

  const finishImport = async (file: File) => {
    setSaving(true)
    try {
      const result = await importBookFile(file, undefined, ownerId)
      toast.success(
        result.duplicate
          ? `“${result.book.title}” đã có sẵn trong thư viện`
          : `Đã lưu “${result.book.title}” vào thư viện`,
      )
      if (!result.duplicate && user?.uid) {
        void uploadBookToCloud(result.book, user.uid).catch(() => undefined)
      }
      window.dispatchEvent(new Event('lumen:library-changed'))
      onImported?.(result.book.id)
      setUrlInput('')
      setPreview(null)
      setPasteTitle('')
      setPasteAuthor('')
      setPasteText('')
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể lưu tài liệu.')
    } finally {
      setSaving(false)
    }
  }

  const handleSavePaste = async () => {
    const body = pasteText.trim()
    if (!body) {
      toast.error('Hãy dán nội dung văn bản trước khi lưu.')
      return
    }
    const title = pasteTitle.trim() || `Ghi chép ${new Date().toLocaleDateString('vi-VN')}`
    const safeName = title.replace(/[\\/:*?"<>|]/g, '').trim() || `note-${uid().slice(0, 6)}`
    let content = body
    if (pasteFormat === 'html' && !/<html\b/i.test(body)) {
      content = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8" /><meta name="lumen-clipped" content="1" />${
        pasteAuthor.trim() ? `<meta name="author" content="${pasteAuthor.trim()}" />` : ''
      }<title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`
    } else if (pasteFormat === 'md' && pasteAuthor.trim() && !body.startsWith('# ')) {
      content = `# ${title}\n\n> Tác giả: ${pasteAuthor.trim()}\n\n${body}`
    }

    const mime =
      pasteFormat === 'html'
        ? 'text/html'
        : pasteFormat === 'md'
          ? 'text/markdown'
          : 'text/plain'
    const file = new File([content], `${safeName}.${pasteFormat}`, { type: mime })
    await finishImport(file)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Lưu bài web & Dán văn bản"
      description="Trích xuất bài báo sạch quảng cáo bằng Readability hoặc dán truyện chữ TXT/MD/HTML đọc offline."
      size="lg"
    >
      <div className="mb-4 flex items-center gap-1 rounded-full border border-line bg-surface-2/70 p-1">
        <button
          type="button"
          onClick={() => setTab('url')}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium transition',
            tab === 'url' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink',
          )}
        >
          <Globe size={14} /> Từ đường dẫn URL
        </button>
        <button
          type="button"
          onClick={() => setTab('paste')}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-medium transition',
            tab === 'paste' ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink',
          )}
        >
          <FileText size={14} /> Dán văn bản / Truyện
        </button>
      </div>

      {tab === 'url' ? (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleExtractUrl()
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <div className="relative flex-1">
              <Link2 size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://vnexpress.net/... hoặc link blog / truyện…"
                className="h-10 w-full rounded-full border border-line bg-surface-2 pl-9 pr-3.5 text-[12.5px] text-ink outline-none focus:border-accent"
              />
            </div>
            <Button type="submit" loading={fetching} icon={<Sparkles size={14} />}>
              Trích xuất bài
            </Button>
          </form>

          {preview ? (
            <div className="space-y-3 rounded-2xl border border-line bg-surface-2/60 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-ink">{preview.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {preview.author} · ~{preview.wordCount.toLocaleString('vi-VN')} từ
                  </p>
                </div>
                <span className="shrink-0 rounded-full border border-orange-500/30 bg-orange-500/12 px-2 py-0.5 text-[10px] font-semibold text-orange-600 dark:text-orange-300">
                  Sạch quảng cáo
                </span>
              </div>
              <p className="line-clamp-4 text-[12px] leading-relaxed text-ink-soft">
                {preview.excerpt}…
              </p>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="ghost" size="sm" onClick={() => setPreview(null)}>
                  Thử link khác
                </Button>
                <Button size="sm" loading={saving} onClick={() => void finishImport(preview.file)}>
                  Lưu vào thư viện
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[11.5px] leading-relaxed text-muted">
              Lumen tự loại bỏ menu, banner và quảng cáo, giữ lại văn bản thuần & hình ảnh minh hoạ
              để bạn đọc ở mọi giao diện, tô sáng, tra từ điển và dùng AI dịch như một cuốn EPUB.
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={pasteTitle}
              onChange={(e) => setPasteTitle(e.target.value)}
              placeholder="Tên sách / truyện / bài viết…"
              className="h-9 rounded-xl border border-line bg-surface-2 px-3 text-[12.5px] text-ink outline-none focus:border-accent"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={pasteAuthor}
                onChange={(e) => setPasteAuthor(e.target.value)}
                placeholder="Tác giả (tuỳ chọn)"
                className="h-9 flex-1 rounded-xl border border-line bg-surface-2 px-3 text-[12.5px] text-ink outline-none focus:border-accent"
              />
              <select
                value={pasteFormat}
                onChange={(e) => setPasteFormat(e.target.value as PasteFormat)}
                aria-label="Định dạng văn bản"
                className="h-9 rounded-xl border border-line bg-surface-2 px-2.5 text-[12px] text-ink outline-none"
              >
                <option value="txt">.txt (Tự tách chương)</option>
                <option value="md">.md (Markdown)</option>
                <option value="html">.html</option>
              </select>
            </div>
          </div>

          <textarea
            rows={8}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Dán nội dung truyện hoặc tài liệu vào đây… Định dạng .txt tự động nhận diện Chương 1, Chương 2, Hồi 1… thành mục lục!"
            className="w-full rounded-2xl border border-line bg-surface-2 p-3.5 text-[12.5px] leading-relaxed text-ink outline-none focus:border-accent"
          />

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Huỷ
            </Button>
            <Button size="sm" loading={saving} onClick={() => void handleSavePaste()}>
              Lưu & Đọc ngay
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}
