import { db } from '@/lib/db'
import type { OfflineDictionaryRecord } from '@/lib/types'
import { uid } from '@/lib/utils'

export interface DictionaryDefinitionEntry {
  source: string
  partOfSpeech?: string
  definitions: string[]
  examples?: string[]
}

export interface DictionaryLookupResult {
  word: string
  phonetic?: string
  audioUrl?: string
  entries: DictionaryDefinitionEntry[]
  offlineHitCount: number
}

interface ParsedIdxEntry {
  word: string
  lower: string
  offset: number
  size: number
}

interface LoadedStarDictCache {
  entries: ParsedIdxEntry[]
  dictBytes: Uint8Array
}

const starDictCache = new Map<string, LoadedStarDictCache>()

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function parseIfoField(ifoText: string, key: string): string | null {
  const re = new RegExp(`^${key}\\s*=\\s*(.+)$`, 'mi')
  const m = ifoText.match(re)
  return m?.[1]?.trim() ?? null
}

function parseStarDictIndex(idxBuffer: ArrayBuffer, offsetBits = 32): ParsedIdxEntry[] {
  const bytes = new Uint8Array(idxBuffer)
  const view = new DataView(idxBuffer)
  const decoder = new TextDecoder('utf-8', { fatal: false })
  const entries: ParsedIdxEntry[] = []
  let cursor = 0
  const len = bytes.length
  const ptrBytes = offsetBits === 64 ? 12 : 8

  while (cursor < len) {
    const nullPos = bytes.indexOf(0, cursor)
    if (nullPos === -1 || nullPos + 1 + ptrBytes > len) break
    const word = decoder.decode(bytes.subarray(cursor, nullPos)).trim()
    const pos = nullPos + 1
    let offset = 0
    let size = 0
    if (offsetBits === 64) {
      const high = view.getUint32(pos, false)
      const low = view.getUint32(pos + 4, false)
      offset = high * 0x100000000 + low
      size = view.getUint32(pos + 8, false)
    } else {
      offset = view.getUint32(pos, false)
      size = view.getUint32(pos + 4, false)
    }
    if (word && size > 0) {
      entries.push({ word, lower: word.toLowerCase(), offset, size })
    }
    cursor = pos + ptrBytes
  }
  entries.sort((a, b) => (a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0))
  return entries
}

async function ensureStarDictLoaded(record: OfflineDictionaryRecord): Promise<LoadedStarDictCache> {
  const cached = starDictCache.get(record.id)
  if (cached) return cached

  const offsetBits = Number.parseInt(parseIfoField(record.ifoText, 'idxoffsetbits') || '32', 10) || 32
  const entries = parseStarDictIndex(record.idxBuffer, offsetBits)

  const rawBytes = new Uint8Array(await record.dictBlob.arrayBuffer())
  let dictBytes = rawBytes
  if (record.isDictDz) {
    const { gunzipSync } = await import('fflate')
    dictBytes = gunzipSync(rawBytes)
  }
  const bundle = { entries, dictBytes }
  starDictCache.set(record.id, bundle)
  return bundle
}

/**
 * Imports StarDict files (.ifo, .idx, .dict or .dict.dz) selected together by the user.
 */
export async function importStarDictFiles(files: File[]): Promise<OfflineDictionaryRecord> {
  const ifoFile = files.find((f) => f.name.toLowerCase().endsWith('.ifo'))
  const idxFile = files.find((f) => f.name.toLowerCase().endsWith('.idx'))
  const dictDzFile = files.find((f) => f.name.toLowerCase().endsWith('.dict.dz'))
  const dictPlainFile = files.find((f) => f.name.toLowerCase().endsWith('.dict'))
  const dictFile = dictDzFile ?? dictPlainFile

  if (!ifoFile || !idxFile || !dictFile) {
    throw new Error('Vui lòng chọn đủ 3 tệp StarDict: .ifo, .idx và .dict (hoặc .dict.dz).')
  }

  const [ifoText, idxBuffer] = await Promise.all([ifoFile.text(), idxFile.arrayBuffer()])
  const offsetBits = Number.parseInt(parseIfoField(ifoText, 'idxoffsetbits') || '32', 10) || 32
  const entries = parseStarDictIndex(idxBuffer, offsetBits)
  const bookname = parseIfoField(ifoText, 'bookname') || ifoFile.name.replace(/\.ifo$/i, '')
  const wordcountRaw = Number.parseInt(parseIfoField(ifoText, 'wordcount') || '', 10)
  const wordCount = Number.isFinite(wordcountRaw) && wordcountRaw > 0 ? wordcountRaw : entries.length

  const record: OfflineDictionaryRecord = {
    id: uid(),
    name: bookname,
    lang: /viet|anh-việt|việt-anh|tdtv/i.test(bookname) ? 'vi' : 'en',
    wordCount,
    ifoText,
    idxBuffer,
    dictBlob: dictFile,
    isDictDz: Boolean(dictDzFile),
    createdAt: Date.now(),
  }

  // Validate decompression early so broken archives fail on import rather than first lookup.
  await ensureStarDictLoaded(record)
  await db.dictionaries.put(record)
  return record
}

export async function removeStarDict(id: string): Promise<void> {
  starDictCache.delete(id)
  await db.dictionaries.delete(id)
}

