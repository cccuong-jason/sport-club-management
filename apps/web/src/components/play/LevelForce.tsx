/*
 * What the ball does at a level (ADR 0079): it rests, bounces, flies, flies hard with a hot wake, bursts. Only the
 * drawing, so that the landing can show it without the app's words; `LevelPicture` adds the ball of a sport.
 */

export const LEVEL_BANDS = [1, 2, 3, 4, 5] as const
export type LevelBand = (typeof LEVEL_BANDS)[number]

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

/** `ball`: the picture of the ball; null draws a plain one. */
export function LevelForce({ band, ball }: { band: LevelBand; ball: string | null }) {
  const [x, y] = BALL[band]
  return (
    <svg viewBox="0 0 64 64" aria-hidden className="level-picture" data-band={band}>
      {WAKE[band].map((p) => (
        <path key={p.d} {...p} />
      ))}
      {ball ? (
        <image href={ball} x={x} y={y} width="34" height="34" />
      ) : (
        <circle cx={x + 17} cy={y + 17} r="15" className="force-plain" />
      )}
    </svg>
  )
}
