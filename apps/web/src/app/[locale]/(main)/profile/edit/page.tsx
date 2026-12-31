import { getTranslations } from 'next-intl/server'
import { getOwnProfile } from '@scm/core'
import type { Messages } from 'next-intl'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { courtOf } from '@/components/profile/court'
import { FlatBall } from '@/components/profile/FlatBall'
import { groundStyle } from '@/components/profile/ground'
import { PageBar } from '@/components/profile/PageBar'
import { positionIcon } from '@/components/profile/positions'
import { ProfileForm } from '@/components/profile/ProfileForm'
import { getDb } from '@/lib/server/db'
import { loadPlayerSports } from '@/lib/server/player-sports'
import { loadPreferences } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'
import { fileUrl } from '@/lib/server/storage'

export async function generateMetadata() {
  const t = await getTranslations('Profile')
  return { title: t('title') }
}

type Position = keyof Messages['PlayerCard']['positions']

/** What the player says about themselves (ADR 0070). */
export default async function EditProfilePage() {
  const session = await requireSession()
  const [p, { main, sports }, prefs, t, tl, tSports, tPosition] = await Promise.all([
    getOwnProfile(await getDb(), { userId: session.userId }),
    loadPlayerSports(session),
    loadPreferences(session),
    getTranslations('Profile'),
    getTranslations('Lead.account'),
    getTranslations('Sports'),
    getTranslations('PlayerCard.positions'),
  ])
  return (
    <>
      <PageBar
        title={t('title')}
        lead={tl('details')}
        back={{ href: '/profile', label: t('card.back') }}
      />
      <ProfileForm
        user={{
          name: p.name,
          email: p.email,
          position: p.position,
          phoneNumber: p.phoneNumber,
          dateOfBirth: p.dateOfBirth,
          photoUrl: fileUrl(p.photoKey),
        }}
        sports={sports.map(({ sport, positions, positionShared }) => {
          const { places, lines, rows } = courtOf(sport)
          return {
            id: sport,
            name: tSports(sport),
            ball: <FlatBall sport={sport} />,
            colors: groundStyle(sport),
            lines,
            rows,
            places: places.map((s) => ({
              ...s,
              label: tPosition(s.id as Position),
              icon: positionIcon(sport, s.id),
            })),
            saved: positions,
            unshared: positions.length > 0 && !positionShared,
          }
        })}
        figure={<OwnFigure sport={main} figure={prefs?.figure} />}
      />
    </>
  )
}
