import { Art } from '@/components/art/Art'
import type { ActId } from '@/components/art/acts'
import type { PersonId } from '@/components/art/people'
import { Court } from '@/components/brand/Court'
import { sportStyle } from '@/components/sport-art/SportArt'

/** The picture of a way to a team (ADR 0065): people doing it together, on a sport's court. */
export function TeamPicture({
  sport,
  act,
  who,
}: {
  sport: string
  act: ActId
  who?: readonly PersonId[]
}) {
  return (
    <span aria-hidden className="team-picture" style={sportStyle(sport)}>
      <Court sport={sport} />
      <Art act={act} who={who} />
    </span>
  )
}
