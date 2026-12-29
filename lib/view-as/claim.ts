import { accessTokenFromCookies, jwtClaims } from '@/lib/supabase/session-cookie'

/** Holds the admin's own refresh token while they view as a student. httpOnly. */
export const VIEW_AS_RETURN_COOKIE = 'lms-view-as-return'

export const VIEW_AS_EXIT_PATH = '/api/view-as/exit'

export const VIEW_AS_TTL_MINUTES = 30

export interface ViewAsClaim {
  id: string
  /** Epoch seconds. */
  exp: number
}

/** Unverified read, for routing and UI. The database enforces on its own. */
export function viewAsFromToken(accessToken: string | null | undefined): ViewAsClaim | null {
  if (!accessToken) return null
  const claim = jwtClaims(accessToken)?.view_as as Partial<ViewAsClaim> | undefined
  return typeof claim?.id === 'string' && typeof claim.exp === 'number'
    ? { id: claim.id, exp: claim.exp }
    : null
}

export function viewAsFromCookies(cookies: { name: string; value: string }[]): ViewAsClaim | null {
  return viewAsFromToken(accessTokenFromCookies(cookies))
}
