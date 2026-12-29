'use server'

import { cookies } from 'next/headers'
import { createClient as createTokenClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUserRole } from '@/lib/supabase/get-user-role'
import { getCurrentTenantId, getCurrentUserId } from '@/lib/supabase/tenant'
import { jwtClaims } from '@/lib/supabase/session-cookie'
import { VIEW_AS_RETURN_COOKIE, VIEW_AS_TTL_MINUTES } from '@/lib/view-as/claim'

export type StartViewAsResult = { success: true } | { success: false; error: 'notAllowed' | 'failed' }

/**
 * Swap the admin's session for a read-only one of a student in this school.
 * The admin's cookies are only overwritten by the last step.
 */
export async function startViewAs(targetUserId: string): Promise<StartViewAsResult> {
  const [adminId, tenantId, role] = await Promise.all([
    getCurrentUserId(),
    getCurrentTenantId(),
    getUserRole(),
  ])
  if (!adminId || role !== 'admin' || adminId === targetUserId) {
    return { success: false, error: 'notAllowed' }
  }

  const admin = createAdminClient()
  const [{ data: membership }, { data: superAdmin }, { data: target }] = await Promise.all([
    admin.from('tenant_users').select('role')
      .eq('tenant_id', tenantId).eq('user_id', targetUserId).eq('status', 'active').maybeSingle(),
    admin.from('super_admins').select('user_id').eq('user_id', targetUserId).maybeSingle(),
    admin.auth.admin.getUserById(targetUserId),
  ])
  const email = target.user?.email
  // Verifying a link would confirm an unconfirmed address, so those are refused.
  if (membership?.role !== 'student' || superAdmin || !email || !target.user?.email_confirmed_at) {
    return { success: false, error: 'notAllowed' }
  }

  const supabase = await createClient()
  const { data: { session: own } } = await supabase.auth.getSession()
  if (!own) return { success: false, error: 'notAllowed' }

  // The token hook takes the school from app_metadata.
  const { error: metadataError } = await admin.auth.admin.updateUserById(targetUserId, {
    app_metadata: { tenant_id: tenantId },
  })
  const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (metadataError || !link.properties?.hashed_token) return { success: false, error: 'failed' }

  const detached = createTokenClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
  const { data: verified } = await detached.auth.verifyOtp({
    type: 'magiclink',
    token_hash: link.properties.hashed_token,
  })
  const sessionId = verified.session && jwtClaims(verified.session.access_token)?.session_id
  if (!verified.session || typeof sessionId !== 'string') return { success: false, error: 'failed' }

  // No audit row, no view: this row is also what makes the session read-only.
  const { data: view, error: auditError } = await admin.from('view_as_sessions').insert({
    admin_id: adminId,
    target_user_id: targetUserId,
    tenant_id: tenantId,
    session_id: sessionId,
    expires_at: new Date(Date.now() + VIEW_AS_TTL_MINUTES * 60_000).toISOString(),
  }).select('id').single()
  if (auditError || !view) {
    await detached.auth.signOut({ scope: 'local' })
    return { success: false, error: 'failed' }
  }

  const cookieStore = await cookies()
  cookieStore.set(VIEW_AS_RETURN_COOKIE, own.refresh_token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24,
  })

  // Refresh rather than setSession so the new token carries the view_as claim.
  const { error: swapError } = await supabase.auth.refreshSession({
    refresh_token: verified.session.refresh_token,
  })
  if (swapError) {
    await admin.rpc('view_as_end', { p_id: view.id })
    cookieStore.delete(VIEW_AS_RETURN_COOKIE)
    return { success: false, error: 'failed' }
  }

  return { success: true }
}
