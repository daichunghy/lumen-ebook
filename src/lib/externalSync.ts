import {
  db,
  exportLocalLibraryBackup,
  getBooksForOwner,
  importLocalLibraryBackup,
  LOCAL_OWNER,
  saveReadingProgress,
  type LocalLibraryBackupPayload,
} from '@/lib/db'
import { fetchWithCorsRelay } from '@/lib/fetchProxy'
import type { Book } from '@/lib/types'
import { clamp } from '@/lib/utils'

const WEBDAV_STORAGE_KEY = 'lumen.webdav.v1'
const KOSYNC_STORAGE_KEY = 'lumen.kosync.v1'

export interface WebDavConfig {
  url: string
  username: string
  password: string
}

export interface KosyncConfig {
  serverUrl: string
  username: string
  password: string
}

export function loadWebDavConfig(): WebDavConfig {
  try {
    const raw = window.localStorage.getItem(WEBDAV_STORAGE_KEY)
    if (raw) {
      return { url: '', username: '', password: '', ...(JSON.parse(raw) as Partial<WebDavConfig>) }
    }
  } catch {
    // ignore
  }
  return { url: '', username: '', password: '' }
}

export function saveWebDavConfig(cfg: WebDavConfig) {
  window.localStorage.setItem(WEBDAV_STORAGE_KEY, JSON.stringify(cfg))
}

export function loadKosyncConfig(): KosyncConfig {
  try {
    const raw = window.localStorage.getItem(KOSYNC_STORAGE_KEY)
    if (raw) {
      return {
        serverUrl: 'https://sync.koreader.rocks',
        username: '',
        password: '',
        ...(JSON.parse(raw) as Partial<KosyncConfig>),
      }
    }
  } catch {
    // ignore
  }
  return { serverUrl: 'https://sync.koreader.rocks', username: '', password: '' }
}

export function saveKosyncConfig(cfg: KosyncConfig) {
  window.localStorage.setItem(KOSYNC_STORAGE_KEY, JSON.stringify(cfg))
}

function basicAuthHeader(username: string, password: string): Record<string, string> {
  if (!username) return {}
  return { Authorization: `Basic ${btoa(unescape(encodeURIComponent(`${username}:${password}`)))}` }
}

function webDavBackupUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  return clean.endsWith('.json') ? clean : `${clean}/lumen-backup.json`
}

export async function testWebDavConnection(cfg: WebDavConfig): Promise<{ ok: boolean; status: number }> {
  const clean = cfg.url.trim().replace(/\/+$/, '')
  if (!clean) throw new Error('Hãy nhập URL máy chủ WebDAV (Nextcloud / Koofr / TeraCLOUD).')
  const { response } = await fetchWithCorsRelay(clean, {
    method: 'PROPFIND',
    dav: true,
    headers: {
      Depth: '0',
      ...basicAuthHeader(cfg.username, cfg.password),
    },
  })
  return { ok: response.ok || response.status === 207, status: response.status }
}

export async function pushWebDavBackup(
  cfg: WebDavConfig,
  ownerId = LOCAL_OWNER,
): Promise<{ books: number }> {
  const target = webDavBackupUrl(cfg.url)
  const payload = await exportLocalLibraryBackup(ownerId)
  const json = JSON.stringify(payload, null, 2)
  const { response } = await fetchWithCorsRelay(target, {
    method: 'PUT',
    dav: true,
    headers: {
      'Content-Type': 'application/json;charset=utf-8',
      ...basicAuthHeader(cfg.username, cfg.password),
    },
    body: json,
  })
  if (!response.ok && response.status !== 201 && response.status !== 204) {
    throw new Error(`Đẩy sao lưu WebDAV thất bại (HTTP ${response.status}).`)
  }
  return { books: payload.books.length }
}

export async function pullWebDavBackup(
  cfg: WebDavConfig,
  ownerId = LOCAL_OWNER,
): Promise<{ booksRestored: number; profilesRestored: number }> {
  const target = webDavBackupUrl(cfg.url)
  const { response } = await fetchWithCorsRelay(target, {
    method: 'GET',
    dav: true,
    headers: basicAuthHeader(cfg.username, cfg.password),
  })
  if (!response.ok) {
    throw new Error(`Không tải được bản sao lưu WebDAV (HTTP ${response.status}).`)
  }
  const payload = (await response.json()) as LocalLibraryBackupPayload
  return importLocalLibraryBackup(payload, ownerId)
}

/**
 * Pure-JS standard RFC 1321 MD5 digest (hex lowercase) used by KOReader KOSync API
 * for partial file fingerprinting & password hashing.
 */
