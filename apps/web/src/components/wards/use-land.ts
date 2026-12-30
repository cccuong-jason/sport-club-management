import { useEffect, useState } from 'react'
import { areasOf, type AreaTile } from '@/lib/area-outline'
import { around, drawn } from '@/lib/flat-map'
import { MAP_CITIES } from '@/lib/games-map'
import { boxAround, type MapBox } from '@/lib/map-box'

export type Land = AreaTile & NonNullable<ReturnType<typeof drawn<AreaTile>>> & { far?: boolean }

/** What to look at of a province: its city where we know one, for a merged province reaches far. */
export function provinceBox(id: string, land: readonly Land[]): MapBox | null {
  const city = MAP_CITIES.find((c) => c.id === id)
  if (city) return boxAround(city.centre, 0.09)
  return around(land.filter((a) => a.provinceId === id).map((a) => a.frame))
}

/**
 * What lies under a plain map: the units of some provinces, and the other provinces whole. Both are
 * the same for everybody and come from our own server; what does not come is not drawn.
 */
export function useLand(provinces: readonly string[]): Land[] {
  const [land, setLand] = useState<ReadonlyMap<string, Land[]>>(new Map())
  const wanted = provinces.join()
  useEffect(() => {
    let here = true
    for (const id of ['', ...wanted.split(',')]) {
      if (land.has(id)) continue
      void areasOf(id || undefined).then((list) => {
        if (!here || !list) return
        const shapes = list.flatMap((a) => drawn(a) ?? [])
        setLand((all) => new Map(all).set(id, shapes))
      })
    }
    return () => {
      here = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the ids; what has come stays
  }, [wanted])
  const [shown, setShown] = useState<Land[]>([])
  useEffect(() => {
    const units = [...land].flatMap(([id, list]) => (id ? list : []))
    const known = new Set(units.map((u) => u.provinceId))
    setShown([
      ...(land.get('') ?? [])
        .filter((p) => !known.has(p.provinceId))
        .map((p) => ({ ...p, far: true })),
      ...units,
    ])
  }, [land])
  return shown
}
