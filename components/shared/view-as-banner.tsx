import { cookies } from 'next/headers'
import { getTranslations } from 'next-intl/server'
import { IconEye } from '@tabler/icons-react'
import { Button } from '@/components/ui/button'
import { VIEW_AS_EXIT_PATH, viewAsFromCookies } from '@/lib/view-as/claim'

function minutesLeft(exp: number) {
  return Math.max(1, Math.ceil((exp * 1000 - Date.now()) / 60_000))
}

export async function ViewAsBanner({ name }: { name: string }) {
  const view = viewAsFromCookies((await cookies()).getAll())
  if (!view) return null

  const t = await getTranslations('viewAs')
  const minutes = minutesLeft(view.exp)

  return (
    <div
      role="status"
      data-testid="view-as-banner"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-warning/40 bg-background px-4 py-2 text-sm"
    >
      <p className="flex min-w-0 items-center gap-2">
        <IconEye className="h-4 w-4 shrink-0 text-warning" aria-hidden />
        <span>{t('banner', { name, minutes })}</span>
      </p>
      <form action={VIEW_AS_EXIT_PATH} method="post">
        <Button type="submit" size="sm" data-testid="view-as-exit">{t('exit')}</Button>
      </form>
    </div>
  )
}
