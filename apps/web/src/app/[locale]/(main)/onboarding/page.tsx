import { getTranslations } from 'next-intl/server'
import { GroundHead } from '@/components/layout/parts'
import { TeamPicture } from '@/components/teams/TeamPicture'
import { requireSession } from '@/lib/server/session'
import { OnboardingOptions } from './OnboardingOptions'

export async function generateMetadata() {
  const t = await getTranslations('Onboarding')
  return { title: t('title') }
}

/** Join or create a team. Optional since ADR 0051: Home, Games and Profile work without one. */
export default async function OnboardingPage({
  searchParams,
}: {
  /** From a page that already asked: `create` or `join` opens that form. */
  searchParams: Promise<{ way?: string | string[] }>
}) {
  const [{ way }] = await Promise.all([searchParams, requireSession()])
  const t = await getTranslations('Onboarding')

  return (
    <div className="panels">
      <GroundHead title={t('title')} lead={t('intro')} />
      <OnboardingOptions
        initial={way === 'create' || way === 'join' ? way : null}
        pictures={{
          join: <TeamPicture sport="volleyball" act="highFive" />,
          create: <TeamPicture sport="football" act="carry" who={['student', 'centre']} />,
        }}
      />
    </div>
  )
}
