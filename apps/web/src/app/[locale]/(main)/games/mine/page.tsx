import { getLocale, getTranslations } from 'next-intl/server'
import { Art } from '@/components/art/Art'
import { AgendaList } from '@/components/games/GameLists'
import { Icon } from '@/components/icons/Icon'
import { EmptyState } from '@/components/layout/page'
import { GroundHead, Panel } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { AGENDA_GROUPS, agendaGroup, agendaLead, type AgendaGroup } from '@/lib/agenda'
import { loadAgenda } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { whenPhrase } from '@/lib/when'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('mineTitle') }
}

const DAYS = 30

/**
 * The player's next thirty days across every team, soonest first, by where each stands for them: what
 * waits for an answer first, then what they said yes to, what is not settled, declined, called off.
 * A lead sentence says how the week looks, and each group what it means for the player.
 */
export default async function SchedulePage() {
  const session = await requireSession()
  const [t, tLead, locale, tShell, agenda] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Lead.schedule'),
    getLocale(),
    getTranslations('Shell'),
    loadAgenda(session, DAYS),
  ])
  const now = new Date()
  const list = { now, activeClubId: session.ctx?.clubId ?? null }
  const groups = AGENDA_GROUPS.map((id) => ({
    id,
    items: agenda.filter((i) => agendaGroup(i) === id),
  })).filter((g) => g.items.length > 0)
  const [first] = groups
  const lead = agendaLead(agenda, now)
  const when = (i: { startsAt: Date }) => whenPhrase(i.startsAt, locale, now)
  /** What a group means for the player. */
  const say = (id: Exclude<AgendaGroup, 'answer'>, items: typeof agenda) => {
    if (id === 'accepted') return tLead(items.length === 1 ? 'acceptedOne' : 'accepted')
    if (id !== 'cancelled') return tLead(id)
    // "Free again" is only true when nothing else is on then.
    const [off] = items
    const taken = agenda.some(
      (i) => !['cancelled', 'away'].includes(agendaGroup(i)) && when(i) === when(off!),
    )
    return items.length === 1 && !taken
      ? tLead('cancelled', { when: when(off!) })
      : tLead('cancelledMany')
  }

  return (
    <div className="panels">
      <GroundHead
        title={t('mineTitle')}
        lead={
          lead.first
            ? tLead(lead.key, { count: lead.count, when: when(lead.first) })
            : tLead('leadEmpty')
        }
      >
        {/* The month is the active club's calendar with the player's own games on it. */}
        {session.ctx && (
          <Link href="/calendar" className="btn btn-secondary btn-small">
            <Icon upright name="day" className="size-5" />
            {t('wholeMonth')}
          </Link>
        )}
      </GroundHead>
      {!first ? (
        <Panel>
          <EmptyState
            picture={<Art scene="bench" />}
            title={tLead('emptyNext')}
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
                <Panel id={id} tone="attention" title={t('groups.answer')} text={tLead('waiting')}>
                  <AgendaList {...list} items={items.slice(0, 1)} answer="main" />
                </Panel>
                {items.length > 1 && (
                  <Panel
                    id="answer-more"
                    title={t('groups.answerMore')}
                    text={tLead('waitingMore')}
                  >
                    <AgendaList {...list} items={items.slice(1)} answer="small" />
                  </Panel>
                )}
              </div>
            ) : (
              <Panel
                key={id}
                id={id}
                tone={id === 'cancelled' ? 'past' : undefined}
                title={t(`groups.${id}`)}
                text={say(id, items)}
              >
                <AgendaList {...list} items={items} />
              </Panel>
            ),
          )}
        </div>
      )}
    </div>
  )
}
