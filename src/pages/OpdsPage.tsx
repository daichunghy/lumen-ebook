import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Download,
  FolderOpen,
  Globe,
  Plus,
  Search,
  Server,
  Trash2,
} from 'lucide-react'
import { Button, Spinner } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/lib/authContext'
import { db } from '@/lib/db'
import { importBookFile } from '@/lib/library'
import {
  DEFAULT_OPDS_SOURCES,
  downloadOpdsAcquisition,
  fetchOpdsFeed,
  type OpdsAcquisitionLink,
  type OpdsEntry,
  type OpdsFeed,
} from '@/lib/opds'
import type { OpdsCatalogRecord } from '@/lib/types'
import { cn, uid } from '@/lib/utils'

interface ActiveSource {
  id: string
  name: string
  url: string
  username?: string
  password?: string
  custom: boolean
}

export function OpdsPage() {
  const navigate = useNavigate()
  const { ownerId } = useAuth()
  const customCatalogs = useLiveQuery(() => db.opdsCatalogs.toArray(), [])

  const sources: ActiveSource[] = [
    ...DEFAULT_OPDS_SOURCES.map((s) => ({ ...s, custom: false })),
    ...(customCatalogs ?? []).map((c: OpdsCatalogRecord) => ({
      id: c.id,
      name: c.name,
      url: c.url,
      username: c.username,
      password: c.password,
      custom: true,
    })),
  ]

  const [selectedSourceId, setSelectedSourceId] = useState(DEFAULT_OPDS_SOURCES[0].id)
  const activeSource = sources.find((s) => s.id === selectedSourceId) ?? sources[0]

  const [history, setHistory] = useState<{ title: string; url: string }[]>([])
  const [feed, setFeed] = useState<OpdsFeed | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null)

  const [addOpen, setAddOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newUrl, setNewUrl] = useState('')
  const [newUser, setNewUser] = useState('')
  const [newPass, setNewPass] = useState('')

  const sourceUrl = activeSource?.url
  const sourceName = activeSource?.name
  const sourceUser = activeSource?.username
  const sourcePass = activeSource?.password

  const loadFeedUrl = async (url: string, label?: string, pushCrumb = false) => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchOpdsFeed(url, sourceUser, sourcePass)
      setFeed(data)
      if (pushCrumb) {
        setHistory((prev) => [...prev, { title: label || data.title, url }])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kết nối máy chủ OPDS.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    if (!sourceUrl) return
    const run = async () => {
      setLoading(true)
      setError(null)
      setHistory([{ title: sourceName || 'OPDS', url: sourceUrl }])
      try {
        const data = await fetchOpdsFeed(sourceUrl, sourceUser, sourcePass)
        if (!cancelled) setFeed(data)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Không thể kết nối máy chủ OPDS.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [sourceUrl, sourceName, sourceUser, sourcePass])

  const handleDownloadBook = async (entry: OpdsEntry, acq: OpdsAcquisitionLink) => {
    const key = `${entry.id}:${acq.href}`
    setDownloadingKey(key)
    try {
      const file = await downloadOpdsAcquisition(
        acq,
        entry.title,
        sourceUser,
        sourcePass,
      )
      const outcome = await importBookFile(file, undefined, ownerId)
      toast.success(
        outcome.duplicate
          ? `“${outcome.book.title}” đã có sẵn trong Thư viện`
          : `Đã tải “${outcome.book.title}” vào Thư viện`,
        {
          action: {
            label: 'Đọc ngay',
            onClick: () => navigate(`/read/${outcome.book.id}`),
          },
        },
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tải sách từ OPDS.')
    } finally {
      setDownloadingKey(null)
    }
  }

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newName.trim() || !newUrl.trim()) return
    const rec: OpdsCatalogRecord = {
      id: uid(),
      name: newName.trim(),
      url: newUrl.trim(),
      username: newUser.trim() || undefined,
      password: newPass || undefined,
      createdAt: Date.now(),
    }
    await db.opdsCatalogs.put(rec)
    setSelectedSourceId(rec.id)
    setNewName('')
    setNewUrl('')
    setNewUser('')
    setNewPass('')
    setAddOpen(false)
    toast.success(`Đã thêm kho sách “${rec.name}”`)
  }

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const q = searchQuery.trim()
    if (!q || !feed?.searchTemplate) return
    const resolved = feed.searchTemplate.includes('{searchTerms}')
      ? feed.searchTemplate.replace('{searchTerms}', encodeURIComponent(q))
      : `${feed.searchTemplate}${feed.searchTemplate.includes('?') ? '&' : '?'}query=${encodeURIComponent(q)}`
    void loadFeedUrl(resolved, `Tìm: ${q}`, true)
  }

  return (
    <div className="mx-auto max-w-[1160px] space-y-6 px-4 py-6 sm:px-8 sm:py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-[11px] font-semibold text-accent-text">
            <Globe size={13} />
            Chuẩn OPDS 1.2 & OPDS 2.0
          </div>
          <h1 className="mt-2 font-display text-[26px] font-bold tracking-[-0.03em] text-ink sm:text-[32px]">
            Kho sách trực tuyến (OPDS)
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            Duyệt kho sách công cộng hoặc kết nối máy chủ Calibre / Kavita / Komga cá nhân và tải về 1 chạm.
          </p>
        </div>

        <Button size="sm" icon={<Plus size={14} />} onClick={() => setAddOpen(true)}>
          Thêm máy chủ OPDS
        </Button>
      </div>

      {/* Catalog Source Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {sources.map((src) => {
          const active = src.id === activeSource?.id
          return (
            <div key={src.id} className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedSourceId(src.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12px] font-semibold transition',
                  active
                    ? 'border-accent bg-accent-soft text-accent-text'
                    : 'border-line bg-surface text-ink-soft hover:border-ink/25',
                )}
              >
                <Server size={12} />
                {src.name}
              </button>
              {src.custom && (
                <button
                  type="button"
                  onClick={() => void db.opdsCatalogs.delete(src.id)}
                  aria-label={`Xoá ${src.name}`}
                  className="rounded-full p-1 text-muted hover:text-rose-500"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          )
        })}
      </div>

      {/* Breadcrumbs & Feed Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-1 text-[12px]">
          {history.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const prev = history[history.length - 2]
                setHistory((h) => h.slice(0, -1))
                void loadFeedUrl(prev.url, prev.title, false)
              }}
              className="mr-1 inline-flex h-7 w-7 items-center justify-center rounded-full border border-line text-ink-soft hover:bg-surface-2"
              aria-label="Quay lại mục trước"
            >
              <ArrowLeft size={13} />
            </button>
          )}
          {history.map((crumb, idx) => (
            <div key={`${crumb.url}-${idx}`} className="flex items-center gap-1">
              {idx > 0 && <ChevronRight size={12} className="text-muted" />}
              <button
                type="button"
                onClick={() => {
                  setHistory((h) => h.slice(0, idx + 1))
                  void loadFeedUrl(crumb.url, crumb.title, false)
                }}
                className={cn(
                  'truncate rounded-full px-2 py-0.5 font-medium transition hover:bg-surface-2',
                  idx === history.length - 1 ? 'font-semibold text-ink' : 'text-muted',
                )}
              >
                {crumb.title}
              </button>
            </div>
          ))}
        </div>

        {feed?.searchTemplate && (
          <form onSubmit={handleSearchSubmit} className="flex w-full gap-1.5 sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm trong kho sách này…"
                className="h-8 w-full rounded-full border border-line bg-surface-2 pl-8 pr-3 text-[12px] text-ink outline-none focus:border-accent/45"
              />
            </div>
            <Button type="submit" size="sm" variant="secondary">
              Tìm
            </Button>
          </form>
        )}
      </div>

      {/* Feed Content */}
      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 py-16">
          <Spinner className="h-6 w-6" />
          <p className="text-[12.5px] text-muted">Đang tải danh mục OPDS…</p>
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-6 text-center">
          <p className="text-[13px] font-medium text-rose-600 dark:text-rose-300">{error}</p>
          <Button
            size="sm"
            variant="secondary"
            className="mt-3"
            onClick={() => activeSource && void loadFeedUrl(activeSource.url, activeSource.name, false)}
          >
            Thử lại
          </Button>
        </div>
      ) : feed ? (
        <div className="space-y-6">
          {/* Navigation Subsections */}
          {feed.entries.some((e) => e.subsectionHref) && (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {feed.entries
                .filter((e) => e.subsectionHref)
                .map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => void loadFeedUrl(entry.subsectionHref!, entry.title, true)}
                    className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 text-left transition hover:border-accent/40 hover:bg-surface-2/60"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text">
                      <FolderOpen size={16} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-ink">{entry.title}</p>
                      {entry.summary && (
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-muted">{entry.summary}</p>
                      )}
                    </div>
                    <ChevronRight size={15} className="shrink-0 text-muted" />
                  </button>
                ))}
            </div>
          )}

          {/* Downloadable Books Grid */}
          {feed.entries.some((e) => e.acquisitions.length > 0) && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {feed.entries
                .filter((e) => e.acquisitions.length > 0)
                .map((entry) => (
                  <div
                    key={entry.id}
                    className="flex gap-3.5 rounded-2xl border border-line bg-surface p-3.5"
                  >
                    {entry.coverUrl ? (
                      <img
                        src={entry.coverUrl}
                        alt={entry.title}
                        loading="lazy"
                        className="h-28 w-20 shrink-0 rounded-lg border border-line bg-surface-2 object-cover"
                      />
                    ) : (
                      <div className="flex h-28 w-20 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-muted">
                        <BookOpen size={20} />
                      </div>
                    )}
                    <div className="flex min-w-0 flex-1 flex-col justify-between">
                      <div>
                        <h3 className="line-clamp-2 font-display text-[14px] font-semibold leading-snug text-ink">
                          {entry.title}
                        </h3>
                        {entry.author && (
                          <p className="mt-0.5 truncate text-[11.5px] text-muted">{entry.author}</p>
                        )}
                        {entry.summary && (
                          <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-ink-soft">
                            {entry.summary}
                          </p>
                        )}
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {entry.acquisitions.slice(0, 3).map((acq) => {
                          const key = `${entry.id}:${acq.href}`
                          const busy = downloadingKey === key
                          return (
                            <Button
                              key={acq.href}
                              size="sm"
                              variant="secondary"
                              loading={busy}
                              icon={!busy ? <Download size={12} /> : undefined}
                              onClick={() => void handleDownloadBook(entry, acq)}
                              className="h-7 px-2.5 text-[10.5px]"
                            >
                              {acq.formatLabel}
                            </Button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          )}

          {feed.nextUrl && (
            <div className="flex justify-center pt-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void loadFeedUrl(feed.nextUrl!, 'Trang tiếp', true)}
              >
                Tải trang tiếp theo
              </Button>
            </div>
          )}
        </div>
      ) : null}

      {/* Add Custom OPDS Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Thêm máy chủ OPDS"
        description="Kết nối Calibre Content Server, Kavita, Komga hoặc thư viện OPDS bất kỳ."
        size="sm"
      >
        <form onSubmit={(e) => void handleAddSource(e)} className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-muted">Tên gợi nhớ *</span>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ví dụ: Thư viện Calibre ở nhà"
              className="h-9 w-full rounded-xl border border-line bg-surface-2 px-3 text-[13px] text-ink outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-muted">URL Feed OPDS *</span>
            <input
              type="url"
              required
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://example.com/opds"
              className="h-9 w-full rounded-xl border border-line bg-surface-2 px-3 text-[12.5px] text-ink outline-none"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold text-muted">Tài khoản (tuỳ chọn)</span>
              <input
                type="text"
                value={newUser}
                onChange={(e) => setNewUser(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-surface-2 px-3 text-[12px] text-ink outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold text-muted">Mật khẩu</span>
              <input
                type="password"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-surface-2 px-3 text-[12px] text-ink outline-none"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" size="sm" variant="ghost" onClick={() => setAddOpen(false)}>
              Huỷ
            </Button>
            <Button type="submit" size="sm">
              Thêm kho sách
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
