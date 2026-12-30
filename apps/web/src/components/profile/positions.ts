/**
 * The drawing of a position (ADR 0070), a file in public/sport so that none of it is in the client
 * bundle. Futsal has football's positions and drawings.
 */
export const positionIcon = (sport: string, position: string) =>
  `/sport/position-${(sport === 'futsal' ? 'football' : sport).replace('_', '-')}-${position
    .toLowerCase()
    .replaceAll('_', '-')}.v1.svg`
