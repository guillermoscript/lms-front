/**
 * Push notification sweep (issue #835) — run EVERY MINUTE.
 *
 * Sends each pending `user_notifications` row to the recipient's devices
 * through Expo, once. pg_cron is the scheduler (`send-pushes-every-minute` →
 * `invoke_cron_route('send-pushes')`); GitHub Actions cannot keep a one-minute
 * cadence, so `cron.yml` only offers it for manual runs. Overlapping runs are
 * safe: rows are claimed atomically, see lib/notifications/push.ts.
 *
 * Secured by CRON_SECRET (Bearer token).
 */

import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendPendingPushes } from '@/lib/notifications/push'
import { sendExamGradedEmails } from '@/lib/notifications/exam-graded-email'

export const runtime = 'nodejs'
// A run keeps claiming for up to RUN_TIME_BUDGET_MS (30 s) plus its last sends.
export const maxDuration = 60

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const provided = req.headers.get('authorization')?.replace('Bearer ', '')
  if (!cronSecret || !provided || !safeEqual(provided, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const admin = createAdminClient()
    const result = await sendPendingPushes(admin)
    // A mail failure must not fail the push run.
    await sendExamGradedEmails(admin).catch((err) => console.error('[send-pushes] exam emails failed', err))
    if (result.errors.length > 0) {
      console.error('[send-pushes] partial errors', result.errors)
    }
    return NextResponse.json(result)
  } catch (err) {
    console.error('[send-pushes] run failed', err)
    return NextResponse.json({ error: 'Push run failed' }, { status: 500 })
  }
}
