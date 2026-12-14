import type { IncomingMessage, ServerResponse } from 'node:http'

const MAX_BYTES = 15 * 1024 * 1024
const STANDARD_METHODS = new Set(['GET', 'HEAD'])
const DAV_METHODS = new Set(['GET', 'HEAD', 'PUT', 'POST', 'DELETE', 'PROPFIND', 'MKCOL', 'OPTIONS'])

function isDisallowedHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true
  }
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 10 || a === 127 || a === 0) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
  }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
    return true
  }
  return false
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    res.setHeader('X-Lumen-Proxy', '1')
    res.end()
    return
  }

  const rawTarget = req.headers['x-lumen-target']
  const target = Array.isArray(rawTarget) ? rawTarget[0] : rawTarget
  const isDav = req.headers['x-lumen-dav'] === '1'
  const rawMethod = req.headers['x-lumen-method']
  const upstreamMethod = (
    (Array.isArray(rawMethod) ? rawMethod[0] : rawMethod) ||
    req.method ||
    'GET'
  ).toUpperCase()

  const allowedMethods = isDav ? DAV_METHODS : STANDARD_METHODS
  if (!allowedMethods.has(upstreamMethod)) {
    res.statusCode = 405
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ error: { message: 'Method not allowed' } }))
    return
  }

  let parsedUrl: URL
  try {
    if (!target) throw new Error('missing')
    parsedUrl = new URL(target)
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('protocol')
    }
    if (isDisallowedHost(parsedUrl.hostname)) {
      throw new Error('blocked-host')
    }
  } catch (err) {
    res.statusCode = 400
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        error: {
          message:
            err instanceof Error && err.message === 'blocked-host'
              ? 'Không được phép truy cập địa chỉ mạng nội bộ qua proxy.'
              : 'URL đích không hợp lệ.',
        },
      }),
    )
    return
  }

  try {
    const chunks: Buffer[] = []
    let totalIn = 0
    if (req.method === 'POST' || req.method === 'PUT') {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        totalIn += buf.length
        if (totalIn > MAX_BYTES) {
          res.statusCode = 413
          res.end('Payload too large')
          return
        }
        chunks.push(buf)
      }
    }

    const forwardHeaders: Record<string, string> = {
      'User-Agent': 'LumenReader/1.0 (+https://lumen-ebook.vercel.app)',
    }
    for (const h of ['authorization', 'content-type', 'accept', 'depth']) {
      const val = req.headers[h]
      if (typeof val === 'string' && val.trim()) forwardHeaders[h] = val
    }

    const upstream = await fetch(parsedUrl.toString(), {
      method: upstreamMethod,
      headers: forwardHeaders,
      body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
      redirect: 'follow',
    })

    if (isDisallowedHost(new URL(upstream.url).hostname)) {
      res.statusCode = 403
      res.end('Blocked redirect target')
      return
    }

    const ab = await upstream.arrayBuffer()
    if (ab.byteLength > MAX_BYTES) {
      res.statusCode = 413
      res.end('Upstream response exceeds 15 MB limit')
      return
    }

    res.statusCode = upstream.status
    res.setHeader('X-Lumen-Proxy', '1')
    res.setHeader('X-Lumen-Final-Url', upstream.url)
    const ct = upstream.headers.get('content-type')
    if (ct) res.setHeader('Content-Type', ct)
    res.end(Buffer.from(ab))
  } catch (error) {
    res.statusCode = 502
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        error: { message: error instanceof Error ? error.message : 'Lỗi kết nối proxy.' },
      }),
    )
  }
}
