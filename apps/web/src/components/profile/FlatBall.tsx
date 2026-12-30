import { BALLS, type Ball } from '@/components/art/things/balls'
import { VOLLEYBALL } from './volleyball'

const BALL: Partial<Record<string, Ball>> = {
  basketball: 'basketball',
  volleyball: 'volleyball',
  badminton: 'shuttle',
  pickleball: 'pickle',
  tennis: 'tennis',
  table_tennis: 'small',
}
/** Half the room each needs, so that a small ball is still smaller than a large one. */
const ROOM: Partial<Record<Ball, number>> = { shuttle: 18, small: 11, pickle: 14, tennis: 14 }

/** A white ball would be lost on the page: table tennis has its orange one here. */
const OWN: Partial<Record<Ball, string>> = {
  small: BALLS.small.replace('f-white', 'f-orange'),
  volleyball: VOLLEYBALL,
}

/** The drawn ball of a sport, flat, beside its name in words. Drawn by the server. */
export function FlatBall({ sport }: { sport: string }) {
  const ball = BALL[sport] ?? 'football'
  const r = ROOM[ball] ?? 16
  return (
    <svg
      viewBox={`${ball === 'shuttle' ? -r - 4 : -r} ${-r} ${2 * r} ${2 * r}`}
      width={34}
      height={34}
      aria-hidden
      className="art flat-ball"
      dangerouslySetInnerHTML={{ __html: OWN[ball] ?? BALLS[ball] }}
    />
  )
}
