import type { MatchPitchType } from '@scm/contract'
import { COURTS, courtKindOf } from '@/lib/court'

/**
 * The playing surface behind a card's content: flat bands and court lines over the card's own
 * court colour (`--court`, styles/match.css). It fills the card from the middle, so the centre
 * line runs behind the kick-off block. A sport without a drawing keeps the plain card.
 */
export function Surface({
  sport,
  pitchType = null,
}: {
  sport: string
  pitchType?: MatchPitchType | null
}) {
  const kind = courtKindOf(sport, pitchType)
  if (!kind) return null
  const { l, w, lines, bands } = COURTS[kind]
  // A little ground around the court, so its outline shows where the card is wide enough.
  const m = w * 0.04
  return (
    <svg
      viewBox={[-m, -m, l + 2 * m, w + 2 * m].map((v) => Math.round(v * 100) / 100).join(' ')}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
      focusable="false"
      data-surface={kind}
      className="mc-surface"
    >
      <path className="mc-bands" d={bands} />
      <path className="mc-lines" d={lines} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
