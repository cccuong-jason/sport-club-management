import { Court } from '@/components/brand/Court'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'

/**
 * The picture of a way to a team (ADR 0064): several balls to look through, or one ball on an empty
 * court of one's own. Its own small component, so another drawing can take its place.
 */
export function TeamPicture({ kind }: { kind: 'find' | 'bring' }) {
  const balls = kind === 'find' ? ['basketball', 'football', 'volleyball'] : ['football']
  return (
    <span
      aria-hidden
      className="team-picture"
      data-kind={kind}
      style={sportStyle(kind === 'find' ? 'volleyball' : 'football')}
    >
      <Court sport={kind === 'find' ? 'volleyball' : 'football'} />
      {balls.map((b) => (
        <SportBall key={b} sport={b} size={kind === 'find' ? 84 : 112} />
      ))}
    </span>
  )
}
