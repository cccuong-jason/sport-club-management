import { getTranslations } from 'next-intl/server'
import { Art } from '@/components/art/Art'
import { AgendaList } from '@/components/games/GameLists'
import { Icon } from '@/components/icons/Icon'
import { EmptyState } from '@/components/layout/page'
import { Panel } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { AGENDA_GROUPS, agendaGroup } from '@/lib/agenda'
import { loadAgenda } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('mineTitle') }
}

const DAYS = 30

/**
 * The player's next thirty days across every team, soonest first, by where each stands for them: what
 * waits for an answer first, then what they said yes to, what is not settled, declined, called off.
 */
export default async function SchedulePage() {
  const session = await requireSession()
  const [t, tShell, agenda] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Shell'),
    loadAgenda(session, DAYS),
  ])
  const list = { now: new Date(), activeClubId: session.ctx?.clubId ?? null }
  const groups = AGENDA_GROUPS.map((id) => ({
    id,
    items: agenda.filter((i) => agendaGroup(i) === id),
  })).filter((g) => g.items.length > 0)
  const [first] = groups

  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t('mineTitle')}</h1>
        {/* The month is the active club's calendar with the player's own games on it. */}
        {session.ctx && (
          <Link href="/calendar" className="btn btn-secondary btn-small">
            <Icon upright name="day" className="size-5" />
            {t('wholeMonth')}
          </Link>
        )}
      </div>
      {!first ? (
        <Panel>
          <EmptyState
            picture={<Art scene="bench" />}
            title={t('mineEmpty')}
            action={{ href: '/games', label: tShell('actions.findGame') }}
          />
        </Panel>
      ) : (
        <div
          className="panels schedule"
          data-waiting={(first.id === 'answer' && groups.length > 1) || undefined}
        >
          {groups.map(({ id, items }) =>
            id === 'answer' ? (
              // Only the soonest stands on the sun; the others wait in a panel of their own.
              <div key={id} className="panels schedule-waiting">
                <Panel id={id} tone="attention" title={t('groups.answer')}>
                  <AgendaList {...list} items={items.slice(0, 1)} answer="main" />
                </Panel>
                {items.length > 1 && (
                  <Panel id="answer-more" title={t('groups.answerMore')}>
                    <AgendaList {...list} items={items.slice(1)} answer="small" />
                  </Panel>
                )}
              </div>
            ) : (
              <section key={id} aria-labelledby={id} className="panels">
                <h2 id={id} className="panels-title">
                  {t(`groups.${id}`)}
                </h2>
                <Panel tone={id === 'cancelled' ? 'past' : undefined}>
                  <AgendaList {...list} items={items} />
                </Panel>
              </section>
            ),
          )}
        </div>
      )}
    </div>
  )
}
