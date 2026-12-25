import 'server-only'
import { getTranslations } from 'next-intl/server'
import { AREAS } from '@/lib/cities'
import type { AreaView } from '@/components/landing/view'

/** The areas a player can name, in their language. */
export async function areaViews(): Promise<AreaView[]> {
  const t = await getTranslations('Landing.areas')
  return AREAS.map((a) => ({ ...a, label: t(a.id as 'quan-1') }))
}
