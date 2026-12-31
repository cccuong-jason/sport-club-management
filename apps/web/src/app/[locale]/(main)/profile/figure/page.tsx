import { getTranslations } from 'next-intl/server'
import { figurePictures } from '@/components/art/figure-pictures'
import { Dock, Panel } from '@/components/layout/parts'
import { FigurePicker } from '@/components/profile/FigurePicker'
import { PageBar } from '@/components/profile/PageBar'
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
  const [t, tl, prefs] = await Promise.all([
    getTranslations('Profile.figure'),
    getTranslations('Lead.account'),
    loadPreferences(session),
  ])
  return (
    <>
      <PageBar
        title={t('title')}
        lead={tl('pickFigure')}
        back={{ href: '/profile/edit', label: t('back') }}
      />
      <div className="with-dock">
        <div className="panels">
          <Panel>
            <FigurePicker
              figures={figurePictures()}
              chosen={prefs?.figure ?? null}
              legend={t('title')}
            />
          </Panel>
        </div>
        <Dock label={t('title')}>
          <Link href="/profile" className="btn btn-primary">
            {t('done')}
          </Link>
        </Dock>
      </div>
    </>
  )
}
