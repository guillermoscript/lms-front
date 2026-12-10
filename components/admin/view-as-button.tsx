'use client'

import { useState, useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { IconEye } from '@tabler/icons-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { startViewAs } from '@/app/actions/admin/view-as'

export function ViewAsButton({ userId }: { userId: string }) {
  const t = useTranslations('viewAs')
  const locale = useLocale()
  const [pending, startTransition] = useTransition()
  const [leaving, setLeaving] = useState(false)

  const start = () =>
    startTransition(async () => {
      const result = await startViewAs(userId).catch(() => ({ success: false, error: 'failed' }) as const)
      if (!result.success) {
        toast.error(t(`errors.${result.error}`))
        return
      }
      setLeaving(true)
      // Full load: every client-side Supabase client must drop the admin session.
      window.location.assign(`/${locale}/dashboard/student`)
    })

  return (
    <Button variant="outline" onClick={start} disabled={pending || leaving} data-testid="view-as-start">
      <IconEye className="h-4 w-4" />
      {t('start')}
    </Button>
  )
}
