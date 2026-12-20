export interface ProxiedFetchOptions {
  method?: string
  headers?: Record<string, string>
  body?: BodyInit | null
  dav?: boolean
  signal?: AbortSignal
}

export interface ProxiedFetchResult {
  response: Response
  finalUrl: string
  viaProxy: boolean
}

function resolveProxyEndpoints(): string[] {
  if (typeof window === 'undefined') return []
  const endpoints = new Set<string>()
  try {
    endpoints.add(new URL('./__lumen_fetch_proxy', window.location.href).pathname)
    endpoints.add(new URL('./api/fetch-proxy', window.location.href).pathname)
  } catch {
    // Fallback to root-anchored paths below.
  }
  endpoints.add('/__lumen_fetch_proxy')
  endpoints.add('/api/fetch-proxy')
  return Array.from(endpoints)
}

/**
 * Fetches a public external URL directly first, seamlessly falling back to Lumen's
 * CORS relay (`/__lumen_fetch_proxy` in Vite dev/preview or `/api/fetch-proxy` on Vercel)
 * when browser CORS headers are absent.
 */
export async function fetchWithCorsRelay(
  url: string,
  options: ProxiedFetchOptions = {},
): Promise<ProxiedFetchResult> {
  const method = (options.method || 'GET').toUpperCase()

  try {
    const direct = await fetch(url, {
      method,
      headers: options.headers,
      body: options.body,
      signal: options.signal,
    })
    return { response: direct, finalUrl: direct.url || url, viaProxy: false }
  } catch {
    // Fallback to CORS relay below (network/CORS block).
  }

  let lastError: Error | null = null
  for (const endpoint of resolveProxyEndpoints()) {
    try {
      const headers: Record<string, string> = {
        ...(options.headers ?? {}),
        'x-lumen-target': url,
        'x-lumen-method': method,
      }
      if (options.dav) headers['x-lumen-dav'] = '1'
      const proxyRes = await fetch(endpoint, {
        method: options.body ? 'POST' : method === 'HEAD' ? 'HEAD' : 'POST',
        headers,
        body: options.body,
        signal: options.signal,
      })
      if (proxyRes.headers.get('x-lumen-proxy') === '1') {
        const finalUrl = proxyRes.headers.get('x-lumen-final-url') || url
        return { response: proxyRes, finalUrl, viaProxy: true }
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Lỗi kết nối qua proxy')
    }
  }

  throw (
    lastError ??
    new Error('Không thể tải liên kết do trình duyệt hoặc máy chủ từ chối CORS.')
  )
}
