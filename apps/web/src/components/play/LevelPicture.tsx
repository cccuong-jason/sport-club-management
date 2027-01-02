import { useTranslations } from 'next-intl'
import { sportArt } from '@/lib/sport-art'
import { LEVEL_BANDS, LevelForce, type LevelBand } from './LevelForce'

/*
 * A level as a picture and words, never as a number (owner, 31 Dec 2026; ADR 0079). The picture is what
 * the ball of the sport itself does: it rests, bounces, flies, flies hard with a hot wake, bursts. Stored
 * levels stay 1 to 5. CSS in styles/play.css. Works in server and client parts.
 */

export { LEVEL_BANDS, type LevelBand }
export const isBand = (v: number): v is LevelBand => (LEVEL_BANDS as readonly number[]).includes(v)

/** The picture alone; the word for it always stands beside it. */
export const LevelPicture = ({ sport, band }: { sport: string | null; band: LevelBand }) => (
  <LevelForce band={band} ball={sportArt(sport).ball?.small ?? null} />
)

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
