import { useTranslations } from 'next-intl'
import { sportArt } from '@/lib/sport-art'

/*
 * A level as a picture and words, never as a number (owner, 31 Dec 2026; ADR 0079). The picture is what
 * the ball of the sport itself does: it rests, bounces, flies, flies hard with a hot wake, bursts. Stored
 * levels stay 1 to 5. CSS in styles/play.css. Works in server and client parts.
 */

export const LEVEL_BANDS = [1, 2, 3, 4, 5] as const
export type LevelBand = (typeof LEVEL_BANDS)[number]
export const isBand = (v: number): v is LevelBand => (LEVEL_BANDS as readonly number[]).includes(v)

/** Where the ball is, in the picture's box of 64. */
const BALL: Record<LevelBand, readonly [x: number, y: number]> = {
  1: [15, 26],
  2: [15, 10],
  3: [24, 6],
  4: [25, 5],
  5: [26, 4],
}

const WAKE: Record<LevelBand, readonly { d: string; className: string }[]> = {
  1: [{ d: 'M12 59H52', className: 'force-ground' }],
  2: [
    { d: 'M20 59H44', className: 'force-ground' },
    { d: 'M12 45Q14 52 19 54M52 45Q50 52 45 54', className: 'force-ground' },
  ],
  3: [{ d: 'M5 59L27 26L38 38ZM3 40L22 18L27 24Z', className: 'force-air' }],
  4: [
    { d: 'M2 62L24 16L48 40Z', className: 'force-warm' },
    { d: 'M12 62L30 28L43 38Z', className: 'force-sun' },
  ],
  5: [
    {
      d: 'M1 63L9 40L4 30L17 26L17 9L32 13L52 37L38 45L34 58L23 50Z',
      className: 'force-hot',
    },
    { d: 'M8 57L17 38L18 25L31 22L44 37L32 42L28 50L19 46Z', className: 'force-sun' },
  ],
}

/** The picture alone; the word for it always stands beside it. */
export function LevelPicture({ sport, band }: { sport: string | null; band: LevelBand }) {
  const { ball } = sportArt(sport)
  const [x, y] = BALL[band]
  return (
    <svg viewBox="0 0 64 64" aria-hidden className="level-picture" data-band={band}>
      {WAKE[band].map((p) => (
        <path key={p.d} {...p} />
      ))}
      {ball ? (
        <image href={ball.small} x={x} y={y} width="34" height="34" />
      ) : (
        <circle cx={x + 17} cy={y + 17} r="15" className="force-plain" />
      )}
    </svg>
  )
}

/**
 * The levels of a game, each with its picture and word. One level lies in a row, more stand side by
 * side; every level says one short word when it is for everybody.
 */
export function Levels({ sport, min, max }: { sport: string | null; min: number; max: number }) {
  const t = useTranslations('Match')
  const bands = LEVEL_BANDS.filter((b) => b >= min && b <= max)
  return (
    <ul className="levels" data-count={bands.length} aria-label={t('card.level.label')}>
      {bands.map((band) => (
        <li key={band}>
          <LevelPicture sport={sport} band={band} />
          <span>{t(`levels.${band}`)}</span>
        </li>
      ))}
    </ul>
  )
}
