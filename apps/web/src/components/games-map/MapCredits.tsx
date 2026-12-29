/**
 * Whose map this is, always in sight: one quiet line of links, as OpenFreeMap, OpenMapTiles and
 * OpenStreetMap ask. It lies on the map itself, under every marker.
 */
export function MapCredits() {
  const link = (href: string, name: string) => (
    <a href={href} target="_blank" rel="noreferrer">
      {name}
    </a>
  )
  return (
    <p className="map-credit">
      {link('https://openfreemap.org', 'OpenFreeMap')}{' '}
      {link('https://www.openmaptiles.org/', '© OpenMapTiles')}{' '}
      {link('https://www.openstreetmap.org/copyright', '© OpenStreetMap')}
    </p>
  )
}
