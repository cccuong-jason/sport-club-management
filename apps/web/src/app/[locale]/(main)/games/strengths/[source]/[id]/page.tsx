import { StrengthSource } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { Art } from '@/components/art/Art'
import { CardTexts } from '@/components/card/CardTexts'
import { PickStrengths } from '@/components/card/PickStrengths'
import { groundStyle } from '@/components/profile/ground'
import { Link } from '@/i18n/routing'
import { formatDayMonth, formatTime } from '@/lib/format'
import { loadStrengths } from '@/lib/server/strengths'
import { requireSession } from '@/lib/server/session'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function generateMetadata() {
  const t = await getTranslations('Card.strengths')
  return { title: t('open') }
}

/** After a game or a match: the strengths of the people the viewer played with (ADR 0076). */
export default async function StrengthsPage({
  params,
}: {
  params: Promise<{ source: string; id: string }>
}) {
  const { source: from, id } = await params
  const source = StrengthSource.safeParse(from)
  if (!source.success || !UUID.test(id)) notFound()
  const session = await requireSession()
  const found = await loadStrengths(session, source.data, id)
  if (!found) notFound()
  const { view, clubId } = found
  const [t, locale] = await Promise.all([getTranslations('Card.strengths'), getLocale()])

  const chosen = view.people.some((p) => p.skills.length > 0)
  const closed = !view.hasCard
    ? 'needCard'
    : !view.open
      ? view.closesAt
        ? 'closed'
        : 'waiting'
      : view.people.length === 0 || (view.peopleLeft === 0 && !chosen)
        ? 'nobody'
        : null
  return (
    <div className="strengths-page" style={groundStyle(view.sport)}>
      {closed ? (
        <>
          <Art scene="bench" className="strengths-art" />
          <h1 className="page-title">{t('title')}</h1>
          <p className="mt-3">{t(closed)}</p>
          <div className="card-buttons">
            <Link href={closed === 'needCard' ? '/profile' : '/home'} className="btn btn-primary">
              {t(closed === 'needCard' ? 'create' : 'done')}
            </Link>
          </div>
        </>
      ) : (
        <CardTexts>
          <PickStrengths
            view={view}
            clubId={clubId}
            sent={<Art act="highFive" className="strengths-art" />}
            skipped={<Art scene="bench" className="strengths-art" />}
            until={{
              time: view.closesAt ? formatTime(view.closesAt, locale) : '',
              date: view.closesAt ? formatDayMonth(view.closesAt, locale) : '',
            }}
          />
        </CardTexts>
      )}
    </div>
  )
}
