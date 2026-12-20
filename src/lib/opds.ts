import { fetchWithCorsRelay } from '@/lib/fetchProxy'

export interface OpdsAcquisitionLink {
  href: string
  type: string
  formatLabel: string
}

export interface OpdsEntry {
  id: string
  title: string
  author: string
  summary: string
  coverUrl: string | null
  subsectionHref: string | null
  acquisitions: OpdsAcquisitionLink[]
}

export interface OpdsFeed {
  title: string
  searchTemplate: string | null
  nextUrl: string | null
  entries: OpdsEntry[]
}

export interface DefaultOpdsSource {
  id: string
  name: string
  url: string
  description: string
}

export const DEFAULT_OPDS_SOURCES: DefaultOpdsSource[] = [
  {
    id: 'gutenberg',
    name: 'Project Gutenberg',
    url: 'https://www.gutenberg.org/ebooks/search.opds/',
    description: 'Hơn 70.000 cuốn sách phạm vi công cộng toàn cầu (EPUB, Kindle, HTML, TXT).',
  },
  {
    id: 'standardebooks',
    name: 'Standard Ebooks (Patron)',
    url: 'https://standardebooks.org/feeds/opds',
    description: 'Sách văn học kinh điển biên tập chuẩn EPUB (cần tài khoản Patron của Standard Ebooks nếu máy chủ yêu cầu đăng nhập).',
  },
]

function resolveHref(href: string | null | undefined, baseUrl: string): string | null {
  if (!href) return null
  try {
    return new URL(href, baseUrl).href
  } catch {
    return href
  }
}

function formatFromMime(type: string, href: string): string | null {
  const t = type.toLowerCase()
  const h = href.toLowerCase()
  if (t.includes('epub') || h.endsWith('.epub')) return 'EPUB'
  if (t.includes('pdf') || h.endsWith('.pdf')) return 'PDF'
  if (t.includes('cbz') || t.includes('comicbook+zip') || h.endsWith('.cbz')) return 'CBZ'
  if (t.includes('cbr') || t.includes('comicbook-rar') || h.endsWith('.cbr')) return 'CBR'
  if (t.includes('mobipocket') || t.includes('azw3') || h.endsWith('.mobi') || h.endsWith('.azw3')) return 'MOBI'
  if (t.includes('fb2') || h.endsWith('.fb2')) return 'FB2'
  if (t.includes('text/plain') || h.endsWith('.txt')) return 'TXT'
  return null
}

function authHeader(username?: string, password?: string): Record<string, string> {
  if (!username) return {}
  const token = btoa(unescape(encodeURIComponent(`${username}:${password ?? ''}`)))
  return { Authorization: `Basic ${token}` }
}

function parseOpds2Json(raw: Record<string, unknown>, baseUrl: string): OpdsFeed {
  const meta = (raw.metadata as { title?: string } | undefined) ?? {}
  const links = Array.isArray(raw.links) ? (raw.links as Array<{ rel?: string; href?: string; templated?: boolean }>) : []
  const searchLink = links.find((l) => l.rel === 'search')
  const nextLink = links.find((l) => l.rel === 'next')

  const entries: OpdsEntry[] = []
  const nav = Array.isArray(raw.navigation) ? (raw.navigation as Array<Record<string, unknown>>) : []
  for (const item of nav) {
    const href = resolveHref(item.href as string | undefined, baseUrl)
    if (!href) continue
    entries.push({
      id: href,
      title: String(item.title ?? 'Danh mục'),
      author: '',
      summary: '',
      coverUrl: null,
      subsectionHref: href,
      acquisitions: [],
    })
  }

  const pubs = Array.isArray(raw.publications) ? (raw.publications as Array<Record<string, unknown>>) : []
  for (let i = 0; i < pubs.length; i += 1) {
    const pub = pubs[i]
    const pMeta = (pub.metadata as Record<string, unknown> | undefined) ?? {}
    const authorRaw = pMeta.author
    const author = Array.isArray(authorRaw)
      ? authorRaw.map((a) => (typeof a === 'string' ? a : (a as { name?: string }).name || '')).filter(Boolean).join(', ')
      : typeof authorRaw === 'object' && authorRaw
        ? String((authorRaw as { name?: string }).name ?? '')
        : String(authorRaw ?? '')
    const images = Array.isArray(pub.images) ? (pub.images as Array<{ href?: string }>) : []
    const coverUrl = resolveHref(images[0]?.href, baseUrl)
    const pLinks = Array.isArray(pub.links) ? (pub.links as Array<{ rel?: string | string[]; href?: string; type?: string }>) : []
    const acquisitions: OpdsAcquisitionLink[] = []
    for (const l of pLinks) {
      const href = resolveHref(l.href, baseUrl)
      if (!href) continue
      const label = formatFromMime(l.type || '', href)
      if (label) {
        acquisitions.push({ href, type: l.type || '', formatLabel: label })
      }
    }
    entries.push({
      id: String(pMeta.identifier || pMeta.title || i),
      title: String(pMeta.title ?? 'Không rõ tiêu đề'),
      author,
      summary: String(pMeta.description ?? ''),
      coverUrl,
      subsectionHref: null,
      acquisitions,
    })
  }

  return {
    title: meta.title || 'Danh mục OPDS',
    searchTemplate: searchLink ? resolveHref(searchLink.href, baseUrl) : null,
    nextUrl: nextLink ? resolveHref(nextLink.href, baseUrl) : null,
    entries,
  }
}

