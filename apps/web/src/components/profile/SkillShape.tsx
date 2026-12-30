import type { CSSProperties } from 'react'
import { cornersOf, outline, type Skill } from '@/lib/skill-shape'

/**
 * The player's skills as a shape: a real list whose names stand at the corners, over a drawing
 * that says the same to the eye alone.
 */
export function SkillShape({
  skills,
  label,
  nameOf,
  valueOf,
  sayValue,
}: {
  /** The best first (`scoredSkills`); at least three. */
  skills: readonly Skill[]
  label: string
  nameOf: (attribute: string) => string
  /** The score as it is written, and as it is said. */
  valueOf: (value: number) => string
  sayValue: (value: number) => string
}) {
  const corners = cornersOf(skills)
  const best = corners[0]!
  return (
    <div className="skill-shape" data-corners={corners.length}>
      <svg viewBox="-100 -100 200 200" aria-hidden>
        <polygon className="shape-all" points={outline(corners, () => 1)} />
        <polygon className="shape-own" points={outline(corners, (c) => c.value / 5)} />
        <circle className="shape-best" cy={(-best.value / 5) * 100} r={10} />
      </svg>
      <ul aria-label={label}>
        {corners.map((c) => (
          <li
            key={c.attribute}
            className="skill-corner"
            data-best={c.best || undefined}
            data-side={c.side}
            data-half={Math.abs(c.x) < 0.1 ? 'middle' : c.x > 0 ? 'right' : 'left'}
            style={{ '--x': c.x, '--y': c.y } as CSSProperties}
          >
            <span>{nameOf(c.attribute)}</span>
            <b>
              <span aria-hidden>{valueOf(c.value)}</span>
              <span className="sr-only">{sayValue(c.value)}</span>
            </b>
          </li>
        ))}
      </ul>
    </div>
  )
}
