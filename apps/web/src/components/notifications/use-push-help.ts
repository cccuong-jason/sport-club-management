import { useTranslations } from 'next-intl'
import { permissionPlace, type PushState } from '@/lib/web-push'

/** What to do when push cannot be turned on from here. Nothing for `on` and `off`. */
export function usePushHelp(state: PushState | null): string | null {
  const t = useTranslations('Notifications.push')
  const tBrand = useTranslations('Brand')
  if (state === 'blocked') return t(`blocked.${permissionPlace()}`, { brand: tBrand('name') })
  if (state === 'homeScreen' || state === 'unsupported') return t(state)
  return null
}
