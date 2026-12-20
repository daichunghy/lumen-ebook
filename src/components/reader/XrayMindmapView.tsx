import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  BookMarked,
  Clock,
  Download,
  GitFork,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react'
import { Button, Spinner } from '@/components/ui/Button'
import type { AiConfig } from '@/lib/aiConfig'
import type { PdfAgentContext } from '@/lib/aiPdfAgent'
import {
  generateBookXray,
  generateChapterMindmap,
  loadCachedMindmap,
  loadCachedXray,
  type MindmapNode,
  type XrayData,
} from '@/lib/aiXray'
import { downloadTextFile, slugifyFilename } from '@/lib/exportNotes'

interface XrayViewProps {
  bookId: string
  numPages: number
  currentPage: number
  aiConfig: AiConfig
  configured: boolean
  agentContext: PdfAgentContext
  onJumpPage: (page: number) => void
  onOpenSetup: () => void
}

export function XrayPanelView({
  bookId,
  numPages,
  currentPage,
  aiConfig,
  configured,
  agentContext,
  onJumpPage,
  onOpenSetup,
}: XrayViewProps) {
  const [data, setData] = useState<XrayData | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    void loadCachedXray(bookId).then((cached) => {
      if (!cancelled) setData(cached)
    })
    return () => {
      cancelled = true
    }
  }, [bookId])

  const handleGenerate = async () => {
    if (!configured) {
      onOpenSetup()
      return
    }
    setLoading(true)
    try {
      const next = await generateBookXray(aiConfig, agentContext, currentPage)
      setData(next)
      toast.success(`Đã cập nhật X-Ray không tiết lộ nội dung (đến trang ${currentPage})`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể tạo dữ liệu X-Ray.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-3 p-3 text-[12px]">
      <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck size={13} />
              X-Ray An Toàn (Chống Spoiler)
            </p>
            <p className="mt-0.5 text-[11px] leading-snug reader-muted">
              Chỉ tổng hợp nhân vật, địa danh & thuật ngữ xuất hiện từ trang 1 đến trang {currentPage}/{numPages}.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            icon={loading ? <Spinner className="h-3.5 w-3.5" /> : <RefreshCw size={12} />}
            onClick={() => void handleGenerate()}
            disabled={loading}
          >
            {data ? 'Cập nhật' : 'Phân tích'}
          </Button>
        </div>
      </div>

      {!data && !loading && (
        <div className="rounded-2xl border border-dashed border-[var(--reader-line)] p-6 text-center reader-muted">
          <Sparkles size={20} className="mx-auto mb-2 opacity-60" />
          Nhấn “Phân tích” để Lumen lập hồ sơ nhân vật, bối cảnh và dòng thời gian tới đúng trang bạn đang đọc.
        </div>
      )}

      {data && (
        <div className="space-y-3">
          {data.summary && (
            <div className="rounded-2xl border border-[var(--reader-line)] bg-[var(--reader-hover)]/45 p-3">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider reader-muted">
                Diễn biến đến trang {data.upToPage}
              </p>
              <p className="leading-relaxed">{data.summary}</p>
            </div>
          )}

          {data.characters.length > 0 && (
            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wider reader-muted">
                <Users size={12} /> Nhân vật ({data.characters.length})
              </p>
              {data.characters.map((ch, idx) => (
                <div
                  key={`${ch.name}-${idx}`}
                  className="rounded-xl border border-[var(--reader-line)] bg-[var(--reader-panel-solid)] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{ch.name}</span>
                    <div className="flex items-center gap-1.5">
                      {ch.role && (
                        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent-text">
                          {ch.role}
                        </span>
                      )}
                      {ch.firstPage && (
                        <button
                          type="button"
                          onClick={() => onJumpPage(ch.firstPage!)}
                          className="rounded-full border border-[var(--reader-line)] px-1.5 py-0.5 text-[10px] tabular-nums reader-muted hover:text-current"
                        >
                          Tr. {ch.firstPage}
                        </button>
                      )}
                    </div>
                  </div>
                  {ch.description && <p className="mt-1 text-[11.5px] reader-muted">{ch.description}</p>}
                </div>
              ))}
            </div>
          )}

          {data.places.length > 0 && (
            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wider reader-muted">
                <MapPin size={12} /> Địa danh & Bối cảnh ({data.places.length})
              </p>
              {data.places.map((pl, idx) => (
                <div
                  key={`${pl.name}-${idx}`}
                  className="rounded-xl border border-[var(--reader-line)] bg-[var(--reader-panel-solid)] p-2.5"
                >
                  <p className="font-semibold">{pl.name}</p>
                  <p className="mt-0.5 text-[11.5px] reader-muted">{pl.description}</p>
                </div>
              ))}
            </div>
          )}

          {data.terms.length > 0 && (
            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wider reader-muted">
                <BookMarked size={12} /> Thuật ngữ / Khái niệm ({data.terms.length})
              </p>
              {data.terms.map((tm, idx) => (
                <div
                  key={`${tm.term}-${idx}`}
                  className="rounded-xl border border-[var(--reader-line)] bg-[var(--reader-panel-solid)] p-2.5"
                >
                  <p className="font-semibold">{tm.term}</p>
                  <p className="mt-0.5 text-[11.5px] reader-muted">{tm.definition}</p>
                </div>
              ))}
            </div>
          )}

          {data.timeline.length > 0 && (
            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-wider reader-muted">
                <Clock size={12} /> Dòng sự kiện ({data.timeline.length})
              </p>
              <div className="space-y-1.5 border-l-2 border-accent/35 pl-3">
                {data.timeline.map((item, idx) => (
                  <div key={idx} className="text-[11.5px]">
                    {item.page && (
                      <button
                        type="button"
                        onClick={() => onJumpPage(item.page!)}
                        className="mr-1.5 font-semibold text-accent-text hover:underline"
                      >
                        [Tr. {item.page}]
                      </button>
                    )}
                    <span>{item.event}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

interface PositionedNode {
  id: string
  label: string
  note?: string
  depth: number
  x: number
  y: number
  parentX?: number
  parentY?: number
  branchColor: string
}

const BRANCH_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6']

function layoutHorizontalTree(root: MindmapNode): {
  nodes: PositionedNode[]
  width: number
  height: number
} {
  const nodes: PositionedNode[] = []
  const rowGap = 44
  const colGap = 190

  // Compute leaf count vertically to assign crisp non-overlapping Y slots
  function countLeaves(node: MindmapNode): number {
    if (!node.children || node.children.length === 0) return 1
    return node.children.reduce((sum, ch) => sum + countLeaves(ch), 0)
  }

  let cursorY = 36

  function place(
    node: MindmapNode,
    depth: number,
    parent: PositionedNode | null,
    color: string,
    idPrefix: string,
  ): PositionedNode {
    const children = node.children ?? []
    const x = 110 + depth * colGap

    if (children.length === 0) {
      const y = cursorY
      cursorY += rowGap
      const placed: PositionedNode = {
        id: idPrefix,
        label: node.label,
        note: node.note,
        depth,
        x,
        y,
        parentX: parent?.x,
        parentY: parent?.y,
        branchColor: color,
      }
      nodes.push(placed)
      return placed
    }

    const totalLeaves = countLeaves(node)
    const startCursor = cursorY
    const placedSelf: PositionedNode = {
      id: idPrefix,
      label: node.label,
      note: node.note,
      depth,
      x,
      y: startCursor + ((totalLeaves - 1) * rowGap) / 2,
      parentX: parent?.x,
      parentY: parent?.y,
      branchColor: color,
    }
    nodes.push(placedSelf)

    children.forEach((child, idx) => {
      const childColor = depth === 0 ? BRANCH_COLORS[idx % BRANCH_COLORS.length] : color
      place(child, depth + 1, placedSelf, childColor, `${idPrefix}-${idx}`)
    })

    return placedSelf
  }

  place(root, 0, null, '#4f46e5', 'root')
  const maxX = Math.max(540, ...nodes.map((n) => n.x + 150))
  const maxY = Math.max(260, cursorY + 24)
  return { nodes, width: maxX, height: maxY }
}

export function MindmapPanelView({
  bookId,
  bookTitle,
  currentPage,
  aiConfig,
  configured,
  agentContext,
  onOpenSetup,
}: {
  bookId: string
  bookTitle: string
  currentPage: number
  aiConfig: AiConfig
  configured: boolean
  agentContext: PdfAgentContext
  onOpenSetup: () => void
}) {
  const [root, setRoot] = useState<MindmapNode | null>(null)
  const [cachedPage, setCachedPage] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [scale, setScale] = useState(1)
  const [selectedNode, setSelectedNode] = useState<PositionedNode | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    let cancelled = false
    void loadCachedMindmap(bookId).then((cached) => {
      if (!cancelled && cached) {
        setRoot(cached.root)
        setCachedPage(cached.page)
      }
    })
    return () => {
      cancelled = true
    }
  }, [bookId])

  const layout = useMemo(() => (root ? layoutHorizontalTree(root) : null), [root])

  const handleGenerate = async () => {
    if (!configured) {
      onOpenSetup()
      return
    }
    setLoading(true)
    setSelectedNode(null)
    try {
      const tree = await generateChapterMindmap(aiConfig, agentContext, currentPage)
      setRoot(tree)
      setCachedPage(currentPage)
      toast.success('Đã tạo sơ đồ tư duy AI cho phần đang đọc')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể tạo sơ đồ tư duy.')
    } finally {
      setLoading(false)
    }
  }

  const handleDownloadSvg = () => {
    const svg = svgRef.current
    if (!svg) return
    const serializer = new XMLSerializer()
    const rawSvg = serializer.serializeToString(svg)
    downloadTextFile(`${slugifyFilename(bookTitle)}-mindmap.svg`, rawSvg, 'image/svg+xml;charset=utf-8')
    toast.success('Đã tải sơ đồ tư duy (.svg)')
  }

  return (
    <div className="space-y-3 p-3 text-[12px]">
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--reader-line)] bg-[var(--reader-hover)]/45 p-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold">
            <GitFork size={13} className="text-accent-text" />
            Sơ đồ tư duy chương hiện tại
          </p>
          <p className="mt-0.5 text-[10.5px] reader-muted">
            {cachedPage ? `Dựa trên vị trí trang ${cachedPage}` : `Quanh trang ${currentPage}`}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {root && (
            <button
              type="button"
              onClick={handleDownloadSvg}
              title="Tải ảnh SVG"
              className="reader-btn h-8 w-8 rounded-full border border-[var(--reader-line)]"
            >
              <Download size={13} />
            </button>
          )}
          <Button
            size="sm"
            variant="secondary"
            icon={loading ? <Spinner className="h-3.5 w-3.5" /> : <Sparkles size={12} />}
            onClick={() => void handleGenerate()}
            disabled={loading}
          >
            {root ? 'Tạo lại' : 'Tạo sơ đồ'}
          </Button>
        </div>
      </div>

      {!layout && !loading && (
        <div className="rounded-2xl border border-dashed border-[var(--reader-line)] p-6 text-center reader-muted">
          <GitFork size={20} className="mx-auto mb-2 opacity-60" />
          Nhấn “Tạo sơ đồ” để AI tóm lược cấu trúc chương đang đọc thành bản đồ SVG trực quan.
        </div>
      )}

      {layout && (
        <>
          <div className="flex items-center justify-between px-1 text-[11px] reader-muted">
            <span>Nhấn nút bất kỳ để xem ghi chú chi tiết</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.6, Math.round((s - 0.15) * 100) / 100))}
                className="reader-btn h-6 w-6 border border-[var(--reader-line)]"
                aria-label="Thu nhỏ sơ đồ"
              >
                <Minus size={11} />
              </button>
              <span className="w-10 text-center tabular-nums">{Math.round(scale * 100)}%</span>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(1.8, Math.round((s + 0.15) * 100) / 100))}
                className="reader-btn h-6 w-6 border border-[var(--reader-line)]"
                aria-label="Phóng to sơ đồ"
              >
                <Plus size={11} />
              </button>
            </div>
          </div>

          <div className="max-h-[360px] overflow-auto rounded-2xl border border-[var(--reader-line)] bg-[var(--reader-panel-solid)] p-2">
            <svg
              ref={svgRef}
              width={layout.width * scale}
              height={layout.height * scale}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="select-none"
            >
              {/* Bezier branch edges */}
              {layout.nodes
                .filter((n) => n.parentX !== undefined && n.parentY !== undefined)
                .map((n) => {
                  const midX = ((n.parentX ?? 0) + n.x) / 2
                  return (
                    <path
                      key={`edge-${n.id}`}
                      d={`M ${n.parentX} ${n.parentY} C ${midX} ${n.parentY}, ${midX} ${n.y}, ${n.x} ${n.y}`}
                      fill="none"
                      stroke={n.branchColor}
                      strokeOpacity={0.48}
                      strokeWidth={2}
                    />
                  )
                })}

              {/* Mindmap interactive nodes */}
              {layout.nodes.map((n) => {
                const label = n.label.length > 26 ? `${n.label.slice(0, 24)}…` : n.label
                const pillW = Math.max(112, Math.min(182, label.length * 6.8 + 24))
                const pillH = n.depth === 0 ? 34 : 28
                const selected = selectedNode?.id === n.id
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x}, ${n.y})`}
                    className="cursor-pointer"
                    onClick={() => setSelectedNode(n)}
                  >
                    <rect
                      x={-pillW / 2}
                      y={-pillH / 2}
                      width={pillW}
                      height={pillH}
                      rx={pillH / 2}
                      fill={n.depth === 0 ? n.branchColor : selected ? n.branchColor : '#ffffff'}
                      fillOpacity={n.depth === 0 || selected ? 0.94 : 0.9}
                      stroke={n.branchColor}
                      strokeWidth={selected ? 2.5 : 1.5}
                    />
                    <text
                      x={0}
                      y={4}
                      textAnchor="middle"
                      fontSize={n.depth === 0 ? 12 : 11}
                      fontWeight={n.depth <= 1 ? 600 : 500}
                      fill={n.depth === 0 || selected ? '#ffffff' : '#18181b'}
                    >
                      {label}
                    </text>
                  </g>
                )
              })}
            </svg>
          </div>

          {selectedNode && (
            <div className="rounded-2xl border border-accent/35 bg-accent-soft/45 p-3">
              <p className="font-semibold text-ink">{selectedNode.label}</p>
              {selectedNode.note ? (
                <p className="mt-1 text-[11.5px] leading-relaxed text-ink-soft">{selectedNode.note}</p>
              ) : (
                <p className="mt-1 text-[11px] reader-muted">Không có ghi chú mở rộng cho nhánh này.</p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
