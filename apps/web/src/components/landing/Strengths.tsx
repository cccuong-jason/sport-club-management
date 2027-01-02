'use client'

import { useEffect, useRef, useState } from 'react'
import { Picture } from './Picture'
import { ON_CARD, skillArt } from './story-art'
import { useEffects } from './use-effects'

/** What stands on the card while nobody has pressed anything. */
const FIRST = ['passing', 'stamina', 'pace']
const ROOM = FIRST.length

/**
 * Six strengths and the card they land on. It lives in this page only. The effects clear the card, give
 * three strengths one after another and let each fly to its line.
 */
export function Strengths({
  label,
  you,
  skills,
}: {
  label: string
  you: string
  skills: { id: string; label: string }[]
}) {
  const box = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<(string | null)[]>(FIRST)
  // The effects give from a timer: they read what stands there now.
  const now = useRef(lines)
  const oldest = useRef(0)
  // Before the code runs a press would do nothing.
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const { current: effects } = useEffects(
    box,
    () =>
      import('./effects/strengths').then(
        (m) => (section: HTMLElement, calm: boolean) =>
          m.startStrengths(section, calm, {
            clear: () => show(Array<null>(ROOM).fill(null)),
            give: (i) => give(FIRST[i]!),
          }),
      ),
    true,
  )
  const show = (next: (string | null)[]) => {
    now.current = next
    setLines(next)
  }
  const give = (id: string) => {
    if (now.current.includes(id)) return
    const line = now.current.includes(null) ? now.current.indexOf(null) : oldest.current++ % ROOM
    show(now.current.map((old, i) => (i === line ? id : old)))
    effects.current?.fly(id, line)
  }
  const press = (id: string) =>
    now.current.includes(id) ? show(now.current.map((old) => (old === id ? null : old))) : give(id)

  return (
    <div ref={box} className="lp-strengths">
      <div className="lp-skills" role="group" aria-label={label}>
        {skills.map((s) => (
          <button
            key={s.id}
            type="button"
            disabled={!ready}
            aria-pressed={lines.includes(s.id)}
            data-skill={s.id}
            onClick={() => press(s.id)}
          >
            <Picture art={skillArt(s.id)} />
            {s.label}
          </button>
        ))}
      </div>
      <div className="lp-pc">
        <div>
          <Picture art={ON_CARD.m} data-who="m" />
          <Picture art={ON_CARD.w} data-who="w" />
          <b>{you}</b>
          <ol>
            {lines.map((id, i) => (
              <li key={`${i}${id}`} data-line={i}>
                {id && (
                  <>
                    <Picture art={skillArt(id)} />
                    {skills.find((s) => s.id === id)?.label}
                  </>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}