function parseOpds1Atom(xmlText: string, baseUrl: string): OpdsFeed {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml')
  const feedTitle = doc.querySelector('feed > title')?.textContent?.trim() || 'Danh mục OPDS'
  const feedLinks = Array.from(doc.querySelectorAll('feed > link'))
  const searchEl = feedLinks.find((l) => l.getAttribute('rel') === 'search')
  const nextEl = feedLinks.find((l) => l.getAttribute('rel') === 'next')

  const entries: OpdsEntry[] = []
  const xmlEntries = Array.from(doc.querySelectorAll('feed > entry'))
  for (let i = 0; i < xmlEntries.length; i += 1) {
    const entry = xmlEntries[i]
    const id = entry.querySelector('id')?.textContent?.trim() || `entry-${i}`
    const title = entry.querySelector('title')?.textContent?.trim() || 'Không rõ tiêu đề'
    const authors = Array.from(entry.querySelectorAll('author > name'))
      .map((n) => n.textContent?.trim() || '')
      .filter(Boolean)
    const summaryRaw =
      entry.querySelector('summary')?.textContent ||
      entry.querySelector('content')?.textContent ||
      ''
    const summary = summaryRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

    const links = Array.from(entry.querySelectorAll('link'))
    let coverUrl: string | null = null
    let subsectionHref: string | null = null
    const acquisitions: OpdsAcquisitionLink[] = []

    for (const l of links) {
      const rel = (l.getAttribute('rel') || '').toLowerCase()
      const type = (l.getAttribute('type') || '').toLowerCase()
      const href = resolveHref(l.getAttribute('href'), baseUrl)
      if (!href) continue

      if (rel.includes('opds-spec.org/image') && !coverUrl) {
        coverUrl = href
        continue
      }
      if (rel.includes('opds-spec.org/acquisition')) {
        const formatLabel = formatFromMime(type, href)
        if (formatLabel) {
          acquisitions.push({ href, type, formatLabel })
        }
        continue
      }
      if (type.includes('application/atom+xml') && !subsectionHref) {
        subsectionHref = href
      }
    }

    entries.push({
      id,
      title,
      author: authors.join(', '),
      summary,
      coverUrl,
      subsectionHref: acquisitions.length === 0 ? subsectionHref : null,
      acquisitions,
    })
  }

  return {
    title: feedTitle,
    searchTemplate: searchEl ? resolveHref(searchEl.getAttribute('href'), baseUrl) : null,
    nextUrl: nextEl ? resolveHref(nextEl.getAttribute('href'), baseUrl) : null,
    entries,
  }
}

export async function fetchOpdsFeed(
  url: string,
  username?: string,
  password?: string,
): Promise<OpdsFeed> {
  const { response, finalUrl } = await fetchWithCorsRelay(url, {
    headers: {
      Accept: 'application/atom+xml, application/opds+json, application/json, application/xml, text/xml',
      ...authHeader(username, password),
    },
  })
  if (!response.ok) {
    throw new Error(`Không thể tải danh mục OPDS (HTTP ${response.status}).`)
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  const text = await response.text()
  const trimmed = text.trim()

  if (contentType.includes('json') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>
    return parseOpds2Json(parsed, finalUrl || url)
  }
  return parseOpds1Atom(trimmed, finalUrl || url)
}

export async function downloadOpdsAcquisition(
  link: OpdsAcquisitionLink,
  bookTitle: string,
  username?: string,
  password?: string,
): Promise<File> {
  const { response } = await fetchWithCorsRelay(link.href, {
    headers: authHeader(username, password),
  })
  if (!response.ok) {
    throw new Error(`Không thể tải tệp sách (HTTP ${response.status}).`)
  }
  const blob = await response.blob()
  const ext = link.formatLabel.toLowerCase()
  const safeName =
    bookTitle
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim()
      .slice(0, 72) || 'opds-book'
  const fileName = `${safeName}.${ext}`
  return new File([blob], fileName, { type: blob.type || link.type || 'application/octet-stream' })
}
