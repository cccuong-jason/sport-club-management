import { getTranslations } from 'next-intl/server'
import { TeamPicture } from '@/components/teams/TeamPicture'
import { requireSession } from '@/lib/server/session'
import { OnboardingOptions } from './OnboardingOptions'

export async function generateMetadata() {
  const t = await getTranslations('Onboarding')
  return { title: t('title') }
}

/** Join or create a team. Optional since ADR 0051: Home, Games and Profile work without one. */
export default async function OnboardingPage() {
  await requireSession()
  const t = await getTranslations('Onboarding')

  return (
    <div className="panels">
      <div className="ground-head">
        <div>
          <h1>{t('title')}</h1>
          <p className="text-muted-foreground">{t('intro')}</p>
        </div>
      </div>
      <OnboardingOptions
        pictures={{
          join: <TeamPicture sport="volleyball" act="highFive" />,
          create: <TeamPicture sport="football" act="carry" who={['student', 'centre']} />,
        }}
      />
    </div>
  )
}
