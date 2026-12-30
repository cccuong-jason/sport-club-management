/* eslint-disable @next/next/no-img-element -- a small versioned SVG; next/image adds nothing */
import { positionIcon } from './positions'

/** Under the name: what they play, with its drawing, and where they are from. */
export function PlaceLine({
  sport,
  positions,
  place,
}: {
  sport: string
  positions: { id: string; label: string }[]
  place: string | null
}) {
  const first = positions[0]
  if (!first && !place) return null
  return (
    <div className="profile-place">
      {first && <img src={positionIcon(sport, first.id)} alt="" width={70} height={70} />}
      <p>
        {first && <b>{positions.map((p) => p.label).join(', ')}</b>}
        {place && <span>{place}</span>}
      </p>
    </div>
  )
}
