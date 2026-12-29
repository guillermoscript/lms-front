import type { NextRequest } from 'next/server'
import { accessTokenFromCookies, jwtClaims } from '@/lib/supabase/session-cookie'
import { VIEW_AS_EXIT_PATH, viewAsFromToken } from './claim'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export type ViewAsVerdict =
  | { kind: 'none' }
  | { kind: 'exit-route' }
  | { kind: 'block' }
  | { kind: 'redirect'; to: 'exit' | 'dashboard' }

/**
 * Server actions and API routes can use the service role, which the database
 * guard cannot see. So during a view nothing but reads gets past the proxy.
 */
export function viewAsVerdict(request: NextRequest, tenantId: string, now = Date.now()): ViewAsVerdict {
  const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  const token = viewAsFromToken(bearer) ? bearer! : accessTokenFromCookies(request.cookies.getAll())
  const view = viewAsFromToken(token)
  if (!view) return { kind: 'none' }

  const { pathname } = request.nextUrl
  if (pathname === VIEW_AS_EXIT_PATH) return { kind: 'exit-route' }
  if (!SAFE_METHODS.has(request.method)) return { kind: 'block' }

  // Expired, or wandered to another school: end the view.
  const stale = view.exp * 1000 <= now || jwtClaims(token!)?.tenant_id !== tenantId

  if (pathname.startsWith('/api')) {
    return stale || /^\/api\/(auth|oauth|stripe)\//.test(pathname) ? { kind: 'block' } : { kind: 'none' }
  }
  if (stale) return { kind: 'redirect', to: 'exit' }

  // The banner lives in the dashboard layout, so the view stays inside it.
  return /^\/([a-z]{2}\/)?dashboard(\/|$)/.test(pathname)
    ? { kind: 'none' }
    : { kind: 'redirect', to: 'dashboard' }
}
