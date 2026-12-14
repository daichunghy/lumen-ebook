import { useEffect, useState, type RefObject } from 'react'

const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

function splitGraphemes(text: string): string[] {
  if (GRAPHEME_SEGMENTER) {
    return Array.from(GRAPHEME_SEGMENTER.segment(text), (s) => s.segment)
  }
  return Array.from(text)
}

const LETTER_OR_DIGIT_RE = /^[\p{L}\p{N}]$/u

/**
 * Splits a single token into [boldPrefix, remainder] safely across Unicode grapheme clusters
 * so Vietnamese combining accents are never split apart.
 */
export function splitWordBionic(word: string): [string, string] {
  const clusters = splitGraphemes(word)
  if (clusters.length === 0) return ['', '']

  const isWordToken = clusters.some((ch) => LETTER_OR_DIGIT_RE.test(ch))
  if (!isWordToken) return ['', word]

  // Count leading letter/digit graphemes for proportional fixation bolding
  let letterCount = 0
  for (const ch of clusters) {
    if (LETTER_OR_DIGIT_RE.test(ch)) letterCount += 1
  }
  if (letterCount <= 1) return [clusters[0], clusters.slice(1).join('')]

  const boldCount =
    letterCount <= 3
      ? 1
      : letterCount <= 6
        ? Math.ceil(letterCount * 0.45)
        : Math.min(5, Math.ceil(letterCount * 0.4))

  let seenLetters = 0
  let cutIndex = 0
  for (let i = 0; i < clusters.length; i += 1) {
    if (LETTER_OR_DIGIT_RE.test(clusters[i])) {
      seenLetters += 1
    }
    cutIndex = i + 1
    if (seenLetters >= boldCount) break
  }

  return [clusters.slice(0, cutIndex).join(''), clusters.slice(cutIndex).join('')]
}

const TOKEN_RE = /(\S+|\s+)/g

export interface BionicSegment {
  bold: string
  rest: string
}

export function buildBionicSegments(text: string): BionicSegment[] {
  const out: BionicSegment[] = []
  const tokens = text.match(TOKEN_RE)
  if (!tokens) return out

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      out.push({ bold: '', rest: token })
    } else {
      const [bold, rest] = splitWordBionic(token)
      out.push({ bold, rest })
    }
  }
  return out
}

const BIONIC_STYLE_ID = 'lumen-bionic-style'
const BIONIC_SPAN_ATTR = 'data-lumen-bionic'

function ensureBionicStyle(doc: Document) {
  if (doc.getElementById(BIONIC_STYLE_ID)) return
  const style = doc.createElement('style')
  style.id = BIONIC_STYLE_ID
  style.textContent = `
    .lumen-bionic { font-weight: 700 !important; }
    .lumen-bionic-rest { opacity: 0.9; }
  `
  doc.head?.appendChild(style)
}

/**
 * Idempotently transforms a Foliate iframe document (or restores original text nodes) for Bionic Reading.
 */
export function applyBionicToDocument(doc: Document | null | undefined, enabled: boolean) {
  if (!doc || !doc.body) return

  // Always unwrap previously wrapped nodes cleanly so toggling off leaves zero artifacts
  const wrapped = doc.body.querySelectorAll(`span[${BIONIC_SPAN_ATTR}]`)
  wrapped.forEach((span) => {
    const raw = span.textContent ?? ''
    span.replaceWith(doc.createTextNode(raw))
  })
  doc.body.normalize()

  if (!enabled) return
  ensureBionicStyle(doc)

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SVG'].includes(parent.tagName)) {
        return NodeFilter.FILTER_REJECT
      }
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })

  const nodes: Text[] = []
  let current = walker.nextNode()
  while (current) {
    nodes.push(current as Text)
    current = walker.nextNode()
  }

  for (const textNode of nodes) {
    const value = textNode.nodeValue ?? ''
    const segments = buildBionicSegments(value)
    if (segments.length === 0) continue

    const wrapper = doc.createElement('span')
    wrapper.setAttribute(BIONIC_SPAN_ATTR, '1')
    for (const seg of segments) {
      if (seg.bold) {
        const b = doc.createElement('b')
        b.className = 'lumen-bionic'
        b.textContent = seg.bold
        wrapper.appendChild(b)
      }
      if (seg.rest) {
        wrapper.appendChild(doc.createTextNode(seg.rest))
      }
    }
    textNode.replaceWith(wrapper)
  }
}

export function extractReadableWords(text: string): string[] {
  return text
    .replace(/\r?\n+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean)
}

/**
 * Computes Optimal Recognition Point (ORP) pivot letter for Spritz-style RSVP reading.
 */
export function splitOrp(word: string): { before: string; pivot: string; after: string } {
  const clusters = splitGraphemes(word)
  if (clusters.length === 0) return { before: '', pivot: '', after: '' }
  if (clusters.length === 1) return { before: '', pivot: clusters[0], after: '' }

  const pivotIndex =
    clusters.length <= 2
      ? 0
      : clusters.length <= 5
        ? 1
        : clusters.length <= 9
          ? 2
          : clusters.length <= 13
            ? 3
            : 4

  const clamped = Math.min(clusters.length - 1, pivotIndex)
  return {
    before: clusters.slice(0, clamped).join(''),
    pivot: clusters[clamped],
    after: clusters.slice(clamped + 1).join(''),
  }
}

/**
 * Smooth requestAnimationFrame auto-scroll controller with auto-pause on manual wheel/touch.
 */
export function useAutoScroll(
  containerRef: RefObject<HTMLElement | null>,
  speed: number,
  enabled: boolean,
) {
  const [playing, setPlaying] = useState(true)

  useEffect(() => {
    const el = containerRef.current
    if (!enabled || speed <= 0 || !playing || !el) return

    let raf = 0
    let last = performance.now()
    const pxPerSec = 38 * speed

    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      el.scrollTop += pxPerSec * dt
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
        setPlaying(false)
        return
      }
      raf = window.requestAnimationFrame(step)
    }

    raf = window.requestAnimationFrame(step)
    const pauseOnUser = () => setPlaying(false)
    el.addEventListener('wheel', pauseOnUser, { passive: true })
    el.addEventListener('touchstart', pauseOnUser, { passive: true })
    return () => {
      window.cancelAnimationFrame(raf)
      el.removeEventListener('wheel', pauseOnUser)
      el.removeEventListener('touchstart', pauseOnUser)
    }
  }, [containerRef, enabled, playing, speed])

  return { playing, setPlaying }
}
