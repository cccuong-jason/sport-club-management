import type { ReactNode } from 'react'
import { sportStyle } from '@/components/sport-art/SportArt'

export type BigStat = { label: string; value: ReactNode }

/** The page's few big numbers, in the sport's colour. The caller leaves out what has no data;
 * the row is filled by what is left. */
export function BigStats({
  sport,
  label,
  stats,
}: {
  sport: string
  label: string
  stats: BigStat[]
}) {
  return (
    <dl
      aria-label={label}
      style={sportStyle(sport)}
      data-count={stats.length}
      className="big-stats"
    >
      {stats.map((s) => (
        <div key={s.label}>
          <dt>{s.label}</dt>
          <dd>{s.value}</dd>
        </div>
      ))}
    </dl>
  )
}
