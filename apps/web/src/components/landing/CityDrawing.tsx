import { CITY_SHAPES } from '@/lib/city-shapes'
import type { DrawnCity } from '@/lib/cities'

/** The land and water of a drawn city, in its own units. Server only: it is sent as a picture. */
export function CityDrawing({ city, chosen }: { city: DrawnCity; chosen: string | null }) {
  const { areas, water } = CITY_SHAPES[city]
  return (
    <>
      {Object.entries(areas).map(([id, { d }]) => (
        <path
          key={id}
          className="map-area"
          data-shape={id}
          data-on={id === chosen ? '' : undefined}
          d={d}
        />
      ))}
      <path className="map-water" fillRule="evenodd" d={water} />
    </>
  )
}
