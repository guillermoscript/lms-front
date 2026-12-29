/**
 * Emails the pending "your exam has been graded" notices written by the
 * `notify_exam_graded` trigger. Run by /api/cron/send-pushes.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/email/send'
import { getMailerStatus } from '@/lib/email/status'
import { examGradedTemplate } from '@/lib/email/templates/exam-graded'
import { getSchoolBrand } from '@/lib/themes/school-brand'
import { tenantBaseUrl } from './daily-digest'

const BATCH = 20
/** Older notices are left unsent: a late "it's ready" is noise. */
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000

export async function sendExamGradedEmails(admin: SupabaseClient): Promise<number> {
  // Leave rows pending until there is a mailer to send them with.
  if (!getMailerStatus().configured) return 0

  const { data: pending, error } = await admin
    .from('user_notifications')
    .select('id, user_id, notification:notifications!inner(tenant_id, metadata)')
    .eq('email_sent', false)
    .eq('notification.metadata->>kind', 'exam_graded')
    .gte('created_at', new Date(Date.now() - MAX_AGE_MS).toISOString())
    .limit(BATCH)
  if (error) throw error

  let sent = 0
  for (const row of pending ?? []) {
    // Claim before sending, so overlapping runs never email twice.
    const { data: claimed } = await admin
      .from('user_notifications')
      .update({ email_sent: true, email_sent_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('email_sent', false)
      .select('id')
    if (!claimed?.length) continue

    const { tenant_id, metadata } = row.notification as unknown as {
      tenant_id: string
      metadata: { locale?: string; exam_title: string; url: string }
    }
    const [{ data: auth }, { data: tenant }, brand] = await Promise.all([
      admin.auth.admin.getUserById(row.user_id),
      admin.from('tenants').select('slug').eq('id', tenant_id).maybeSingle(),
      getSchoolBrand(tenant_id),
    ])
    if (!auth?.user?.email) continue

    const locale = metadata.locale === 'en' ? 'en' : 'es'
    const resultUrl = `${tenantBaseUrl(tenant?.slug ?? null)}/${locale}${metadata.url}`
    const template = examGradedTemplate({ locale, examTitle: metadata.exam_title, resultUrl, brand })
    if (await sendEmail({ to: auth.user.email, ...template, idempotencyKey: `exam-graded-${row.id}` })) sent++
  }
  return sent
}
