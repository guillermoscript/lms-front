import { describe, expect, it, vi } from 'vitest'

const { sendEmail, mailer } = vi.hoisted(() => ({
  sendEmail: vi.fn(async (_options: { to: string; html: string; subject: string }) => true),
  mailer: { configured: true },
}))
vi.mock('@/lib/email/send', () => ({ sendEmail }))
vi.mock('@/lib/email/status', () => ({ getMailerStatus: () => mailer }))
vi.mock('@/lib/themes/school-brand', () => ({
  getSchoolBrand: async () => ({
    name: 'School',
    logoUrl: null,
    outputs: { button: '#000', buttonInk: '#fff', buttonBorder: '#000', brandText: '#000', emailHeadingFontStack: 'serif' },
  }),
}))

import { sendExamGradedEmails } from '@/lib/notifications/exam-graded-email'

const row = {
  id: 1,
  user_id: 'u1',
  notification: {
    tenant_id: 't1',
    metadata: { locale: 'es', exam_title: 'Final', url: '/dashboard/student/courses/1/exams/2/result' },
  },
}

/** Every query method chains; awaiting the chain yields the next result for that table. */
function fakeAdmin(claimed: unknown[]) {
  const results: Record<string, unknown[]> = {
    user_notifications: [{ data: [row] }, { data: claimed }],
    tenants: [{ data: { slug: 'school' } }],
  }
  return {
    from(table: string) {
      const result = results[table].shift()
      const chain: unknown = new Proxy(
        {},
        {
          get: (_target, key) =>
            key === 'then' ? (done: (value: unknown) => void) => done(result) : () => chain,
        }
      )
      return chain
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 's@example.com' } } }) } },
  } as never
}

describe('sendExamGradedEmails', () => {
  it('emails a claimed notice with a link to the result in its language', async () => {
    expect(await sendExamGradedEmails(fakeAdmin([{ id: 1 }]))).toBe(1)
    const sent = sendEmail.mock.calls[0][0]
    expect(sent.to).toBe('s@example.com')
    expect(sent.html).toContain('/es/dashboard/student/courses/1/exams/2/result')
  })

  it('sends nothing when another run claimed the row, or there is no mailer', async () => {
    sendEmail.mockClear()
    expect(await sendExamGradedEmails(fakeAdmin([]))).toBe(0)
    mailer.configured = false
    expect(await sendExamGradedEmails(fakeAdmin([{ id: 1 }]))).toBe(0)
    expect(sendEmail).not.toHaveBeenCalled()
  })
})
