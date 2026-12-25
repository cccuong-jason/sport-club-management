import { getTranslations } from 'next-intl/server'
import { figurePictures } from '@/components/art/figure-pictures'
import { Icon } from '@/components/icons/Icon'
import { PageHeader } from '@/components/layout/page'
import { FigurePicker } from '@/components/profile/FigurePicker'
import { Link } from '@/i18n/routing'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Profile.figure')
  return { title: t('title') }
}

/** The player picks who stands for them on their own pages (ADR 0065). Nothing is suggested. */
export default async function FigurePage() {
  const session = await requireSession()
  const [t, prefs] = await Promise.all([
    getTranslations('Profile.figure'),
    loadPreferences(session),
  ])
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('hint')} />
      <FigurePicker figures={figurePictures()} chosen={prefs?.figure ?? null} legend={t('title')} />
      <Link href="/profile" className="btn btn-primary">
        {t('done')}
        <Icon name="right" className="size-[1.125rem]" />
      </Link>
    </div>
  )
}
