import { SHAPE_MIN, type Skill } from '@/lib/skill-shape'
import { SkillShape } from './SkillShape'
import { SportThing } from './SportThing'

/**
 * The best skill in large, and the shape of them all. Fewer than three scores make no shape: the
 * sport's own things stand there. Whatever has no score is named by `children`, never drawn as 0.
 */
export function SkillsPanel({
  sport,
  title,
  lead,
  skills,
  nameOf,
  valueOf,
  sayValue,
  children,
}: {
  sport: string
  /** The section's name. */
  title: string
  /** Above the best skill. */
  lead: string
  skills: readonly Skill[]
  nameOf: (attribute: string) => string
  valueOf: (value: number) => string
  sayValue: (value: number) => string
  children?: React.ReactNode
}) {
  const best = skills[0]
  const shape = skills.length >= SHAPE_MIN
  return (
    <section className="skills-panel" aria-labelledby="skills">
      <div className="skills-words">
        {best ? (
          <>
            <h2 id="skills" className="sr-only">
              {title}
            </h2>
            <p>{lead}</p>
            <p className="skill-best">{nameOf(best.attribute)}</p>
            <p className="big-number skill-score">
              <span aria-hidden>{valueOf(best.value)}</span>
              <span className="sr-only">{sayValue(best.value)}</span>
            </p>
          </>
        ) : (
          <h2 id="skills">{title}</h2>
        )}
        {!shape && skills[1] && (
          <p className="skills-rest">
            <b>
              {nameOf(skills[1].attribute)} {valueOf(skills[1].value)}
            </b>
          </p>
        )}
        {children}
      </div>
      {shape ? (
        <SkillShape
          skills={skills}
          label={title}
          nameOf={nameOf}
          valueOf={valueOf}
          sayValue={sayValue}
        />
      ) : (
        <div className="skills-picture">
          <SportThing sport={sport} />
        </div>
      )}
    </section>
  )
}