export function md5Hex(data: Uint8Array): string {
  const k = new Int32Array([
    -680876936, -389564586, 606105819, -1044525330, -176418897, 1200080426, -1473231341, -45705983,
    1770035416, -1958414417, -42063, -1990404162, 1804603682, -40341101, -1502002290, 1236535329,
    -165796510, -1069501632, 643717713, -373897302, -701558691, 38016083, -660478335, -405537848,
    568446438, -1019803690, -187363961, 1163531501, -1444681467, -51403784, 1735328473, -1926607734,
    -378558, -2022574463, 1839030562, -35309556, -1530992060, 1272893353, -155497632, -1094730640,
    681279174, -358537222, -722521979, 76029189, -640364487, -421815835, 530742520, -995338651,
    -198630844, 1126891415, -1416354905, -57434055, 1700485571, -1894986606, -1051523, -2054922799,
    1873313359, -30611744, -1560198380, 1309151649, -145523070, -1120210379, 718787259, -343485551,
  ])
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]

  const bitLen = data.length * 8
  const paddedLen = (((data.length + 8) >> 6) + 1) << 6
  const padded = new Uint8Array(paddedLen)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, bitLen >>> 0, true)
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true)

  let a0 = 0x67452301 | 0
  let b0 = 0xefcdab89 | 0
  let c0 = 0x98badcfe | 0
  let d0 = 0x10325476 | 0

  for (let offset = 0; offset < paddedLen; offset += 64) {
    let a = a0
    let b = b0
    let c = c0
    let d = d0

    for (let i = 0; i < 64; i += 1) {
      let f = 0
      let g = 0
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const word = view.getInt32(offset + g * 4, true)
      const temp = (a + f + k[i] + word) | 0
      const rot = (temp << s[i]) | (temp >>> (32 - s[i]))
      a = d
      d = c
      c = b
      b = (b + rot) | 0
    }

    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }

  const toHex = (val: number) => {
    let out = ''
    for (let j = 0; j < 4; j += 1) {
      out += ((val >>> (j * 8)) & 0xff).toString(16).padStart(2, '0')
    }
    return out
  }
  return toHex(a0) + toHex(b0) + toHex(c0) + toHex(d0)
}

/**
 * Computes KOReader's partial MD5 file digest (samples 1024-byte blocks at offsets 1024 * 4^i for i = -1..10).
 */
export async function computeKoreaderPartialMd5(blob: Blob): Promise<string> {
  const chunkSize = 1024
  const chunks: Uint8Array[] = []
  let total = 0

  for (let i = -1; i <= 10; i += 1) {
    const start = i === -1 ? 0 : chunkSize * Math.pow(4, i)
    if (start >= blob.size) break
    const slice = blob.slice(start, Math.min(blob.size, start + chunkSize))
    const buf = new Uint8Array(await slice.arrayBuffer())
    chunks.push(buf)
    total += buf.length
  }

  const combined = new Uint8Array(total)
  let pos = 0
  for (const ch of chunks) {
    combined.set(ch, pos)
    pos += ch.length
  }
  return md5Hex(combined)
}

function kosyncHeaders(cfg: KosyncConfig): Record<string, string> {
  const passHash = md5Hex(new TextEncoder().encode(cfg.password))
  return {
    Accept: 'application/vnd.koreader.v1+json',
    'Content-Type': 'application/json',
    'x-auth-user': cfg.username.trim(),
    'x-auth-key': passHash,
  }
}

export async function testKosyncAuth(cfg: KosyncConfig): Promise<boolean> {
  const base = cfg.serverUrl.trim().replace(/\/+$/, '')
  if (!base || !cfg.username.trim()) {
    throw new Error('Hãy nhập Server URL và tên tài khoản KOReader.')
  }
  const { response } = await fetchWithCorsRelay(`${base}/users/auth`, {
    method: 'GET',
    headers: kosyncHeaders(cfg),
  })
  return response.ok
}

export async function syncBookWithKosync(
  book: Book,
  cfg: KosyncConfig,
): Promise<'pushed' | 'pulled' | 'equal'> {
  const base = cfg.serverUrl.trim().replace(/\/+$/, '')
  const fileRec = await db.files.get(book.id)
  if (!fileRec?.blob) {
    throw new Error(`Không có dữ liệu tệp cục bộ cho “${book.title}”.`)
  }
  const digest = await computeKoreaderPartialMd5(fileRec.blob)
  const headers = kosyncHeaders(cfg)

  const getRes = await fetchWithCorsRelay(`${base}/syncs/progress/${digest}`, {
    method: 'GET',
    headers,
  })

  let remotePct = -1
  let remoteTimestamp = 0
  if (getRes.response.ok) {
    const remote = (await getRes.response.json()) as {
      percentage?: number
      timestamp?: number
    }
    if (typeof remote.percentage === 'number') remotePct = remote.percentage
    if (typeof remote.timestamp === 'number') remoteTimestamp = remote.timestamp * 1000
  }

  const localPct = clamp(book.progress.percent || 0, 0, 1)
  const localUpdatedAt = book.progress.updatedAt || book.updatedAt || 0

  if (remotePct > 0 && remoteTimestamp > localUpdatedAt + 5000 && Math.abs(remotePct - localPct) > 0.005) {
    const nextPage = clamp(Math.round(remotePct * Math.max(1, book.pageCount)), 1, Math.max(1, book.pageCount))
    await saveReadingProgress(book.id, nextPage, remotePct, 0)
    return 'pulled'
  }

  if (Math.abs(localPct - remotePct) <= 0.005 && remotePct >= 0) {
    return 'equal'
  }

  const putRes = await fetchWithCorsRelay(`${base}/syncs/progress`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      document: digest,
      percentage: localPct,
      progress: book.progress.cfi || String(book.progress.page || 1),
      device: 'Lumen Web Reader',
      device_id: 'lumen-pwa',
    }),
  })
  if (!putRes.response.ok) {
    throw new Error(`KOSync từ chối cập nhật tiến độ (HTTP ${putRes.response.status}).`)
  }
  return 'pushed'
}

export async function syncAllBooksWithKosync(
  cfg: KosyncConfig,
  ownerId = LOCAL_OWNER,
): Promise<{ synced: number }> {
  const books = await getBooksForOwner(ownerId)
  let synced = 0
  for (const book of books) {
    if (book.progress.percent <= 0) continue
    try {
      const outcome = await syncBookWithKosync(book, cfg)
      if (outcome !== 'equal') synced += 1
    } catch {
      // skip individual cloud-only or rejected files
    }
  }
  return { synced }
}
