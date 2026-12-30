import 'server-only'
import type { CardFace, CardSport, OwnCardFace } from '@scm/contract'
import { SPORT_SKILLS } from '@scm/contract'
import { DomainError, getOwnCardFace } from '@scm/core'
import type { Messages } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { cache } from 'react'
import { markup } from '@/components/art/draw'
import { figureOf } from '@/components/art/figures'
import { pictureOf } from '@/components/art/picture'
import { figureMarkup } from '@/components/brand/figure-markup'
import { VIEWER_LOOK, kitOf } from '@/components/brand/look'
import type { CardView } from '@/components/card/art'
import { formatMonthYear, intlLocale } from '@/lib/format'
import { getDb } from './db'
import { playerCardRules } from './player'
import type { Session } from './session'

/** How the viewer's own card looks and its numbers; null before they have a card. */
export const loadOwnFace = cache(async (session: Session): Promise<OwnCardFace | null> => {
  try {
    return await getOwnCardFace(await getDb(), { userId: session.userId }, await playerCardRules())
  } catch (e) {
    if (e instanceof DomainError) return null
    throw e
  }
})

/** Where a card without a picture has somebody standing, in the card's units. */
const SPOT = 'x="92" y="70" width="202" height="236"'
const REACH = 'x="124" y="92" width="172" height="212"'
/** A racket or a jump reaches further up than a kick. */
const spotOf = (sport: string) =>
  ['tennis', 'badminton', 'table_tennis'].includes(sport) ? REACH : SPOT

/** The figure the viewer chose (ADR 0065): on their own pages only. */
export function ownFigure(sport: string, figure: number | null | undefined): string {
  const who = figureOf(figure)
  if (!who) return neutralFigure(sport)
  return `<svg class="art pcard-figure" ${spotOf(sport)} viewBox="-120 -300 260 312">${markup(pictureOf({ sport, who }))}</svg>`
}

/** The neutral one, for everybody else's card. */
export const neutralFigure = (sport: string) =>
  `<g class="player"><svg class="pcard-figure" ${spotOf(sport)} viewBox="-95 -232 190 240" data-kit="${kitOf(sport)}" data-skin="${VIEWER_LOOK.skin}" data-sport="${sport}" data-wear="1">${figureMarkup({ move: 'play', sport, number: VIEWER_LOOK.number })}</svg></g>`

export type CardWords = { card: CardView; say: string }

/** A card and what it says, for one sport. */
export async function cardWords({
  id,
  name,
  sport,
  positions,
  city = null,
  face,
  photoHref,
  figure,
  matches,
  what,
  rate,
  since,
  others = [],
  own = false,
}: {
  id: string
  name: string
  sport: CardSport
  /** Positions' ids, the first on the front, all on the back. */
  positions: readonly string[]
  /** By name; on the back alone, so on no shared picture. */
  city?: string | null
  face: CardFace
  photoHref: string | null
  figure: string
  matches: number
  /** What `matches` counts, in words. */
  what: string
  /** In percent; null before a first match. */
  rate: number | null
  /** When they joined. */
  since: string
  others?: { sport: string; matches: number }[]
  /** The reader's own card: it tells them how it gets a score. */
  own?: boolean
}): Promise<CardWords> {
  const [t, tSports, tCard, locale] = await Promise.all([
    getTranslations('Card'),
    getTranslations('Sports'),
    getTranslations('PlayerCard.positions'),
    getLocale(),
  ])
  const number = (n: number) => n.toLocaleString(intlLocale(locale))
  const numbers = face.strengths.find((s) => s.sport === sport)
  const skills = SPORT_SKILLS[sport].map((skill) => {
    const own = numbers?.skills.find((s) => s.id === skill)
    return { label: t(`skill.${skill}`, { sport }), score: own?.chosen ? own.score : null }
  })
  const facts = [
    { value: number(matches), label: what },
    ...(rate === null ? [] : [{ value: `${rate}%`, label: t('present') }]),
    { value: formatMonthYear(since), label: t('joined') },
  ]
  const { photo } = face
  const places = positions.map((p) => tCard(p as keyof Messages['PlayerCard']['positions']))
  const lines = [places.join(', '), city ?? ''].filter(Boolean)
  const more = others.filter((o) => o.sport !== sport && o.matches > 0)
  const note = own && !numbers ? t('newNote') : null
  return {
    card: {
      id,
      design: face.design,
      sport,
      colour: face.colour,
      name,
      position: places[0] ?? null,
      score: numbers?.score ?? null,
      skills,
      photo:
        photo && photoHref
          ? {
              href: photoHref,
              width: photo.width,
              height: photo.height,
              cutout: photo.cutout,
              position: photo.position,
            }
          : null,
      figure: photo && photoHref ? null : figure,
      hint: t('hint'),
      facts,
      others: more.map((o) => ({ sport: o.sport, count: number(o.matches) })),
      lines,
      note,
    },
    say: [
      t('say', { sport: tSports(sport), name, design: t(`design.${face.design}`) }),
      ...lines.map((l) => `${l}.`),
      numbers ? t('sayScore', { score: numbers.score }) : t('sayNew'),
      ...skills.flatMap((s) => (s.score === null ? [] : [`${s.label} ${s.score}.`])),
      ...facts.map((f) => `${f.value} ${f.label}.`),
      ...more.map((o) => `${tSports(o.sport as CardSport)} ${number(o.matches)}.`),
      note,
    ]
      .filter(Boolean)
      .join(' '),
  }
}

/** The address of a picture; it changes with the picture (`path` ends in its time). */
export const photoAddress = (face: CardFace, slug?: string) => {
  if (!face.photo) return null
  const version = face.photo.path.split('?')[1]
  return `/api/card-photo${slug ? `/${slug}` : ''}${version ? `?${version}` : ''}`
}