function binarySearchPrefixMatches(entries: ParsedIdxEntry[], targetLower: string): ParsedIdxEntry[] {
  let lo = 0
  let hi = entries.length - 1
  let firstMatch = -1

  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const val = entries[mid].lower
    if (val === targetLower) {
      firstMatch = mid
      hi = mid - 1
    } else if (val < targetLower) {
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  if (firstMatch === -1) return []
  const matches: ParsedIdxEntry[] = []
  for (let i = firstMatch; i < entries.length && matches.length < 5; i += 1) {
    if (entries[i].lower !== targetLower) break
    matches.push(entries[i])
  }
  return matches
}

export async function lookupOfflineStarDict(word: string): Promise<DictionaryDefinitionEntry[]> {
  const dicts = await db.dictionaries.toArray()
  if (dicts.length === 0) return []

  const clean = word.trim()
  const candidates = Array.from(
    new Set([
      clean.toLowerCase(),
      clean.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''),
    ]),
  ).filter(Boolean)

  const decoder = new TextDecoder('utf-8', { fatal: false })
  const out: DictionaryDefinitionEntry[] = []

  for (const dict of dicts) {
    try {
      const loaded = await ensureStarDictLoaded(dict)
      for (const candidate of candidates) {
        const hits = binarySearchPrefixMatches(loaded.entries, candidate)
        if (hits.length === 0) continue
        const defs: string[] = []
        for (const hit of hits) {
          const slice = loaded.dictBytes.subarray(hit.offset, hit.offset + hit.size)
          const text = stripHtmlTags(decoder.decode(slice))
          if (text) defs.push(text)
        }
        if (defs.length > 0) {
          out.push({
            source: `StarDict · ${dict.name}`,
            definitions: defs,
          })
          break
        }
      }
    } catch {
      // skip corrupt dictionary
    }
  }

  return out
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<unknown | null> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

export async function lookupOnlineDictionary(word: string): Promise<{
  phonetic?: string
  audioUrl?: string
  entries: DictionaryDefinitionEntry[]
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { entries: [] }
  }

  const clean = word.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  if (!clean) return { entries: [] }

  const entries: DictionaryDefinitionEntry[] = []
  let phonetic: string | undefined
  let audioUrl: string | undefined
  const looksAsciiWord = /^[a-zA-Z'-]+$/.test(clean)

  const [enDictData, viWikiSummary] = await Promise.all([
    looksAsciiWord
      ? fetchJsonWithTimeout(
          `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean.toLowerCase())}`,
        )
      : Promise.resolve(null),
    fetchJsonWithTimeout(
      `https://vi.wiktionary.org/api/rest_v1/page/summary/${encodeURIComponent(clean.toLowerCase())}`,
    ),
  ])

  if (Array.isArray(enDictData) && enDictData.length > 0) {
    const first = enDictData[0] as {
      phonetic?: string
      phonetics?: Array<{ text?: string; audio?: string }>
      meanings?: Array<{
        partOfSpeech?: string
        definitions?: Array<{ definition?: string; example?: string }>
      }>
    }
    phonetic =
      first.phonetic || first.phonetics?.find((p) => p.text)?.text || undefined
    audioUrl = first.phonetics?.find((p) => p.audio)?.audio || undefined

    for (const meaning of first.meanings ?? []) {
      const defs = (meaning.definitions ?? [])
        .map((d) => d.definition?.trim() || '')
        .filter(Boolean)
        .slice(0, 4)
      const examples = (meaning.definitions ?? [])
        .map((d) => d.example?.trim() || '')
        .filter(Boolean)
        .slice(0, 2)
      if (defs.length > 0) {
        entries.push({
          source: 'Free Dictionary (EN)',
          partOfSpeech: meaning.partOfSpeech,
          definitions: defs,
          examples: examples.length > 0 ? examples : undefined,
        })
      }
    }
  }

  if (viWikiSummary && typeof viWikiSummary === 'object') {
    const summaryObj = viWikiSummary as { extract?: string; description?: string }
    const text = summaryObj.extract?.trim() || summaryObj.description?.trim()
    if (text) {
      entries.push({
        source: 'Wiktionary Tiếng Việt',
        definitions: [text],
      })
    }
  }

  if (entries.length === 0) {
    const viWikiEncyclopedic = await fetchJsonWithTimeout(
      `https://vi.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(clean)}`,
    )
    if (viWikiEncyclopedic && typeof viWikiEncyclopedic === 'object') {
      const summaryObj = viWikiEncyclopedic as { extract?: string }
      const text = summaryObj.extract?.trim()
      if (text) {
        entries.push({
          source: 'Wikipedia Tiếng Việt',
          definitions: [text],
        })
      }
    }
  }

  return { phonetic, audioUrl, entries }
}

/**
 * Local-first dictionary lookup: checks offline StarDict dictionaries first,
 * then enriches with Free Dictionary & Wiktionary when online.
 */
export async function lookupWord(word: string): Promise<DictionaryLookupResult> {
  const clean = word.trim()
  const offlineEntries = await lookupOfflineStarDict(clean)
  const online = await lookupOnlineDictionary(clean)

  return {
    word: clean,
    phonetic: online.phonetic,
    audioUrl: online.audioUrl,
    entries: [...offlineEntries, ...online.entries],
    offlineHitCount: offlineEntries.length,
  }
}

export function normalizeDictionaryQuery(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  const firstToken = trimmed.split(' ')[0] ?? trimmed
  if (trimmed.length <= 28 && trimmed.split(' ').length <= 3) {
    return trimmed
  }
  return firstToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}
