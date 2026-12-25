/** What is painted on the floor, by sport: near lines run towards the reader. */
const GOAL = 'M520 200L640 0M1010 200L890 0M700 0L684 60H846L830 0'
const NET = 'M470 200L610 0M1060 200L920 0M540 100H990'
const LINES: Partial<Record<string, string>> = {
  football: GOAL,
  futsal: GOAL,
  basketball: 'M600 200L668 0M930 200L862 0M668 0Q765 130 862 0',
  badminton: NET,
  pickleball: NET,
  tennis: NET,
  volleyball: NET,
  table_tennis: NET,
}

/** What the floor is made of, where a texture says it: turf outside, boards in a hall. */
const GROUND: Partial<Record<string, string>> = {
  football: 'tx-turf',
  futsal: 'tx-wood',
  basketball: 'tx-wood',
  volleyball: 'tx-wood',
  badminton: 'tx-wood',
  table_tennis: 'tx-wood',
}

/**
 * A flat court (ADR 0061): a dark wall in the sport's colour with a diagonal light, the floor and
 * its lines, and a net where the sport has one. Decoration that fills a positioned parent; the
 * lines keep to the side of the player, away from the words (styles/hero.css).
 */
export function Court({
  sport,
  rain = false,
}: {
  sport: string | null
  /** Called off. */
  rain?: boolean
}) {
  const ground = sport && GROUND[sport]
  const lines = (sport && LINES[sport]) || GOAL
  return (
    <div className="flat-court" aria-hidden>
      <i className="flat-light" />
      {lines === NET && <i className="flat-net" />}
      <div className="flat-floor">
        {ground && <i className={`flat-ground ${ground}`} />}
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none">
          <path d={lines} />
        </svg>
      </div>
      {rain && <i className="flat-ground tx-rain" />}
    </div>
  )
}
