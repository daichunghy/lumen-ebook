import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Plus, RefreshCw, Trash2, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, IconButton } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { db } from '@/lib/db'
import { DEFAULT_CONVERT_PRESETS, seedDefaultConvertPresetsIfEmpty } from '@/lib/textNovel'
import type { TextReplaceRule } from '@/lib/types'
import { cn, uid } from '@/lib/utils'

interface ReplaceRulesModalProps {
  open: boolean
  bookId: string
  onClose: () => void
  onApplied?: () => void
}

export function ReplaceRulesModal({
  open,
  bookId,
  onClose,
  onApplied,
}: ReplaceRulesModalProps) {
  const [name, setName] = useState('')
  const [pattern, setPattern] = useState('')
  const [replacement, setReplacement] = useState('')
  const [isRegex, setIsRegex] = useState(false)
  const [scope, setScope] = useState<'book' | 'global'>('book')

  useEffect(() => {
    if (open) {
      void seedDefaultConvertPresetsIfEmpty()
    }
  }, [open])

  const rules = useLiveQuery(async () => {
    const all = await db.replaceRules.orderBy('order').toArray()
    return all.filter((r) => r.bookId === '*' || r.bookId === bookId)
  }, [bookId])

  const handleAdd = async () => {
    if (!pattern) {
      toast.error('Hãy nhập cụm từ hoặc biểu thức Regex cần thay thế.')
      return
    }
    if (isRegex) {
      try {
        new RegExp(pattern, 'gim')
      } catch {
        toast.error('Biểu thức Regex chưa hợp lệ.')
        return
      }
    }
    const rule: TextReplaceRule = {
      id: uid(),
      bookId: scope === 'global' ? '*' : bookId,
      name: name.trim() || pattern.slice(0, 32),
      pattern,
      replacement,
      isRegex,
      enabled: true,
      order: Date.now(),
    }
    await db.replaceRules.add(rule)
    setName('')
    setPattern('')
    setReplacement('')
    toast.success('Đã thêm quy tắc làm sạch văn bản')
    onApplied?.()
  }

  const toggleRule = async (rule: TextReplaceRule) => {
    await db.replaceRules.update(rule.id, { enabled: !rule.enabled })
    onApplied?.()
  }

  const removeRule = async (rule: TextReplaceRule) => {
    await db.replaceRules.delete(rule.id)
    onApplied?.()
  }

  const addPreset = async (presetId: string) => {
    const preset = DEFAULT_CONVERT_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    await db.replaceRules.put({
      id: preset.id,
      bookId: '*',
      name: preset.name,
      pattern: preset.pattern,
      replacement: preset.replacement,
      isRegex: preset.isRegex,
      enabled: true,
      order: 0,
    })
    toast.success(`Đã bật “${preset.name}”`)
    onApplied?.()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Lọc & Làm mượt truyện Convert"
      description="Áp dụng quy tắc Legado (Regex / Thay thế chữ) khi đọc tệp TXT & Markdown."
      size="lg"
      footer={
        <Button size="sm" icon={<RefreshCw size={13} />} onClick={onClose}>
          Áp dụng & Đóng
        </Button>
      }
    >
      <div className="space-y-4">
        {/* Built-in Vietnamese Convert Presets */}
        <div>
          <p className="mb-2 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">
            <Wand2 size={12} /> Gợi ý chuẩn hoá nhanh
          </p>
          <div className="flex flex-wrap gap-1.5">
            {DEFAULT_CONVERT_PRESETS.map((preset) => {
              const active = rules?.some((r) => r.id === preset.id && r.enabled)
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => void addPreset(preset.id)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-[11px] font-medium transition',
                    active
                      ? 'border-accent/45 bg-accent-soft text-accent-text'
                      : 'border-line bg-surface-2 text-ink-soft hover:border-ink/25',
                  )}
                  title={preset.description}
                >
                  {preset.name}
                </button>
              )
            })}
          </div>
        </div>

        {/* Custom Rule Builder */}
        <div className="space-y-2 rounded-2xl border border-line bg-surface-2/60 p-3.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="Cụm cần thay (VD: Tại hạ hoặc Regex)…"
              className="h-9 rounded-xl border border-line bg-surface px-3 text-[12px] text-ink outline-none focus:border-accent"
            />
            <input
              type="text"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              placeholder="Thay thành (để trống để xoá)…"
              className="h-9 rounded-xl border border-line bg-surface px-3 text-[12px] text-ink outline-none focus:border-accent"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Tên quy tắc (tuỳ chọn)"
              className="h-8 flex-1 rounded-xl border border-line bg-surface px-3 text-[11.5px] text-ink outline-none"
            />
            <label className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-soft">
              <input
                type="checkbox"
                checked={isRegex}
                onChange={(e) => setIsRegex(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Regex
            </label>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as 'book' | 'global')}
              className="h-8 rounded-xl border border-line bg-surface px-2 text-[11.5px] text-ink outline-none"
            >
              <option value="book">Chỉ truyện này</option>
              <option value="global">Mọi truyện TXT</option>
            </select>
            <Button size="sm" icon={<Plus size={13} />} onClick={() => void handleAdd()}>
              Thêm
            </Button>
          </div>
        </div>

        {/* Active Rules List */}
        <div className="space-y-1.5">
          {!rules || rules.length === 0 ? (
            <p className="py-4 text-center text-[12px] text-muted">
              Chưa có quy tắc nào được thiết lập.
            </p>
          ) : (
            rules.map((rule) => (
              <div
                key={rule.id}
                className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-2"
              >
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={() => void toggleRule(rule)}
                  aria-label={`Bật quy tắc ${rule.name}`}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-medium text-ink">{rule.name}</p>
                  <p className="truncate font-mono text-[10.5px] text-muted">
                    {rule.isRegex ? `/${rule.pattern}/` : `“${rule.pattern}”`} →{' '}
                    {rule.replacement ? `“${rule.replacement}”` : '(xoá)'}{' '}
                    {rule.bookId === '*' ? '· Toàn cục' : ''}
                  </p>
                </div>
                <IconButton
                  label="Xoá quy tắc"
                  size="sm"
                  onClick={() => void removeRule(rule)}
                  className="text-red-500"
                >
                  <Trash2 size={13} />
                </IconButton>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}
