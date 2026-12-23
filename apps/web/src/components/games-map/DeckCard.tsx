'use client'

import { ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { HELD_STATUS, JoinedAction } from '@/components/games/JoinedAction'
import type { JoinOutcome } from '@/components/games/quick-join'
import { useDistance } from '@/components/match/Distance'
import { JoinButton } from '@/components/match/JoinButton'
import { CourtLineUp, CourtTeams } from '@/components/sport-art/CourtLineUp'
import { sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { freePlaces, type DeckGame } from '@/lib/games-deck'
import { monogram } from '@/lib/sport'

/** One game in the carousel: its places, who runs it, where, and the one action. */
export function DeckCard({
  game: g,
  settled,
  onJoin,
}: {
  game: DeckGame
  /** Core has confirmed the viewer's place since the page was drawn. */
  settled: boolean
  onJoin: (outcome: JoinOutcome | null, settled: boolean) => void
}) {
  const t = useTranslations('GamesMap.deck')
  const tMatch = useTranslations('Match')
  const locale = useLocale()
  const headline = useHeadline(g)
  const km = useDistance(g.at)
  // While the join runs the button keeps drawing the place; a card drawn later draws it itself.
  const [wasSettled] = useState(settled)
  const held = g.myPlace !== null && (g.action === null || wasSettled)
  return (
    <article aria-label={g.name} style={sportStyle(g.sport)} className="deck-game">
      <header>
        <p>{g.format}</p>
        <b>{g.time}</b>
      </header>
      {g.capacity === null ? (
        <CourtTeams sport={g.sport} host={monogram(g.host)} label={t('teams', { host: g.host })} />
      ) : (
        <CourtLineUp
          sport={g.sport}
          capacity={g.capacity}
          taken={g.taken}
          you={
            g.myPlace === null
              ? null
              : g.myPlace === 'confirmed' || g.myPlace === 'offered'
                ? 'in'
                : 'waiting'
          }
          youLabel={t('you')}
          initials={g.mates.map((n) => n.charAt(0).toLocaleUpperCase('vi'))}
          drop={g.myPlace !== null && g.action !== null && !settled}
          label={t('lineUp', { taken: g.taken, capacity: g.capacity })}
        />
      )}
      <div className="deck-body">
        <h3>
          {g.href ? (
            <Link href={g.href} aria-label={`${tMatch('viewGame')}: ${g.name}`} data-view-game>
              {headline}
              <ChevronRight aria-hidden className="inline size-5" />
            </Link>
          ) : (
            headline
          )}
        </h3>
        <dl>
          <div>
            <dt>{g.host}</dt>
            <dd data-trust>{g.reliability.label}</dd>
          </div>
          <div>
            <dt>{g.venue}</dt>
            {km && <dd data-distance>{km}</dd>}
          </div>
          <div>
            <dt>{g.today ? g.time : `${g.time}, ${g.day}`}</dt>
            <dd data-fits={g.level.kind === 'fits' || undefined}>{g.level.label}</dd>
          </div>
        </dl>
        {held && g.myPlace && g.href ? (
          <JoinedAction
            href={g.href}
            state={g.myPlace}
            status={tMatch(`status.${HELD_STATUS[g.myPlace]}`)}
            view={tMatch('viewGame')}
            name={g.name}
          />
        ) : g.action ? (
          <JoinButton
            {...g.action}
            onCard
            note={
              g.status?.dot ? g.status : { label: `${g.time}, ${g.day.toLocaleLowerCase(locale)}` }
            }
            onOutcome={onJoin}
          />
        ) : g.hosting && g.href ? (
          <Link href={g.href} className="btn btn-tone w-full">
            {t('view')}
          </Link>
        ) : (
          g.status && (
            <p className="deck-status" data-card-status>
              {g.status.label}
            </p>
          )
        )}
      </div>
    </article>
  )
}

/** Who needs whom, in words; the line-up says it in shirts. */
function useHeadline(g: DeckGame): string {
  const t = useTranslations('GamesMap.deck')
  const locale = useLocale()
  if (g.myPlace === 'confirmed') {
    const [a, b, c, ...rest] = g.mates
    const others = Math.max(0, g.taken - 1)
    if (others === 0) return t('joinedAlone')
    // Before the server has sent the names.
    if (!a) return t('joined')
    if (others > 3 || rest.length > 0)
      return t('joinedMore', {
        names: [a, b].filter(Boolean).join(', '),
        more: others - (b ? 2 : 1),
      })
    const names = [a, b, c].filter((n) => n !== undefined)
    return t('joinedWith', {
      names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(names),
      count: names.length,
    })
  }
  if (g.myPlace === 'offered') return t('offered')
  if (g.myPlace === 'requested') return t('requested', { host: g.host })
  if (g.myPlace === 'waitlisted') return t('waitlisted')
  if (g.hosting) return t('yours')
  const free = freePlaces(g)
  if (free === null) return t('wantsGame', { host: g.host })
  return free === 0 ? t('full', { host: g.host }) : t('needs', { host: g.host, count: free })
}
