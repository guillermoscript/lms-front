import { type NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { VIEW_AS_RETURN_COOKIE, viewAsFromCookies } from '@/lib/view-as/claim'

/**
 * End a view and put the admin's own session back. GET is allowed so the proxy
 * can send an expired view here; the worst a forged request does is end it.
 */
async function exit(request: NextRequest) {
  const cookieStore = await cookies()
  const view = viewAsFromCookies(cookieStore.getAll())
  const returnToken = cookieStore.get(VIEW_AS_RETURN_COOKIE)?.value

  // Behind the reverse proxy request.url carries the internal port.
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host')
  const proto = request.headers.get('x-forwarded-proto') || 'http'
  const to = (path: string) => NextResponse.redirect(`${proto}://${host}${path}`, 303)

  let targetUserId: string | undefined
  if (view) {
    const admin = createAdminClient()
    const { data } = await admin.from('view_as_sessions')
      .select('target_user_id').eq('id', view.id).maybeSingle()
    targetUserId = data?.target_user_id
    const { error } = await admin.rpc('view_as_end', { p_id: view.id })
    if (error) console.error('view_as_end failed', error.message)
  }

  if (!returnToken) return to(view ? '/auth/login' : '/dashboard')

  const supabase = await createClient()
  const { error } = await supabase.auth.refreshSession({ refresh_token: returnToken })
  cookieStore.delete(VIEW_AS_RETURN_COOKIE)
  if (error) {
    await supabase.auth.signOut({ scope: 'local' })
    return to('/auth/login')
  }

  return to(targetUserId ? `/dashboard/admin/users/${targetUserId}` : '/dashboard/admin/users')
}

export const GET = exit
export const POST = exit
